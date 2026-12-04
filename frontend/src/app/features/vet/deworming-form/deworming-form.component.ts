import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, finalize, timer } from 'rxjs';

import { AppInputComponent } from '../../../components/app-input/app-input';
import { AppDropdownComponent } from '../../../components/app-dropdown/app-dropdown';
import { AppCalendarComponent } from '../../../components/app-calendar/app-calendar';
import { AppButtonComponent } from '../../../components/app-button/app-button';
import { HeaderComponent } from '../../../components/header/header.component';
import { MedicalRecordsService } from '../../../core/services/medical-records.service';
import type {
  CreateVeterinaryMedicalRecord,
  MedicalRecord,
} from '../../../core/services/medical-records.service';

interface Patient {
  id: string;
  petId: string;
  name: string;
  species: string;
  breed: string | null;
  sex: string | null;
  dateOfBirth: string | null;
  microchipId: string | null;
}

/** "2026-12-03T12:00:00.000Z" → "2026-12-03" */
const toDateValue = (iso: string | null | undefined): string =>
  iso ? iso.slice(0, 10) : '';

@Component({
  selector: 'app-deworming-form',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    AppInputComponent,
    AppDropdownComponent,
    AppCalendarComponent,
    AppButtonComponent,
    HeaderComponent,
  ],
  templateUrl: './deworming-form.component.html',
  styleUrl: './deworming-form.component.scss',
})
export class DewormingFormComponent {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly medicalRecordsService = inject(MedicalRecordsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly animalId = this.route.snapshot.paramMap.get('animalId');

  /** id на записа при корекция; null при нов запис. */
  readonly recordId = this.route.snapshot.paramMap.get('recordId');
  readonly isEditMode = this.recordId !== null;
  readonly recordLoaded = signal(false);

  readonly patient = signal<Patient | null>(history.state?.animal ?? null);

  readonly isSubmitting = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');

  readonly today = this.getToday();

  readonly dewormingForm = this.fb.group({
    productName: ['', [Validators.required, Validators.maxLength(150)]],
    manufacturer: ['', Validators.maxLength(150)],
    batchNumber: ['', Validators.maxLength(100)],
    dewormingType: ['INTERNAL', Validators.required],
    administeredAt: [this.today, Validators.required],
    dose: ['', Validators.maxLength(150)],
    administrationMethod: ['', Validators.maxLength(100)],
    nextDueAt: [''],
    notes: ['', Validators.maxLength(2000)],
    correctionReason: ['', Validators.maxLength(300)],
  });

  readonly dewormingTypes = [
    { label: 'Вътрешно обезпаразитяване', value: 'INTERNAL' },
    { label: 'Външно обезпаразитяване', value: 'EXTERNAL' },
  ];

  constructor() {
    if (this.isEditMode) {
      this.loadRecordForCorrection();
      return;
    }

    // Предварително попълване от „Изпълнено / Добави ново“ в медицинската история.
    const prefill = history.state?.prefill;

    if (prefill) {
      this.dewormingForm.patchValue({
        productName: prefill.productName ?? '',
        manufacturer: prefill.manufacturer ?? '',
        dewormingType: prefill.dewormingType ?? 'INTERNAL',
        dose: prefill.dose ?? '',
        administrationMethod: prefill.administrationMethod ?? '',
      });
    }
  }

  private loadRecordForCorrection(): void {
    const record: MedicalRecord | null = history.state?.record ?? null;
    const deworming = record?.id === this.recordId ? record?.deworming : null;

    if (!deworming) {
      this.errorMessage.set(
        'Записът за корекция не е наличен. Отвори го отново от медицинската история.',
      );
      return;
    }

    this.dewormingForm.patchValue({
      productName: deworming.productName,
      manufacturer: deworming.manufacturer ?? '',
      batchNumber: deworming.batchNumber ?? '',
      dewormingType: deworming.dewormingType,
      administeredAt: toDateValue(deworming.administeredAt),
      dose: deworming.dose ?? '',
      administrationMethod: deworming.administrationMethod ?? '',
      nextDueAt: toDateValue(deworming.nextDueAt),
      notes: deworming.notes ?? '',
    });

    this.recordLoaded.set(true);
  }

  private getToday(): string {
    const date = new Date();

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  cancel(): void {
    const previousState = history.state;
    const state = {
      animal: previousState?.animal ?? null,
      searchQuery: previousState?.searchQuery ?? '',
    };

    // При корекция се връщаме в медицинската история.
    if (this.isEditMode && this.animalId) {
      void this.router.navigate(['/animals', this.animalId, 'medical-records'], { state });
      return;
    }

    void this.router.navigate(['/vet/search'], { state });
  }

  onSubmit(): void {
    if (this.isSubmitting()) return;

    if (!this.animalId) {
      this.errorMessage.set('Липсва идентификатор на животното.');
      return;
    }

    if (!this.patient() || this.patient()?.id !== this.animalId) {
      this.errorMessage.set('Информацията за животното не е намерена. Моля, потърсете го отново.');
      return;
    }

    if (this.isEditMode && !this.recordLoaded()) {
      this.errorMessage.set(
        'Записът за корекция не е наличен. Отвори го отново от медицинската история.',
      );
      return;
    }

    // Преди общата проверка – иначе празната причина дава общо съобщение.
    const correctionReason =
      this.dewormingForm.controls.correctionReason.value?.trim() ?? '';

    if (this.isEditMode && correctionReason.length < 3) {
      this.errorMessage.set('Опиши причината за корекцията (поне 3 символа).');
      return;
    }

    if (this.dewormingForm.invalid) {
      this.dewormingForm.markAllAsTouched();
      this.errorMessage.set('Моля, попълнете задължителните полета.');
      return;
    }

    const form = this.dewormingForm.getRawValue();

    if (form.nextDueAt && form.nextDueAt < form.administeredAt!) {
      this.errorMessage.set(
        'Следващата дата за обезпаразитяване не може да бъде преди датата на приложение.',
      );
      return;
    }

    const payload: CreateVeterinaryMedicalRecord = {
      type: 'DEWORMING',
      title: `Обезпаразитяване: ${form.productName!.trim()}`,
      occurredAt: `${form.administeredAt}T12:00:00.000Z`,
      deworming: {
        productName: form.productName!.trim(),
        manufacturer: form.manufacturer?.trim() || undefined,
        batchNumber: form.batchNumber?.trim() || undefined,
        dewormingType: form.dewormingType as 'INTERNAL' | 'EXTERNAL',
        administeredAt: `${form.administeredAt}T12:00:00.000Z`,
        dose: form.dose?.trim() || undefined,
        administrationMethod: form.administrationMethod?.trim() || undefined,
        nextDueAt: form.nextDueAt
          ? `${form.nextDueAt}T12:00:00.000Z`
          : undefined,
        notes: form.notes?.trim() || undefined,
      },
    };

    const request$: Observable<MedicalRecord> = this.isEditMode
      ? this.medicalRecordsService.correctVeterinaryRecord(
        this.animalId,
        this.recordId!,
        { ...payload, correctionReason },
      )
      : this.medicalRecordsService.createVeterinaryRecord(this.animalId, payload);

    this.isSubmitting.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');

    request$
      .pipe(finalize(() => this.isSubmitting.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (this.isEditMode) {
            this.successMessage.set('✓ Корекцията е записана успешно.');
          } else {
            this.successMessage.set(
              '✓ Обезпаразитяването е записано успешно.',
            );

            this.dewormingForm.reset({
              productName: '',
              manufacturer: '',
              batchNumber: '',
              dewormingType: 'INTERNAL',
              administeredAt: this.today,
              dose: '',
              administrationMethod: '',
              nextDueAt: '',
              notes: '',
              correctionReason: '',
            });
          }

          timer(2500).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.cancel());
        },
        error: (error: HttpErrorResponse) => {
          if (error.status === 401) {
            this.errorMessage.set('Сесията е изтекла. Моля, влезте отново.');
          } else if (error.status === 403) {
            this.errorMessage.set(
              typeof error.error?.message === 'string'
                ? error.error.message
                : 'Нямате права за създаване на този запис.',
            );
          } else if (error.status === 404) {
            this.errorMessage.set('Животното или записът не е намерен.');
          } else if (error.status === 400) {
            this.errorMessage.set(
              typeof error.error?.message === 'string'
                ? error.error.message
                : 'Невалидни данни. Проверете попълнените полета.',
            );
          } else {
            this.errorMessage.set(
              'Възникна грешка при записването. Моля, опитайте отново.',
            );
          }
        },
      });
  }
}