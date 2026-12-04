import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, finalize, timer } from 'rxjs';
import { AppInputComponent } from '../../../components/app-input/app-input';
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
  selector: 'app-vaccination-form',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    AppInputComponent,
    AppCalendarComponent,
    AppButtonComponent,
    HeaderComponent,
  ],
  templateUrl: './vaccination-form.component.html',
  styleUrl: './vaccination-form.component.scss',
})
export class VaccinationFormComponent {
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

  readonly vaccinationForm = this.fb.group({
    vaccineName: ['', [Validators.required, Validators.maxLength(150)]],
    manufacturer: ['', Validators.maxLength(150)],
    batchNumber: ['', Validators.maxLength(100)],
    administeredAt: [this.today, Validators.required],
    nextDueAt: [''],
    validUntil: [''],
    notes: ['', Validators.maxLength(2000)],
    correctionReason: ['', Validators.maxLength(300)],
  });

  constructor() {
    if (this.isEditMode) {
      this.loadRecordForCorrection();
      return;
    }

    // Предварително попълване от „Изпълнено / Добави ново“ в медицинската история.
    const prefill = history.state?.prefill;

    if (prefill) {
      this.vaccinationForm.patchValue({
        vaccineName: prefill.vaccineName ?? '',
        manufacturer: prefill.manufacturer ?? '',
      });
    }
  }

  private loadRecordForCorrection(): void {
    const record: MedicalRecord | null = history.state?.record ?? null;
    const vaccination = record?.id === this.recordId ? record?.vaccination : null;

    if (!vaccination) {
      this.errorMessage.set(
        'Записът за корекция не е наличен. Отвори го отново от медицинската история.',
      );
      return;
    }

    this.vaccinationForm.patchValue({
      vaccineName: vaccination.vaccineName,
      manufacturer: vaccination.manufacturer ?? '',
      batchNumber: vaccination.batchNumber ?? '',
      administeredAt: toDateValue(vaccination.administeredAt),
      nextDueAt: toDateValue(vaccination.nextDueAt),
      validUntil: toDateValue(vaccination.validUntil),
      notes: vaccination.notes ?? '',
    });

    this.recordLoaded.set(true);
  }

  private getToday(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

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
      this.errorMessage.set('Липсва идентификатор на пациента.');
      return;
    }

    if (!this.patient() || this.patient()?.id !== this.animalId) {
      this.errorMessage.set(
        'Информацията за пациента липсва. Върни се към търсенето и отвори пациента отново.',
      );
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
      this.vaccinationForm.controls.correctionReason.value?.trim() ?? '';

    if (this.isEditMode && correctionReason.length < 3) {
      this.errorMessage.set('Опиши причината за корекцията (поне 3 символа).');
      return;
    }

    if (this.vaccinationForm.invalid) {
      this.vaccinationForm.markAllAsTouched();
      this.errorMessage.set('Попълни задължителните полета.');
      return;
    }

    const form = this.vaccinationForm.getRawValue();

    if (
      form.nextDueAt &&
      form.nextDueAt < form.administeredAt!
    ) {
      this.errorMessage.set(
        'Датата за следваща доза не може да е преди датата на поставяне.',
      );
      return;
    }

    if (
      form.validUntil &&
      form.validUntil < form.administeredAt!
    ) {
      this.errorMessage.set(
        'Датата на валидност не може да е преди датата на поставяне.',
      );
      return;
    }

    const payload: CreateVeterinaryMedicalRecord = {
      type: 'VACCINATION',
      title: `Ваксинация: ${form.vaccineName?.trim()}`,
      occurredAt: `${form.administeredAt}T12:00:00.000Z`,
      vaccination: {
        vaccineName: form.vaccineName?.trim(),
        manufacturer: form.manufacturer?.trim() || undefined,
        batchNumber: form.batchNumber?.trim() || undefined,
        administeredAt: `${form.administeredAt}T12:00:00.000Z`,
        nextDueAt: form.nextDueAt
          ? `${form.nextDueAt}T12:00:00.000Z`
          : undefined,
        validUntil: form.validUntil
          ? `${form.validUntil}T12:00:00.000Z`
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
            this.successMessage.set('✓ Ваксинацията е записана успешно.');
            this.vaccinationForm.reset({
              vaccineName: '',
              manufacturer: '',
              batchNumber: '',
              administeredAt: this.today,
              nextDueAt: '',
              validUntil: '',
              notes: '',
              correctionReason: '',
            });
          }

          timer(2500).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
            this.cancel();
          });
        },
        error: (error: HttpErrorResponse) => {
          if (error.status === 401) {
            this.errorMessage.set('! Сесията ти е изтекла. Влез отново.');
          } else if (error.status === 403) {
            this.errorMessage.set(
              typeof error.error?.message === 'string'
                ? `! ${error.error.message}`
                : '! Само одобрен ветеринар може да записва ваксинации.',
            );
          } else if (error.status === 404) {
            this.errorMessage.set('! Пациентът или записът не е намерен.');
          } else if (error.status === 400) {
            this.errorMessage.set(
              typeof error.error?.message === 'string'
                ? `! ${error.error.message}`
                : '! Данните не са валидни. Провери попълнените полета.',
            );
          } else {
            this.errorMessage.set(
              '! Възникна грешка при записването на ваксинацията.',
            );
          }
        },
      });
  }
}