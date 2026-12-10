import { Transform } from 'class-transformer';
import { E164_PATTERN, PHONE_ERROR_MESSAGE, normalizePhone } from '../../common/phone.js';
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Matches,
} from 'class-validator';

export class UpdateProfileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  firstName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  lastName!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value))
  @Matches(E164_PATTERN, { message: PHONE_ERROR_MESSAGE })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clinicName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  clinicAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;
}
