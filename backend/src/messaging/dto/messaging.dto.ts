import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class OpenDirectConversationDto {
  @ApiProperty({
    example: '3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e',
    description: 'User id of an established connection.',
  })
  @IsUUID('4', { message: 'userId must be a valid user id' })
  userId!: string;
}

export class ListConversationsQueryDto {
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
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 30;

  @ApiPropertyOptional({
    description:
      'Opaque nextCursor from the previous page. Older messages are returned.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

export class SendMessageDto {
  @ApiProperty({
    example: 'Selam! Are we still meeting for coffee?',
    maxLength: 4000,
    description: 'Text message body. Unicode is allowed; 1 to 4000 characters.',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 4000, { message: 'body must be 1 to 4000 characters' })
  body!: string;

  @ApiPropertyOptional({
    example: 'client-2f9d7a0e',
    maxLength: 128,
    description:
      'Optional client-generated id. Retries with the same id return the existing message and do not create a duplicate.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(128, { message: 'clientEventId must be 128 characters or fewer' })
  clientEventId?: string;
}

export class MarkReadDto {
  @ApiPropertyOptional({
    example: 'a1b2c3d4-0000-4000-8000-000000000001',
    description:
      'Mark messages up to and including this message as read. Omit to mark every current message as read.',
  })
  @IsOptional()
  @IsUUID('4', { message: 'lastReadMessageId must be a valid message id' })
  lastReadMessageId?: string;
}

export class MessageSenderDto {
  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  id!: string;

  @ApiProperty({ example: 'mekdes_alemu' })
  username!: string;

  @ApiProperty({ example: 'Mekdes Alemu' })
  displayName!: string;

  @ApiProperty({ example: '/media/avatars/mekdes.png', nullable: true })
  avatarUrl!: string | null;
}

export class MessageDto {
  @ApiProperty({ example: 'a1b2c3d4-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  conversationId!: string;

  @ApiProperty({ type: MessageSenderDto })
  sender!: MessageSenderDto;

  @ApiProperty({ enum: ['text', 'image', 'system'] })
  type!: 'text' | 'image' | 'system';

  @ApiProperty({
    example: 'Selam! Are we still meeting for coffee?',
    nullable: true,
    description: 'Text body, or null when the message is deleted.',
  })
  body!: string | null;

  @ApiProperty({ example: null, nullable: true })
  mediaUrl!: string | null;

  @ApiProperty({
    example: false,
    description: 'True for a deleted message tombstone.',
  })
  deleted!: boolean;

  @ApiProperty({ example: null, nullable: true })
  deletedAt!: string | null;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: null, nullable: true })
  deliveredAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  readAt!: string | null;

  @ApiProperty({
    enum: ['sent', 'delivered', 'read'],
    description: 'Delivery indicator derived from deliveredAt and readAt.',
  })
  status!: 'sent' | 'delivered' | 'read';

  @ApiProperty({ example: 'client-2f9d7a0e', nullable: true })
  clientEventId!: string | null;

  @ApiProperty({ example: null, nullable: true })
  metadata!: Record<string, unknown> | null;
}

export class MessageListDto {
  @ApiProperty({
    type: [MessageDto],
    description:
      'Messages newest first. Use nextCursor to load older messages.',
  })
  items!: MessageDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

export class ConversationUserDto {
  @ApiProperty({ example: '22222222-2222-4222-8222-222222222222' })
  id!: string;

  @ApiProperty({ example: 'dawit_kebede' })
  username!: string;

  @ApiProperty({ example: 'Dawit Kebede' })
  displayName!: string;

  @ApiProperty({ example: null, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({
    example: true,
    description: 'Shared presence from Redis. Informational only.',
  })
  online!: boolean;

  @ApiProperty({ example: null, nullable: true })
  lastSeen!: string | null;
}

export class ConversationLastMessageDto {
  @ApiProperty({ example: 'a1b2c3d4-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'See you at 5.', nullable: true })
  body!: string | null;

  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  senderId!: string;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: false })
  deleted!: boolean;
}

export class ConversationDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  id!: string;

  @ApiProperty({ enum: ['direct'] })
  type!: 'direct';

  @ApiProperty({ type: ConversationUserDto })
  otherUser!: ConversationUserDto;

  @ApiProperty({ type: ConversationLastMessageDto, nullable: true })
  lastMessage!: ConversationLastMessageDto | null;

  @ApiProperty({ example: 0 })
  unreadCount!: number;

  @ApiProperty({ example: '2026-12-17T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  updatedAt!: string;
}

export class ConversationListDto {
  @ApiProperty({ type: [ConversationDto] })
  items!: ConversationDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

export class ReadReceiptDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  conversationId!: string;

  @ApiProperty({ example: '22222222-2222-4222-8222-222222222222' })
  readerId!: string;

  @ApiProperty({ example: '2026-12-17T10:05:00.000Z' })
  readAt!: string;

  @ApiProperty({
    type: [String],
    description: 'Message ids whose read status changed in this call.',
  })
  messageIds!: string[];
}
