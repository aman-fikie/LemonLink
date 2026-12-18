import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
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

export class CreateGroupDto {
  @ApiProperty({
    example: 'Weekend Coffee Crew',
    maxLength: 100,
    description: 'Group title, 1 to 100 characters after trimming.',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 100, { message: 'title must be 1 to 100 characters' })
  title!: string;

  @ApiProperty({
    type: [String],
    example: ['22222222-2222-4222-8222-222222222222'],
    description:
      'Initial members. Each user must be an accepted connection of the creator. The creator is always added as owner.',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one connection' })
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true, message: 'memberIds must contain user ids' })
  memberIds!: string[];

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    maxLength: 500,
    description:
      'Optional group avatar URL. Media upload is a later milestone.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  avatarUrl?: string | null;
}

export class ListGroupsQueryDto {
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

export class UpdateGroupDto {
  @ApiPropertyOptional({
    example: 'Addis Coffee Crew',
    maxLength: 100,
    description: 'New group title (owner or admin).',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100, { message: 'title must be 1 to 100 characters' })
  title?: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    maxLength: 500,
    description: 'New group avatar URL, or null to clear it (owner or admin).',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  avatarUrl?: string | null;
}

export class AddGroupMembersDto {
  @ApiProperty({
    type: [String],
    example: ['33333333-3333-4333-8333-333333333333'],
    description:
      'Users to add. Each must be an accepted connection of the signed-in owner or admin. Existing active members are skipped.',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one connection' })
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true, message: 'userIds must contain user ids' })
  userIds!: string[];
}

export class UpdateGroupMemberRoleDto {
  @ApiProperty({
    enum: ['admin', 'member'],
    description:
      'Promote to admin or demote to member. Ownership transfer is not implemented yet.',
  })
  @IsIn(['admin', 'member'], {
    message: 'role must be admin or member',
  })
  role!: 'admin' | 'member';
}

export class GroupMemberDto {
  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  id!: string;

  @ApiProperty({ example: 'mekdes_alemu' })
  username!: string;

  @ApiProperty({ example: 'Mekdes Alemu' })
  displayName!: string;

  @ApiProperty({ example: null, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ enum: ['owner', 'admin', 'member'] })
  role!: 'owner' | 'admin' | 'member';

  @ApiProperty({ example: '2026-12-17T09:00:00.000Z' })
  joinedAt!: string;
}

export class GroupLastMessageDto {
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

export class GroupDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  id!: string;

  @ApiProperty({ enum: ['group'] })
  type!: 'group';

  @ApiProperty({ example: 'Weekend Coffee Crew' })
  title!: string;

  @ApiProperty({ example: null, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  createdBy!: string;

  @ApiProperty({ enum: ['owner', 'admin', 'member'] })
  myRole!: 'owner' | 'admin' | 'member';

  @ApiProperty({ example: 3, description: 'Number of active members.' })
  memberCount!: number;

  @ApiPropertyOptional({
    type: [GroupMemberDto],
    description: 'Active members. Present on group details, not on list items.',
  })
  members?: GroupMemberDto[];

  @ApiProperty({ type: GroupLastMessageDto, nullable: true })
  lastMessage!: GroupLastMessageDto | null;

  @ApiProperty({ example: 0 })
  unreadCount!: number;

  @ApiProperty({ example: '2026-12-17T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-12-17T10:00:00.000Z' })
  updatedAt!: string;
}

export class GroupListDto {
  @ApiProperty({ type: [GroupDto] })
  items!: GroupDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

export class GroupMemberRemovalDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  conversationId!: string;

  @ApiProperty({ example: '22222222-2222-4222-8222-222222222222' })
  userId!: string;

  @ApiProperty({
    example: false,
    description: 'True when the signed-in user left the group.',
  })
  left!: boolean;
}
