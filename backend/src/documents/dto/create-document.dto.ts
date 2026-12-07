import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { DocumentCategory } from '@prisma/client';

export class CreateDocumentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Заглавието е задължително.' })
  @IsNotEmpty({ message: 'Заглавието е задължително.' })
  @MaxLength(150, { message: 'Заглавието може да е до 150 символа.' })
  title!: string;

  @IsEnum(DocumentCategory, { message: 'Невалидна категория.' })
  category!: DocumentCategory;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsDateString({ strict: true }, { message: 'Невалидна дата на документа.' })
  documentDate?: string | null;
}