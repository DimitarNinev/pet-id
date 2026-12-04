import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import {
  ANIMAL_SEXES,
  ANIMAL_SPECIES,
  MICROCHIP_PATTERN,
} from '../animal.constants.js';
import { normalizeMicrochip, trim, trimToNull } from './create-animal.dto.js';

export class UpdateAnimalDto {
  // Задължителните полета могат да липсват, но не и да са null.
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @IsString({ message: 'Името е задължително.' })
  @IsNotEmpty({ message: 'Името е задължително.' })
  @MaxLength(100, { message: 'Името може да е до 100 символа.' })
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(ANIMAL_SPECIES, { message: 'Видът трябва да е Куче, Котка или Друго.' })
  species?: string;

  @IsOptional()
  @Transform(trimToNull)
  @IsString({ message: 'Породата трябва да е текст.' })
  @MaxLength(100, { message: 'Породата може да е до 100 символа.' })
  breed?: string | null;

  @IsOptional()
  @IsIn(ANIMAL_SEXES, { message: 'Невалидна стойност за пол.' })
  sex?: string | null;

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