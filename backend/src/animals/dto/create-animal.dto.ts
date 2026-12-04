import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

import {
  ANIMAL_SEXES,
  ANIMAL_SPECIES,
  MICROCHIP_PATTERN,
} from '../animal.constants.js';

/** "  текст  " → "текст". */
export const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** "  текст  " → "текст"; празен текст → null. */
export const trimToNull = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() || null : value;

/** "981 020 001 234 567" → "981020001234567"; празен текст → null. */
export const normalizeMicrochip = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.replace(/\s+/g, '') || null : value;

export class CreateAnimalDto {
  @Transform(trim)
  @IsString({ message: 'Името е задължително.' })
  @IsNotEmpty({ message: 'Името е задължително.' })
  @MaxLength(100, { message: 'Името може да е до 100 символа.' })
  name!: string;

  @IsIn(ANIMAL_SPECIES, { message: 'Видът трябва да е Куче, Котка или Друго.' })
  species!: string;

  @IsOptional()
  @Transform(trimToNull)
  @IsString({ message: 'Породата трябва да е текст.' })
  @MaxLength(100, { message: 'Породата може да е до 100 символа.' })
  breed?: string | null;

  @IsOptional()
  @IsIn(ANIMAL_SEXES, { message: 'Невалидна стойност за пол.' })
  sex?: string | null;

  // Обхватът (не в бъдещето, до 40 години) се проверява в услугата.
  @IsOptional()
  @Transform(trimToNull)
  @IsDateString({ strict: true }, { message: 'Невалидна дата на раждане.' })
  dateOfBirth?: string | null;

  @IsOptional()
  @Transform(normalizeMicrochip)
  @Matches(MICROCHIP_PATTERN, {
    message: 'Номерът на микрочипа трябва да е точно 15 цифри.',
  })
  microchipId?: string | null;

  @IsOptional()
  @Transform(trimToNull)
  @IsString({ message: 'Бележките трябва да са текст.' })
  @MaxLength(2000, { message: 'Бележките може да са до 2000 символа.' })
  notes?: string | null;
}