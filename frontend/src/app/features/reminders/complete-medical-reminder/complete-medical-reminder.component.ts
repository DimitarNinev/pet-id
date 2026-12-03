import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { RemindersService } from '../../../core/services/reminders.service';
import {
  CompleteMedicalReminderPayload,
  REMINDER_CLOSE_REASON_LABELS,
  Reminder,
  ReminderCloseReason,
} from '../../../models/reminder.model';

import { HeaderComponent } from '../../../components/header/header.component';
import { AppButtonComponent } from '../../../components/app-button/app-button';
import { AppInputComponent } from '../../../components/app-input/app-input';
import { AppCalendarComponent } from '../../../components/app-calendar/app-calendar';
import { AppDropdownComponent } from '../../../components/app-dropdown/app-dropdown';

import { toDateInputValue } from '../../../core/utils/date.utils';

@Component({
  selector: 'app-complete-medical-reminder',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    HeaderComponent,
    AppButtonComponent,
    AppInputComponent,
    AppCalendarComponent,
    AppDropdownComponent,
  ],
  templateUrl: './complete-medical-reminder.component.html',
  styleUrl: './complete-medical-reminder.component.scss',
})
export class CompleteMedicalReminderComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly remindersService = inject(RemindersService);

  private readonly kind = this.route.snapshot.paramMap.get('kind');
  private readonly reminderId = this.route.snapshot.paramMap.get('id');

  readonly reminder = signal<Reminder | null>(null);
  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly loadError = signal('');
  readonly errorMessage = signal('');

  readonly today = toDateInputValue(new Date());

  readonly reasonOptions = (
    Object.entries(REMINDER_CLOSE_REASON_LABELS) as [ReminderCloseReason, string][]
  ).map(([value, label]) => ({ value, label }));

  readonly form = this.fb.nonNullable.group({
    performedAt: [this.today, Validators.required],
    reason: ['DONE_ELSEWHERE', Validators.required],
    note: ['', Validators.maxLength(500)],
    nextDueAt: [''],
  });

  get isOtherReason(): boolean {
    return this.form.controls.reason.value === 'OTHER';
  }

  ngOnInit(): void {
    const type =
      this.kind === 'vaccination'
        ? 'VACCINATION'
        : this.kind === 'deworming'
          ? 'DEWORMING'
          : null;

    if (!type || !this.reminderId) {
      this.isLoading.set(false);
      this.loadError.set('Напомнянето не е намерено.');
      return;
    }

    this.remindersService
      .getAll()
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (reminders) => {
          const found = reminders.find(
            (item) =>
              item.source === 'MEDICAL' &&
              item.type === type &&
              item.id === this.reminderId,
          );

          if (!found) {
            this.loadError.set('Напомнянето не е намерено.');
          } else if (found.status === 'COMPLETED' || found.status === 'EXPIRED') {
            this.loadError.set('Това напомняне вече е затворено.');
          } else {
            this.reminder.set(found);
          }
        },
        error: () => {
          this.loadError.set('Не успяхме да заредим напомнянето. Опитай отново.');
        },
      });
  }

  save(): void {
    this.errorMessage.set('');

    const item = this.reminder();
    if (!item || (item.type !== 'VACCINATION' && item.type !== 'DEWORMING')) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const value = this.form.getRawValue();
    const note = value.note.trim();

    if (value.performedAt > this.today) {
      this.errorMessage.set('Датата на процедурата не може да е в бъдещето.');
      return;
    }

    if (this.isOtherReason && !note) {
      this.errorMessage.set('Опиши причината, когато избираш „Друго“.');
      return;
    }

    if (value.nextDueAt && value.nextDueAt <= value.performedAt) {
      this.errorMessage.set('Следващата дата трябва да е след датата на процедурата.');
      return;
    }

    const payload: CompleteMedicalReminderPayload = {
      performedAt: `${value.performedAt}T12:00:00.000Z`,
      reason: value.reason as ReminderCloseReason,
      note: note || undefined,
      // Новото лично напомняне е за 08:00 местно време, както в ръчно създадените.
      nextDueAt: value.nextDueAt
        ? new Date(`${value.nextDueAt}T08:00:00`).toISOString()
        : undefined,
    };

    this.isSaving.set(true);

    this.remindersService
      .completeMedical(item.type, item.id, payload)
      .pipe(
        finalize(() => this.isSaving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          void this.router.navigate(['/reminders']);
        },
        error: (error) => {
          this.errorMessage.set(
            error?.error?.message ||
            'Възникна грешка при записването. Опитай отново.',
          );
        },
      });
  }

  cancel(): void {
    this.location.back();
  }
}