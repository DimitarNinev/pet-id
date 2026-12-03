import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import {
  Reminder,
  CreateReminderPayload,
  UpdateReminderPayload,
  CompleteMedicalReminderPayload,
  PersonalReminder,
} from '../../models/reminder.model';

import { API_BASE_URL } from '../config/api.config';

@Injectable({
  providedIn: 'root',
})
export class RemindersService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${API_BASE_URL}/reminders`;

  getAll(): Observable<Reminder[]> {
    return this.http.get<Reminder[]>(this.apiUrl);
  }

  getOne(id: string): Observable<Reminder> {
    return this.http.get<Reminder>(`${this.apiUrl}/${id}`);
  }

  create(payload: CreateReminderPayload): Observable<PersonalReminder> {
    return this.http.post<PersonalReminder>(
      this.apiUrl,
      payload,
    );
  }

  update(id: string, payload: UpdateReminderPayload): Observable<Reminder> {
    return this.http.patch<Reminder>(`${this.apiUrl}/${id}`, payload);
  }

  complete(id: string): Observable<Reminder> {
    return this.http.patch<Reminder>(`${this.apiUrl}/${id}/complete`, {});
  }

  reopen(id: string): Observable<Reminder> {
    return this.http.patch<Reminder>(`${this.apiUrl}/${id}/reopen`, {});
  }

  completeMedical(
    type: 'VACCINATION' | 'DEWORMING',
    id: string,
    payload: CompleteMedicalReminderPayload,
  ): Observable<{ message: string }> {
    const kind = type === 'VACCINATION' ? 'vaccination' : 'deworming';

    return this.http.patch<{ message: string }>(
      `${this.apiUrl}/medical/${kind}/${id}/complete`,
      payload,
    );
  }

  remove(id: string): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.apiUrl}/${id}`);
  }
}