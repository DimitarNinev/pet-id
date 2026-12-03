export type ReminderType =
  | 'VACCINATION'
  | 'DEWORMING'
  | 'PERSONAL';

export type ReminderStatus =
  | 'UPCOMING'
  | 'OVERDUE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ReminderCloseReason =
  | 'DONE_ELSEWHERE'
  | 'POSTPONED_OR_CANCELLED'
  | 'OTHER';

export const REMINDER_CLOSE_REASON_LABELS: Record<ReminderCloseReason, string> = {
  DONE_ELSEWHERE: 'Направено при друг ветеринар',
  POSTPONED_OR_CANCELLED: 'Ветеринарят отложи или отмени процедурата',
  OTHER: 'Друго',
};

export type ReminderSource = 'MEDICAL' | 'PERSONAL';

export type DewormingType = 'INTERNAL' | 'EXTERNAL';

export interface Reminder {
  id: string;
  animalId: string;
  animalName: string;
  petId: string;
  source: ReminderSource;
  type: ReminderType;
  title: string;
  description?: string | null;
  dueAt: string;
  status: ReminderStatus;
  dewormingType?: DewormingType;
  completedAt?: string | null;
  // Само за медицинските напомняния:
  closedBy?: 'OWNER' | 'VET' | null;
  closeReason?: ReminderCloseReason | null;
  closeNote?: string | null;
  performedAt?: string | null;
  /** До кога просроченото напомняне остава в активния списък. */
  archiveAt?: string | null;
}

export interface CreateReminderPayload {
  title: string;
  description?: string;
  animalId: string;
  dueAt: string;
}

export interface UpdateReminderPayload {
  title: string;
  description: string;
  dueAt: string;
}

export interface CompleteMedicalReminderPayload {
  performedAt: string;
  reason: ReminderCloseReason;
  note?: string;
  nextDueAt?: string;
}

export interface PersonalReminder {
  id: string;
  userId: string;
  animalId: string;
  title: string;
  description?: string | null;
  dueAt: string;
  status: ReminderStatus;
  createdAt: string;
  updatedAt: string;
  animal: {
    id: string;
    name: string;
    petId: string;
  };
}