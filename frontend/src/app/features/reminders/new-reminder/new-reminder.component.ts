import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, finalize } from 'rxjs';

import { RemindersService } from '../../../core/services/reminders.service';
import { AnimalsService } from '../../../core/services/animals.service';

import {
  CreateReminderPayload,
  UpdateReminderPayload,
} from '../../../models/reminder.model';
import { Animal } from '../../../models/animal.model';

import { HeaderComponent } from '../../../components/header/header.component';
import { AppButtonComponent } from '../../../components/app-button/app-button';
import { AppInputComponent } from '../../../components/app-input/app-input';
import { AppCalendarComponent } from '../../../components/app-calendar/app-calendar';
import { AppDropdownComponent } from '../../../components/app-dropdown/app-dropdown';

import { toDateInputValue } from '../../../core/utils/date.utils';

interface TimeSlot {
  value: string;
  label: string;
}

@Component({
  selector: 'app-new-reminder',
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
  templateUrl: './new-reminder.component.html',
  styleUrl: './new-reminder.component.scss',
})
export class NewReminderComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);

  private readonly remindersService = inject(RemindersService);
  private readonly animalsService = inject(AnimalsService);

  /** id на напомнянето при редакция; null при създаване. */
  private readonly reminderId = this.route.snapshot.paramMap.get('id');
  readonly isEditMode = this.reminderId !== null;

  readonly animals = signal<Animal[]>([]);
  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly loadError = signal('');
  readonly errorMessage = signal('');

  /** При редакция любимецът не се сменя – само го показваме. */
  readonly selectedAnimalLabel = signal('');

  readonly today = toDateInputValue(new Date());

  readonly isSelected = signal(false);

  readonly reminderForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(120)]],
    animalId: ['', Validators.required],
    description: ['', Validators.maxLength(1000)],
    dueDate: [this.today, Validators.required],
    dueTime: ['08:00', Validators.required],
  });

  timeSlots: TimeSlot[] = [];

  ngOnInit(): void {
    this.timeSlots = this.generateTimeSlots(30);

    if (this.isEditMode) {
      this.loadReminder();
    } else {
      this.loadAnimals();
    }
  }

  loadAnimals(): void {
    this.animalsService
      .getAll()
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (data) => this.animals.set(data),
        error: () => {
          this.loadError.set(
            'Не успяхме да заредим животните. Опитай отново.',
          );
        },
      });
  }

  loadReminder(): void {
    this.remindersService
      .getOne(this.reminderId!)
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (reminder) => {
          if (reminder.status === 'COMPLETED') {
            this.loadError.set(
              'Изпълнено напомняне не може да се редактира. Първо го върни като активно.',
            );
            return;
          }

          const dueAt = new Date(reminder.dueAt);
          const dueTime = `${String(dueAt.getHours()).padStart(2, '0')}:${String(dueAt.getMinutes()).padStart(2, '0')}`;

          this.ensureTimeSlot(dueTime);

          this.reminderForm.patchValue({
            title: reminder.title,
            animalId: reminder.animalId,
            description: reminder.description ?? '',
            dueDate: toDateInputValue(dueAt),
            dueTime,
          });

          this.selectedAnimalLabel.set(`${reminder.animalName} · ${reminder.petId}`);
          this.isSelected.set(true);
        },
        error: (error) => {
          this.loadError.set(
            error?.error?.message ||
            'Не успяхме да заредим напомнянето. Опитай отново.',
          );
        },
      });
  }

  save(): void {
    this.errorMessage.set('');

    if (this.reminderForm.invalid) {
      this.reminderForm.markAllAsTouched();
      return;
    }

    const formValue = this.reminderForm.getRawValue();

    const localDate = new Date(
      `${formValue.dueDate}T${formValue.dueTime}:00`,
    );

    if (Number.isNaN(localDate.getTime())) {
      this.errorMessage.set('Моля, въведи валидна дата и час.');
      return;
    }

    this.isSaving.set(true);

    const request$: Observable<unknown> = this.isEditMode
      ? this.remindersService.update(this.reminderId!, {
        title: formValue.title.trim(),
        // Празен текст изчиства описанието.
        description: formValue.description.trim(),
        dueAt: localDate.toISOString(),
      } satisfies UpdateReminderPayload)
      : this.remindersService.create({
        title: formValue.title.trim(),
        animalId: formValue.animalId,
        description: formValue.description.trim() || undefined,
        dueAt: localDate.toISOString(),
      } satisfies CreateReminderPayload);

    request$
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
            'Възникна грешка при записването на напомнянето.',
          );
        },
      });
  }

  selectAnimal(animal: Animal): void {
    this.reminderForm.controls.animalId.setValue(animal.id);
    this.reminderForm.controls.animalId.markAsTouched();
    this.selectedAnimalLabel.set(`${animal.name} · ${animal.petId}`);
    this.isSelected.set(true);
  }

  generateTimeSlots(stepMinutes: number): TimeSlot[] {
    const slots: TimeSlot[] = [];
    const startWith = 480; // 8:00
    const endWith = 1201; // 20:00

    for (let minutes = startWith; minutes < endWith; minutes += stepMinutes) {
      const hour = Math.floor(minutes / 60);
      const min = minutes % 60;

      const timeString = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;

      slots.push({
        value: timeString,
        label: timeString,
      });
    }

    return slots;
  }

  /** Ако запазеното време го няма в списъка, го добавяме, за да се покаже. */
  private ensureTimeSlot(time: string): void {
    if (this.timeSlots.some((slot) => slot.value === time)) return;

    this.timeSlots = [...this.timeSlots, { value: time, label: time }]
      .sort((a, b) => a.value.localeCompare(b.value));
  }

  cancel(): void {
    this.location.back();
  }
}