import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, finalize } from 'rxjs';
import { CommonModule, DatePipe, Location } from '@angular/common';
import { Router } from '@angular/router';
import { RemindersService } from '../../../core/services/reminders.service';
import {
  REMINDER_CLOSE_REASON_LABELS,
  Reminder,
  ReminderCloseReason,
  ReminderType,
} from '../../../models/reminder.model';
import { HeaderComponent } from '../../../components/header/header.component';
import { AppButtonComponent } from '../../../components/app-button/app-button';

type ReminderFilter = 'ALL' | ReminderType | 'COMPLETED';

const dateFormatter = new Intl.DateTimeFormat('bg-BG', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

@Component({
  selector: 'app-reminders',
  standalone: true,
  imports: [CommonModule, DatePipe, HeaderComponent, AppButtonComponent],
  templateUrl: './reminders.component.html',
  styleUrl: './reminders.component.scss',
})
export class RemindersComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly remindersService = inject(RemindersService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  readonly reminders = signal<Reminder[]>([]);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');

  /** id на напомнянето, по което в момента се изпълнява действие. */
  readonly actionId = signal<string | null>(null);

  /** Напомнянето, за което се пита "Да изтрия ли?". */
  readonly confirmDeleteId = signal<string | null>(null);
  readonly successMessage = signal('');

  readonly activeFilter = signal<ReminderFilter>('ALL');

  readonly activeReminders = computed(() =>
    this.reminders().filter((item) => !this.isClosed(item)),
  );

  /** Изпълнени и изтекли – най-скоро затворените най-отгоре. */
  readonly completedReminders = computed(() =>
    this.reminders()
      .filter((item) => this.isClosed(item))
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')),
  );

  readonly totalCount = computed(() => this.activeReminders().length);

  readonly upcomingCount = computed(
    () => this.reminders().filter((item) => item.status === 'UPCOMING').length,
  );

  readonly overdueCount = computed(
    () => this.reminders().filter((item) => item.status === 'OVERDUE').length,
  );

  readonly filteredReminders = computed(() => {
    const filter = this.activeFilter();

    if (filter === 'COMPLETED') {
      return this.completedReminders();
    }

    if (filter === 'ALL') {
      return this.activeReminders();
    }

    return this.activeReminders().filter((item) => item.type === filter);
  });

  ngOnInit(): void {
    this.loadReminders();
  }

  loadReminders(): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.remindersService.getAll().pipe(
      finalize(() => this.isLoading.set(false)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (data) => {
        this.reminders.set(data);
      },
      error: () => {
        this.errorMessage.set(
          'Възникна грешка при зареждането на напомнянията. Опитай отново.',
        );
      },
    });
  }

  setFilter(filter: ReminderFilter): void {
    this.activeFilter.set(filter);
    this.confirmDeleteId.set(null);
    this.successMessage.set('');
  }

  isClosed(reminder: Reminder): boolean {
    return reminder.status === 'COMPLETED' || reminder.status === 'EXPIRED';
  }

  getTypeLabel(type: ReminderType): string {
    switch (type) {
      case 'VACCINATION':
        return 'Ваксинация';
      case 'DEWORMING':
        return 'Обезпаразитяване';
      default:
        return 'Лично';
    }
  }

  getStatusLabel(status: Reminder['status']): string {
    switch (status) {
      case 'OVERDUE':
        return 'Просрочено';
      case 'COMPLETED':
        return 'Изпълнено';
      case 'EXPIRED':
        return 'Изтекло';
      default:
        return 'Предстоящо';
    }
  }

  getCloseReasonLabel(reason: ReminderCloseReason | null | undefined): string {
    return reason ? REMINDER_CLOSE_REASON_LABELS[reason] : '';
  }

  formatDate(date: string): string {
    return dateFormatter.format(new Date(date));
  }

  /** Подсказка за просрочено медицинско напомняне: до кога остава в списъка. */
  getArchiveHint(reminder: Reminder): string | null {
    if (reminder.source !== 'MEDICAL' || reminder.status !== 'OVERDUE' || !reminder.archiveAt) {
      return null;
    }

    return `Ако не бъде отбелязано, напомнянето ще остане в списъка до ${this.formatDate(reminder.archiveAt)}.`;
  }

  getDaysDifference(date: string): number {
    const dueDate = new Date(date);
    const today = new Date();

    dueDate.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);

    return Math.ceil(
      (dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
    );
  }

  getDaysLabel(reminder: Reminder): string {
    if (reminder.status === 'EXPIRED') {
      return 'Без отбелязване';
    }

    if (reminder.status === 'COMPLETED') {
      return reminder.completedAt ? `На ${this.formatDate(reminder.completedAt)}` : '';
    }

    const days = this.getDaysDifference(reminder.dueAt);

    if (days < 0) {
      return `Просрочено с ${Math.abs(days)} дни`;
    }

    if (days === 0) {
      return 'Днес';
    }

    if (days === 1) {
      return 'След 1 ден';
    }

    return `След ${days} дни`;
  }

  newReminderForm(): void {
    void this.router.navigate(['/reminders/new']);
  }

  editReminder(reminder: Reminder): void {
    void this.router.navigate(['/reminders', reminder.id, 'edit']);
  }

  completeMedicalReminder(reminder: Reminder): void {
    const kind = reminder.type === 'VACCINATION' ? 'vaccination' : 'deworming';
    void this.router.navigate(['/reminders/medical', kind, reminder.id, 'complete']);
  }

  completeReminder(reminder: Reminder): void {
    this.runAction(
      reminder,
      this.remindersService.complete(reminder.id),
      'Напомнянето е отбелязано като изпълнено. Ще го намериш във филтъра „Изпълнени“.',
    );
  }

  reopenReminder(reminder: Reminder): void {
    this.runAction(
      reminder,
      this.remindersService.reopen(reminder.id),
      'Напомнянето е върнато като активно.',
    );
  }

  askDelete(reminder: Reminder): void {
    this.successMessage.set('');
    this.confirmDeleteId.set(reminder.id);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  removeReminder(reminder: Reminder): void {
    if (reminder.source !== 'PERSONAL' || this.actionId() === reminder.id) {
      return;
    }

    this.errorMessage.set('');
    this.successMessage.set('');
    this.actionId.set(reminder.id);

    this.remindersService
      .remove(reminder.id)
      .pipe(
        finalize(() => this.actionId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirmDeleteId.set(null);
          this.reminders.update((items) =>
            items.filter((item) => item.id !== reminder.id),
          );

          this.successMessage.set('Напомнянето беше изтрито успешно.');
        },
        error: (error) => {
          this.errorMessage.set(
            error?.error?.message ||
            'Възникна грешка при изтриването на напомнянето.',
          );
        },
      });
  }

  /** Изпълнено / Върни за лични: сменяме елемента с отговора от сървъра. */
  private runAction(
    reminder: Reminder,
    request$: Observable<Reminder>,
    successText: string,
  ): void {
    if (reminder.source !== 'PERSONAL') {
      return;
    }

    this.errorMessage.set('');
    this.successMessage.set('');
    this.actionId.set(reminder.id);

    request$
      .pipe(
        finalize(() => this.actionId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (updated) => {
          this.reminders.update((items) =>
            items.map((item) => (item.id === updated.id ? updated : item)),
          );
          this.successMessage.set(successText);
        },
        error: (error) => {
          this.errorMessage.set(
            error?.error?.message ||
            'Възникна грешка. Опитай отново.',
          );
        },
      });
  }

  cancel(): void {
    this.location.back();
  }
}