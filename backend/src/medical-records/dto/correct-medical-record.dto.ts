import { Transform, Type } from 'class-transformer';
import {
    IsDateString,
    IsEnum,
    IsOptional,
    IsString,
    MaxLength,
    MinLength,
    ValidateNested,
} from 'class-validator';
import { MedicalRecordType } from '@prisma/client';

import {
    CreateDewormingDto,
    CreateExaminationDto,
    CreateVaccinationDto,
} from './create-medical-record.dto.js';

/**
 * Корекция на ветеринарен запис. Изпращат се всички данни на записа
 * (както при създаване) – липсващо незадължително поле се изчиства.
 */
export class CorrectMedicalRecordDto {
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @IsString({ message: 'Причината за корекцията е задължителна.' })
    @MinLength(3, { message: 'Причината за корекцията трябва да е поне 3 символа.' })
    @MaxLength(300, { message: 'Причината за корекцията може да е до 300 символа.' })
    correctionReason!: string;

    // Фронтендът го изпраща; проверяваме, че съвпада – видът не се сменя.
    @IsOptional()
    @IsEnum(MedicalRecordType)
    type?: MedicalRecordType;

    @IsString()
    @MaxLength(200)
    title!: string;

    @IsOptional()
    @IsString()
    notes?: string;

    @IsDateString()
    occurredAt!: string;

    @IsOptional()
    @ValidateNested()
    @Type(() => CreateExaminationDto)
    examination?: CreateExaminationDto;

    @IsOptional()
    @ValidateNested()
    @Type(() => CreateVaccinationDto)
    vaccination?: CreateVaccinationDto;

    @IsOptional()
    @ValidateNested()
    @Type(() => CreateDewormingDto)
    deworming?: CreateDewormingDto;
}