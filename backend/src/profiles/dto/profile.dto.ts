import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateProfileDto {
  @ApiProperty({
    example: 'Abebe Bikila',
    description: 'Display name shown on the profile (1-80 characters).',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 80, {
    message: 'displayName must be between 1 and 80 characters',
  })
  displayName!: string;

  @ApiPropertyOptional({
    example: 'Sharing culture, one lemon at a time.',
    maxLength: 300,
    nullable: true,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300, { message: 'bio must be 300 characters or fewer' })
  bio?: string;

  @ApiPropertyOptional({ enum: ['en', 'am'], default: 'en' })
  @IsOptional()
  @Transform(trim)
  @IsIn(['en', 'am'], { message: 'locale must be en or am' })
  locale?: 'en' | 'am';
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Abebe B.', minLength: 1, maxLength: 80 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 80, {
    message: 'displayName must be between 1 and 80 characters',
  })
  displayName?: string;

  @ApiPropertyOptional({
    example: 'Sharing culture, one lemon at a time.',
    maxLength: 300,
    nullable: true,
    description: 'Send an empty string to clear the bio.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300, { message: 'bio must be 300 characters or fewer' })
  bio?: string;

  @ApiPropertyOptional({ enum: ['en', 'am'] })
  @IsOptional()
  @Transform(trim)
  @IsIn(['en', 'am'], { message: 'locale must be en or am' })
  locale?: 'en' | 'am';
}

export class PublicProfileDto {
  @ApiProperty({ example: '3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e' })
  id!: string;

  @ApiProperty({ example: 'abebe_addis' })
  username!: string;

  @ApiProperty({ example: 'Abebe Bikila' })
  displayName!: string;

  @ApiProperty({
    example: 'Sharing culture, one lemon at a time.',
    nullable: true,
  })
  bio!: string | null;

  @ApiProperty({
    example: '/media/avatars/2f2c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e.png',
    nullable: true,
    description: 'Relative media URL, or null when no avatar is set.',
  })
  avatarUrl!: string | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Cover image URL when set. Cover upload is not implemented yet.',
  })
  coverUrl!: string | null;

  @ApiProperty({
    example: false,
    description:
      'True when the signed-in user and this user have an accepted connection.',
  })
  isConnected!: boolean;

  @ApiProperty({
    example: false,
    description:
      'True when the signed-in user may open a private conversation with this user. Depends on an accepted connection and no block in either direction.',
  })
  canMessage!: boolean;
}

export class OwnProfileDto extends PublicProfileDto {
  @ApiProperty({ enum: ['en', 'am'] })
  locale!: 'en' | 'am';

  @ApiProperty({ example: '2026-12-16T12:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-12-16T12:05:00.000Z' })
  updatedAt!: string;
}
