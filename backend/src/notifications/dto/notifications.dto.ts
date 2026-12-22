import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Opaque nextCursor from the previous page.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({
    description:
      'Comma-separated notification types to exclude from the result and unread count.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(512)
  excludeTypes?: string;
}

export class NotificationActorDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'dawit_kebede' })
  username!: string;

  @ApiProperty({ example: 'Dawit Kebede' })
  displayName!: string;

  @ApiPropertyOptional({ nullable: true, example: '/media/avatars/dawit.png' })
  avatarUrl!: string | null;
}

export class NotificationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    enum: [
      'exchange_requested',
      'exchange_accepted',
      'exchange_declined',
      'exchange_cancelled',
      'message_received',
      'group_added',
      'group_removed',
      'missed_call',
      'post_created',
      'story_created',
    ],
  })
  type!: string;

  @ApiPropertyOptional({ type: NotificationActorDto, nullable: true })
  actor!: NotificationActorDto | null;

  @ApiPropertyOptional({ nullable: true, example: 'conversation' })
  entityType!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  entityId!: string | null;

  @ApiProperty({
    type: Object,
    description:
      'Ids and small metadata only. Never message bodies or secrets.',
  })
  payload!: Record<string, unknown>;

  @ApiPropertyOptional({ nullable: true })
  title!: string | null;

  @ApiPropertyOptional({ nullable: true })
  body!: string | null;

  @ApiPropertyOptional({
    format: 'date-time',
    nullable: true,
    description: 'Null while unread.',
  })
  readAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class NotificationListDto {
  @ApiProperty({ type: [NotificationDto] })
  items!: NotificationDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ example: 3 })
  unreadCount!: number;
}

export class UnreadCountDto {
  @ApiProperty({ example: 3 })
  unreadCount!: number;
}

export class ReadAllNotificationsDto {
  @ApiProperty({ example: 3, description: 'Rows changed to read.' })
  updated!: number;

  @ApiProperty({ example: 0 })
  unreadCount!: number;
}

export class RegisterDeviceDto {
  @ApiProperty({
    enum: ['apns', 'unifiedpush'],
    description:
      'Push transport for this device. APNs is for iOS; UnifiedPush (for example ntfy) is for Android. Firebase is not used.',
  })
  @Transform(trim)
  @IsIn(['apns', 'unifiedpush'], {
    message: 'provider must be apns or unifiedpush',
  })
  provider!: 'apns' | 'unifiedpush';

  @ApiProperty({
    example: 'https://push.example.test/lemonlink/topic-abc123',
    minLength: 1,
    maxLength: 2048,
    description:
      'APNs device token for ios, or the full UnifiedPush endpoint URL for Android.',
  })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  endpoint!: string;
}

export class DeviceTokenDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['apns', 'unifiedpush'] })
  provider!: 'apns' | 'unifiedpush';

  @ApiProperty()
  endpoint!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  lastSeenAt!: string;
}
