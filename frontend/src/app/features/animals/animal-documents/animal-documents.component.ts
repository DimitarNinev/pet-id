import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { DocumentsService } from '../../../core/services/documents.service';
import { AnimalsService } from '../../../core/services/animals.service';
import { compressImage } from '../../../core/utils/image-compress';
import { toDateInputValue } from '../../../core/utils/date.utils';
import {
  ALLOWED_DOCUMENT_TYPES,
  AnimalDocument,
  DOCUMENT_CATEGORY_LABELS,
  DocumentCategory,
  MAX_DOCUMENTS_PER_ANIMAL,
  MAX_DOCUMENT_SIZE_BYTES,
} from '../../../models/document.model';

import { HeaderComponent } from '../../../components/header/header.component';
import { AppButtonComponent } from '../../../components/app-button/app-button';
import { AppInputComponent } from '../../../components/app-input/app-input';
import { AppDropdownComponent } from '../../../components/app-dropdown/app-dropdown';
import { AppCalendarComponent } from '../../../components/app-calendar/app-calendar';

type CategoryFilter = DocumentCategory | 'ALL';

@Component({
  selector: 'app-animal-documents',
  standalone: true,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    HeaderComponent,
    AppButtonComponent,
    AppInputComponent,
    AppDropdownComponent,
    AppCalendarComponent,
  ],
  templateUrl: './animal-documents.component.html',
  styleUrl: './animal-documents.component.scss',
})
export class AnimalDocumentsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly documentsService = inject(DocumentsService);
  private readonly animalsService = inject(AnimalsService);

  readonly animalId = this.route.snapshot.paramMap.get('animalId') ?? '';
  readonly animalName = signal('');

  readonly documents = signal<AnimalDocument[]>([]);
  readonly isLoading = signal(true);
  readonly loadError = signal('');
  readonly successMessage = signal('');
  private successTimer: ReturnType<typeof setTimeout> | null = null;
  readonly actionError = signal('');

  readonly activeFilter = signal<CategoryFilter>('ALL');

  readonly showUpload = signal(false);
  readonly selectedFile = signal<File | null>(null);
  readonly isUploading = signal(false);
  readonly uploadError = signal('');

  readonly editingId = signal<string | null>(null);
  readonly confirmDeleteId = signal<string | null>(null);
  readonly busyId = signal<string | null>(null);

  readonly maxDocuments = MAX_DOCUMENTS_PER_ANIMAL;
  readonly today = toDateInputValue(new Date());
  readonly acceptTypes = ALLOWED_DOCUMENT_TYPES.join(',');

  readonly categoryOptions = (
    Object.entries(DOCUMENT_CATEGORY_LABELS) as [DocumentCategory, string][]
  ).map(([value, label]) => ({ value, label }));

  /** "Всички" + само категориите, в които има документи. */
  readonly filters = computed(() => {
    const docs = this.documents();

    return [
      { value: 'ALL' as CategoryFilter, label: 'Всички', count: docs.length },
      ...this.categoryOptions
        .map((option) => ({
          value: option.value as CategoryFilter,
          label: option.label,
          count: docs.filter((doc) => doc.category === option.value).length,
        }))
        .filter((option) => option.count > 0),
    ];
  });

  readonly filteredDocuments = computed(() => {
    const filter = this.activeFilter();
    const docs = this.documents();

    return filter === 'ALL' ? docs : docs.filter((doc) => doc.category === filter);
  });

  readonly limitReached = computed(
    () => this.documents().length >= this.maxDocuments,
  );

  readonly uploadForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(150)]],
    category: ['OTHER', Validators.required],
    documentDate: [''],
  });

  readonly editForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(150)]],
    category: ['OTHER', Validators.required],
    documentDate: [''],
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      if (this.successTimer) clearTimeout(this.successTimer);
    });

    this.loadAnimalName();
    this.loadDocuments();
  }

  /** Показва съобщение за успех, което изчезва само след 4 секунди. */
  private showSuccess(text: string): void {
    if (this.successTimer) clearTimeout(this.successTimer);

    this.successMessage.set(text);
    this.successTimer = setTimeout(() => {
      this.successMessage.set('');
      this.successTimer = null;
    }, 4000);
  }

  loadDocuments(): void {
    this.isLoading.set(true);
    this.loadError.set('');

    this.documentsService
      .getAll(this.animalId)
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (documents) => {
          this.documents.set(documents);

          // Филтърът може да е останал на категория, която вече е празна.
          const filter = this.activeFilter();
          if (filter !== 'ALL' && !documents.some((doc) => doc.category === filter)) {
            this.activeFilter.set('ALL');
          }
        },
        error: (error) => {
          this.loadError.set(this.getErrorText(error, 'Не успяхме да заредим документите.'));
        },
      });
  }

  private loadAnimalName(): void {
    this.animalsService
      .getById(this.animalId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (animal) => this.animalName.set(animal.name ?? ''),
        error: () => this.animalName.set(''),
      });
  }

  setFilter(filter: CategoryFilter): void {
    this.activeFilter.set(filter);
  }

  getCategoryLabel(category: DocumentCategory): string {
    return DOCUMENT_CATEGORY_LABELS[category];
  }

  isPdf(document: AnimalDocument): boolean {
    return document.mimeType === 'application/pdf';
  }

  formatSize(bytes: number): string {
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  toggleUpload(): void {
    this.showUpload.update((value) => !value);
    this.uploadError.set('');
    this.successMessage.set('');
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;

    // Позволява повторен избор на същия файл.
    input.value = '';
    this.uploadError.set('');

    if (!file) return;

    if (!ALLOWED_DOCUMENT_TYPES.includes(file.type)) {
      this.selectedFile.set(null);
      this.uploadError.set(
        'Позволени са само PDF, JPG, PNG и WEBP файлове. Ако снимката е от iPhone в HEIC, избери я отново от „Снимки“ – телефонът ще я превърне в JPG.',
      );
      return;
    }

    this.selectedFile.set(file);

    // Заглавие по подразбиране – името на файла без разширението.
    if (!this.uploadForm.controls.title.value.trim()) {
      this.uploadForm.controls.title.setValue(
        file.name.replace(/\.[^.]+$/, '').slice(0, 150),
      );
    }
  }

  async upload(): Promise<void> {
    this.uploadError.set('');

    const file = this.selectedFile();

    if (!file) {
      this.uploadError.set('Избери файл за качване.');
      return;
    }

    if (this.uploadForm.invalid) {
      this.uploadForm.markAllAsTouched();
      this.uploadError.set('Въведи заглавие на документа.');
      return;
    }

    this.isUploading.set(true);

    const prepared = await compressImage(file);

    if (prepared.size > MAX_DOCUMENT_SIZE_BYTES) {
      this.isUploading.set(false);
      this.uploadError.set('Файлът е по-голям от 10 MB.');
      return;
    }

    const value = this.uploadForm.getRawValue();

    this.documentsService
      .upload(this.animalId, prepared, {
        title: value.title.trim(),
        category: value.category as DocumentCategory,
        documentDate: value.documentDate || undefined,
      })
      .pipe(
        finalize(() => this.isUploading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.selectedFile.set(null);
          this.uploadForm.reset({ title: '', category: 'OTHER', documentDate: '' });
          this.showUpload.set(false);
          this.showSuccess('Документът е качен.');
          this.loadDocuments();
        },
        error: (error) => {
          this.uploadError.set(this.getErrorText(error, 'Неуспешно качване. Опитай отново.'));
        },
      });
  }

  open(document: AnimalDocument): void {
    this.actionError.set('');

    // Отваряме прозореца веднага, при клика – иначе браузърите (особено
    // Safari на iPhone) блокират прозорци, отворени след изчакване.
    const popup = window.open('', '_blank');

    this.documentsService
      .getUrl(this.animalId, document.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ url }) => {
          if (popup) {
            popup.location.href = url;
          } else {
            window.location.href = url;
          }
        },
        error: (error) => {
          popup?.close();
          this.actionError.set(this.getErrorText(error, 'Документът не може да бъде отворен.'));
        },
      });
  }

  startEdit(document: AnimalDocument): void {
    this.confirmDeleteId.set(null);
    this.actionError.set('');
    this.editingId.set(document.id);

    this.editForm.reset({
      title: document.title,
      category: document.category,
      documentDate: document.documentDate ? document.documentDate.slice(0, 10) : '',
    });
  }

  cancelEdit(): void {
    this.editingId.set(null);
  }

  saveEdit(document: AnimalDocument): void {
    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      this.actionError.set('Въведи заглавие на документа.');
      return;
    }

    const value = this.editForm.getRawValue();

    this.busyId.set(document.id);
    this.actionError.set('');

    this.documentsService
      .update(this.animalId, document.id, {
        title: value.title.trim(),
        category: value.category as DocumentCategory,
        documentDate: value.documentDate || null,
      })
      .pipe(
        finalize(() => this.busyId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.editingId.set(null);
          this.showSuccess('Промените са запазени.');
          this.loadDocuments();
        },
        error: (error) => {
          this.actionError.set(this.getErrorText(error, 'Неуспешно запазване.'));
        },
      });
  }

  askDelete(document: AnimalDocument): void {
    this.editingId.set(null);
    this.confirmDeleteId.set(document.id);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  remove(document: AnimalDocument): void {
    this.busyId.set(document.id);
    this.actionError.set('');

    this.documentsService
      .remove(this.animalId, document.id)
      .pipe(
        finalize(() => this.busyId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirmDeleteId.set(null);
          this.documents.update((docs) => docs.filter((doc) => doc.id !== document.id));
          this.showSuccess('Документът е изтрит.');

          const filter = this.activeFilter();
          if (filter !== 'ALL' && !this.documents().some((doc) => doc.category === filter)) {
            this.activeFilter.set('ALL');
          }
        },
        error: (error) => {
          this.actionError.set(this.getErrorText(error, 'Неуспешно изтриване.'));
        },
      });
  }

  back(): void {
    void this.router.navigate(['/animals', this.animalId]);
  }

  private getErrorText(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 413) return 'Файлът е по-голям от 10 MB.';

      const message = error.error?.message;
      if (typeof message === 'string') return message;
      if (Array.isArray(message)) return message.join(' ');
    }

    return fallback;
  }
}