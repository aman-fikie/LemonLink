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

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class SendLemonDto {
  @ApiProperty({
    example: '3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e',
    description: 'User id of the recipient. Must not be the sender.',
  })
  @IsUUID('4', { message: 'recipientId must be a valid user id' })
  recipientId!: string;

  @ApiPropertyOptional({
    example: 'Selam! Sharing a lemon with you.',
    maxLength: 300,
    description: 'Optional short greeting (up to 300 characters).',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300, { message: 'message must be 300 characters or fewer' })
  message?: string;
}

export class ListExchangesQueryDto {
  @ApiPropertyOptional({
    enum: ['incoming', 'outgoing'],
    description:
      'incoming = sent to me, outgoing = sent by me. Omit to get both (exchange history).',
  })
  @IsOptional()
  @Transform(trim)
  @IsIn(['incoming', 'outgoing'], {
    message: 'direction must be incoming or outgoing',
  })
  direction?: 'incoming' | 'outgoing';

  @ApiPropertyOptional({
    enum: ['pending', 'accepted', 'declined', 'cancelled'],
  })
  @IsOptional()
  @Transform(trim)
  @IsIn(['pending', 'accepted', 'declined', 'cancelled'], {
    message: 'status must be pending, accepted, declined, or cancelled',
  })
  status?: 'pending' | 'accepted' | 'declined' | 'cancelled';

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

export class ExchangeUserDto {
  @ApiProperty({ example: '3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e' })
  id!: string;

  @ApiProperty({ example: 'abebe_addis' })
  username!: string;

  @ApiProperty({ example: 'Abebe Bikila' })
  displayName!: string;

  @ApiProperty({ example: '/media/avatars/x.png', nullable: true })
  avatarUrl!: string | null;
}

export class LemonExchangeDto {
  @ApiProperty({ example: 'a1b2c3d4-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({
    enum: ['pending', 'accepted', 'declined', 'cancelled'],
  })
  status!: 'pending' | 'accepted' | 'declined' | 'cancelled';

  @ApiProperty({
    example: 'Sharing a lemon with you.',
    nullable: true,
  })
  message!: string | null;

  @ApiProperty({
    enum: ['incoming', 'outgoing'],
    description: 'Direction relative to the signed-in user.',
  })
  direction!: 'incoming' | 'outgoing';

  @ApiProperty({ type: ExchangeUserDto })
  sender!: ExchangeUserDto;

  @ApiProperty({ type: ExchangeUserDto })
  recipient!: ExchangeUserDto;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: null, nullable: true })
  respondedAt!: string | null;

  @ApiPropertyOptional({
    example: 'b2c3d4e5-0000-4000-8000-000000000002',
    nullable: true,
    description:
      'Direct conversation id. Present in the accept response after the connection is established.',
  })
  conversationId?: string;
}

export class ExchangeListDto {
  @ApiProperty({ type: [LemonExchangeDto] })
  items!: LemonExchangeDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}
