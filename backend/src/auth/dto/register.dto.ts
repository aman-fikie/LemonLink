import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  MAX_USERNAME_LENGTH,
  normalizeEmail,
  normalizePhone,
  normalizeUsername,
  PHONE_PATTERN,
  USERNAME_PATTERN,
} from '../auth.constants';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @ApiProperty({
    example: 'abebe_addis',
    description: '3-30 letters, digits, or underscores. Stored lower-case.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeUsername(value) : value,
  )
  @IsString()
  @Matches(USERNAME_PATTERN, {
    message:
      'username must be 3-30 letters, numbers, or underscores (lower-case)',
  })
  @MaxLength(MAX_USERNAME_LENGTH)
  username!: string;

  @ApiPropertyOptional({
    example: 'abebe@example.com',
    description: 'Email address. Required when phone is not provided.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== ''
      ? normalizeEmail(value)
      : value === ''
        ? undefined
        : value,
  )
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    example: '+251911234567',
    description:
      'Phone number (E.164-style, 7-15 digits, optional leading +). Required when email is not provided.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== ''
      ? normalizePhone(value)
      : value === ''
        ? undefined
        : value,
  )
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phone must be 7-15 digits with an optional leading +',
  })
  phone?: string;

  @ApiProperty({
    example: 'correct horse battery staple',
    minLength: 8,
    maxLength: 128,
  })
  @IsString()
  @Length(8, 128, {
    message: 'password must be between 8 and 128 characters',
  })
  password!: string;

  @ApiProperty({
    example: '2012-05-20',
    description:
      'Date of birth in YYYY-MM-DD format. The server enforces the minimum age of 13.',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dateOfBirth must use the YYYY-MM-DD format',
  })
  dateOfBirth!: string;

  @ApiPropertyOptional({
    example: 'Abebe Bikila',
    description: 'Optional display name. Defaults to the username.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80, {
    message: 'displayName must be between 1 and 80 characters',
  })
  displayName?: string;

  @ApiPropertyOptional({
    enum: ['en', 'am'],
    default: 'en',
    description: 'Preferred interface language.',
  })
  @IsOptional()
  @Transform(trim)
  @IsIn(['en', 'am'], { message: 'locale must be en or am' })
  locale?: 'en' | 'am';
}

export class LoginDto {
  @ApiProperty({
    example: 'abebe@example.com',
    description: 'Username, email address, or phone number.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  identifier!: string;

  @ApiProperty({ example: 'correct horse battery staple' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}

export class RefreshTokenDto {
  @ApiProperty({
    description: 'Opaque refresh token from a previous auth response.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken!: string;
}

export class UpdateAccountDto {
  @ApiPropertyOptional({ example: 'Abebe B.', minLength: 1, maxLength: 80 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80, {
    message: 'displayName must be between 1 and 80 characters',
  })
  displayName?: string;

  @ApiPropertyOptional({
    example: 'Sharing culture, one lemon at a time.',
    maxLength: 300,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(300, { message: 'bio must be 300 characters or fewer' })
  bio?: string;

  @ApiPropertyOptional({ enum: ['en', 'am'] })
  @IsOptional()
  @Transform(trim)
  @IsIn(['en', 'am'], { message: 'locale must be en or am' })
  locale?: 'en' | 'am';

  @ApiPropertyOptional({
    example: 'new@example.com',
    description: 'New email address. Replaces the current email.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    example: '+251911234567',
    description: 'New phone number. Replaces the current phone.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizePhone(value) : value,
  )
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phone must be 7-15 digits with an optional leading +',
  })
  phone?: string;
}
