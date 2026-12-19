import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MODERATION_ACTIONS,
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  type ModerationAction,
  type ReportReason,
  type ReportStatus,
  type ReportTargetType,
} from '../moderation.types';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class BlockUserDto {
  @ApiProperty({ description: 'User id to block.', format: 'uuid' })
  @IsUUID('4')
  userId!: string;
}

export class ListBlocksQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Opaque nextCursor from the previous page.',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
}

export class CreateReportDto {
  @ApiProperty({ enum: REPORT_TARGET_TYPES })
  @IsIn(REPORT_TARGET_TYPES)
  targetType!: ReportTargetType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  targetId!: string;

  @ApiProperty({
    enum: REPORT_REASONS,
    description: 'Confirmed report reason from the SRS.',
  })
  @IsIn(REPORT_REASONS)
  reason!: ReportReason;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  details?: string;
}

export class ListReportsQueryDto {
  @ApiPropertyOptional({ enum: REPORT_STATUSES })
  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status?: ReportStatus;

  @ApiPropertyOptional({ enum: REPORT_TARGET_TYPES })
  @IsOptional()
  @IsIn(REPORT_TARGET_TYPES)
  targetType?: ReportTargetType;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Opaque nextCursor from the previous page.',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
}

export class UpdateReportDto {
  @ApiPropertyOptional({
    enum: REPORT_STATUSES,
    description: 'New report status.',
  })
  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status?: ReportStatus;

  @ApiPropertyOptional({
    enum: MODERATION_ACTIONS,
    description:
      'Moderation action: none, remove_content (post/story/message), or suspend_user (user target or content author).',
  })
  @IsOptional()
  @IsIn(MODERATION_ACTIONS)
  action?: ModerationAction;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ReportUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;
}

export class BlockedUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;

  @ApiProperty()
  blockedAt!: string;
}

export class BlockListDto {
  @ApiProperty({ type: [BlockedUserDto] })
  items!: BlockedUserDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

export class BlockResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  blocked!: boolean;
}

export class UnblockResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  unblocked!: boolean;
}

export class ModerationHistoryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  action!: string;

  @ApiProperty({ type: ReportUserDto, nullable: true })
  moderator!: { id: string; username: string; displayName: string } | null;

  @ApiProperty({ nullable: true })
  targetType!: ReportTargetType | null;

  @ApiProperty({ nullable: true })
  targetId!: string | null;

  @ApiProperty({ nullable: true })
  fromStatus!: ReportStatus | null;

  @ApiProperty({ nullable: true })
  toStatus!: ReportStatus | null;

  @ApiProperty()
  details!: Record<string, unknown>;

  @ApiProperty()
  createdAt!: string;
}

export class ReportDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reporter!: ReportUserDto;

  @ApiProperty({ enum: REPORT_TARGET_TYPES })
  targetType!: ReportTargetType;

  @ApiProperty({ format: 'uuid' })
  targetId!: string;

  @ApiProperty({ enum: REPORT_REASONS })
  reason!: ReportReason;

  @ApiProperty({ nullable: true })
  details!: string | null;

  @ApiProperty({ enum: REPORT_STATUSES })
  status!: ReportStatus;

  @ApiProperty({ nullable: true })
  reviewedBy!: string | null;

  @ApiProperty({ nullable: true })
  reviewedAt!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class ReportDetailDto extends ReportDto {
  @ApiProperty({ type: [ModerationHistoryDto] })
  history!: ModerationHistoryDto[];
}

export class ReportListDto {
  @ApiProperty({ type: [ReportDto] })
  items!: ReportDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}
