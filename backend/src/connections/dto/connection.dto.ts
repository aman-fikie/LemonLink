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

export class ListConnectionsQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Opaque cursor from the previous page (nextCursor).',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

export class ConnectionUserDto {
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
}

export class ConnectionDto {
  @ApiProperty({ example: 'a1b2c3d4-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  connectedAt!: string;

  @ApiProperty({ type: ConnectionUserDto })
  user!: ConnectionUserDto;
}

export class ConnectionListDto {
  @ApiProperty({ type: [ConnectionDto] })
  items!: ConnectionDto[];

  @ApiProperty({
    example: 'MjAyNi0xMi0xN1QxMDowMDowMC4wMDBafGFiYw',
    nullable: true,
    description: 'Cursor for the next page, or null when there are no more.',
  })
  nextCursor!: string | null;
}
