import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class DiscoverySearchQueryDto {
  @ApiPropertyOptional({
    description: 'Search both username and display name.',
    maxLength: 80,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({
    description: 'Search by username only.',
    maxLength: 80,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  username?: string;

  @ApiPropertyOptional({
    description: 'Search by display name only.',
    maxLength: 80,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  displayName?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

export class DiscoveryProfileDto {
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

  @ApiProperty({ example: '/media/avatars/x.png', nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ example: null, nullable: true })
  coverUrl!: string | null;
}

export class MyQrCodeDto {
  @ApiProperty({
    example: 'lemonlink://profile/abebe_addis',
    description:
      'Safe payload to encode in the QR code. Contains only a profile URL.',
  })
  payload!: string;

  @ApiProperty({ example: 'abebe_addis' })
  username!: string;

  @ApiProperty({ example: '/profiles/abebe_addis' })
  profileUrl!: string;
}
