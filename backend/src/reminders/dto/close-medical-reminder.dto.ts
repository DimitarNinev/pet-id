import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ReminderCloseReason } from '@prisma/client';

export class CloseMedicalReminderDto {
  @IsDateString()
  performedAt!: string;

  @IsEnum(ReminderCloseReason)
  reason!: ReminderCloseReason;

  // Задължително при причина "Друго" – проверява се в услугата.
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  // По желание: създава ново лично напомняне за следващата процедура.
  @IsOptional()
  @IsDateString()
  nextDueAt?: string;
}