import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  computed,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { EMPTY, catchError, distinctUntilChanged, finalize, map, switchMap, tap } from 'rxjs';

import { AppButtonComponent } from '../../../components/app-button/app-button';
import { HeaderComponent } from '../../../components/header/header.component';
import {
  DewormingDetails,
  MedicalRecord,
  MedicalRecordType,
  MedicalRecordsService,
  VaccinationDetails,
} from '../../../core/services/medical-records.service';
import {
  REMINDER_CLOSE_REASON_LABELS,
  ReminderCloseReason,
} from '../../../models/reminder.model';

type RecordReminderState = 'ACTIVE' | 'SUPERSEDED' | 'OWNER_CLOSED';

import { AuthService } from '../../../core/services/auth.service';
import { AnimalsService } from '../../../core/services/animals.service';

const recordTypeLabels: Record<MedicalRecordType, string> = {
  OWNER_NOTE: 'Лична бележка',
  EXAMINATION: 'Преглед',
  VACCINATION: 'Ваксинация',
  DEWORMING: 'Обезпаразитяване',
  LAB_RESULT: 'Лабораторен резултат',
  TREATMENT: 'Лечение',
  PROCEDURE: 'Процедура',
  OTHER: 'Друг запис',
};

@Component({
  selector: 'app-medical-records',
  standalone: true,
  imports: [
    DatePipe,
    HeaderComponent,
    AppButtonComponent
  ],
  templateUrl: './medical-records.component.html',
  styleUrl: './medical-records.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MedicalRecordsComponent implements OnInit {
  private readonly animalsService = inject(AnimalsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly medicalRecordsService = inject(MedicalRecordsService);
  private readonly authService = inject(AuthService);

  readonly animalName = signal('');
  readonly animalId = signal('');
  readonly records = signal<MedicalRecord[]>([]);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');

  readonly userRole = this.authService.currentRole;

  readonly activeFilter = signal<string>('ALL');
  readonly filteredRecords = computed(() => {
    const filter = this.activeFilter();

    if (filter === 'ALL') {
      return this.records();
    }

    if (filter === 'OWNER_NOTE') {
      return this.records().filter((item) => item.type === filter);
    }

    return this.records().filter((item) => item.type !== 'OWNER_NOTE');
  });

  ngOnInit(): void {
    this.route.paramMap
      .pipe(
        map((params) => params.get('animalId') ?? ''),
        distinctUntilChanged(),
        tap((animalId) => {
          this.animalId.set(animalId);
          this.records.set([]);
          this.errorMessage.set('');
          this.loadAnimalName(animalId);
        }),
        switchMap((animalId) => {
          if (!animalId) {
            this.isLoading.set(false);
            this.errorMessage.set('Липсва идентификатор на животното.');
            return EMPTY;
          }

          this.isLoading.set(true);

          return this.medicalRecordsService.getByAnimalId(animalId).pipe(
            tap((records) => this.records.set(records)),
            catchError((error: unknown) => {
              console.error('[MedicalRecords] GET error:', error);
              this.errorMessage.set(this.getLoadErrorMessage(error));
              return EMPTY;
            }),
            finalize(() => this.isLoading.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }


  private loadAnimalName(animalId: string): void {
    this.animalName.set('');

    if (!animalId) return;

    // Ветеринарят идва от търсенето – данните за пациента вече са в state.
    // getById е само за стопани и за ветеринар връща 404.
    if (this.userRole() === 'VET') {
      const patient = history.state?.animal;
      this.animalName.set(patient?.id === animalId ? patient.name ?? '' : '');
      return;
    }

    this.animalsService
      .getById(animalId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (animal) => this.animalName.set(animal.name ?? ''),
        error: () => this.animalName.set(''),
      });
  }

  loadRecords(): void {
    const animalId = this.animalId();
    if (!animalId) return;

    this.isLoading.set(true);
    this.errorMessage.set('');

    this.medicalRecordsService
      .getByAnimalId(animalId)
      .pipe(
        finalize(() => {
          if (animalId === this.animalId()) this.isLoading.set(false);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (records) => {
          if (animalId === this.animalId()) this.records.set(records);
        },
        error: (error: unknown) => {
          if (animalId !== this.animalId()) return;
          console.error('[MedicalRecords] GET error:', error);
          this.errorMessage.set(this.getLoadErrorMessage(error));
        },
      });
  }

  getRecordTypeLabel(type: MedicalRecordType): string {
    return recordTypeLabels[type] ?? 'Друг запис';
  }

  private getLoadErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Няма връзка със сървъра. Опитай отново.';
      }
      if (error.status === 401) {
        return 'Сесията ти е изтекла. Влез отново в профила си.';
      }
      if (error.status === 404) {
        return 'Животното не е намерено.';
      }
    }

    return 'Медицинската история не може да бъде заредена.';
  }

  readonly reminderStates = computed(() => {
    const states = new Map<string, RecordReminderState>();
    const records = this.records();

    for (const record of records) {
      const details = this.getDetails(record);
      if (!details?.nextDueAt) continue;

      if (details.reminderClosedAt) {
        states.set(record.id, 'OWNER_CLOSED');
        continue;
      }

      const administeredAt = new Date(details.administeredAt).getTime();
      const createdAt = new Date(record.createdAt).getTime();

      const superseded = records.some((other) => {
        if (other.id === record.id || !this.isSameKind(record, other)) return false;

        const otherDetails = this.getDetails(other);
        if (!otherDetails) return false;

        // По-късна дата на поставяне, а при еднаква дата – създаден по-късно.
        const byDate = new Date(otherDetails.administeredAt).getTime() - administeredAt;
        return byDate !== 0
          ? byDate > 0
          : new Date(other.createdAt).getTime() > createdAt;
      });

      states.set(record.id, superseded ? 'SUPERSEDED' : 'ACTIVE');
    }

    return states;
  });

  getDetails(record: MedicalRecord): VaccinationDetails | DewormingDetails | null {
    return record.vaccination ?? record.deworming ?? null;
  }

  getCloseReasonLabel(reason: ReminderCloseReason | null | undefined): string {
    return reason ? REMINDER_CLOSE_REASON_LABELS[reason] : '';
  }

  private isSameKind(a: MedicalRecord, b: MedicalRecord): boolean {
    if (a.vaccination && b.vaccination) {
      return (
        a.vaccination.vaccineName.trim().toLowerCase() ===
        b.vaccination.vaccineName.trim().toLowerCase()
      );
    }

    if (a.deworming && b.deworming) {
      return a.deworming.dewormingType === b.deworming.dewormingType;
    }

    return false;
  }

  /** Коригират се само записи на ветеринари, и то само от ветеринар. */
  canCorrect(record: MedicalRecord): boolean {
    return (
      this.userRole() === 'VET' &&
      record.createdBy?.role === 'VET' &&
      (record.type === 'EXAMINATION' ||
        record.type === 'VACCINATION' ||
        record.type === 'DEWORMING')
    );
  }

  openCorrection(record: MedicalRecord): void {
    const segment =
      record.type === 'EXAMINATION'
        ? 'examination'
        : record.type === 'VACCINATION'
          ? 'vaccination'
          : 'deworming';

    const previousState = history.state;

    void this.router.navigate(
      ['/vet/animals', this.animalId(), segment, record.id, 'edit'],
      {
        state: {
          animal: previousState?.animal ?? null,
          searchQuery: previousState?.searchQuery ?? '',
          record,
        },
      },
    );
  }

  openFollowUp(record: MedicalRecord): void {
    const previousState = history.state;
    const baseState = {
      animal: previousState?.animal ?? null,
      searchQuery: previousState?.searchQuery ?? '',
    };

    if (record.vaccination) {
      void this.router.navigate(
        ['/vet/animals', this.animalId(), 'vaccination', 'new'],
        {
          state: {
            ...baseState,
            prefill: {
              vaccineName: record.vaccination.vaccineName,
              manufacturer: record.vaccination.manufacturer ?? '',
            },
          },
        },
      );
      return;
    }

    if (record.deworming) {
      void this.router.navigate(
        ['/vet/animals', this.animalId(), 'deworming', 'new'],
        {
          state: {
            ...baseState,
            prefill: {
              productName: record.deworming.productName,
              manufacturer: record.deworming.manufacturer ?? '',
              dewormingType: record.deworming.dewormingType,
              dose: record.deworming.dose ?? '',
              administrationMethod: record.deworming.administrationMethod ?? '',
            },
          },
        },
      );
    }
  }

  navigate(): void {
    if (this.userRole() === 'OWNER') {
      this.router.navigate(['/animals', this.animalId()]);
      return;
    }

    const previousState = history.state;

    this.router.navigate(['/vet/search'], {
      state: {
        animal: previousState?.animal ?? null,
        searchQuery: previousState?.searchQuery ?? '',
      },
    });
  }

  newRecordsForm() {
    this.router.navigate(['/animals', this.animalId(), 'medical-records', 'new']);
  }

  setFilter(filter: any) {
    this.activeFilter.set(filter);
  }
}
