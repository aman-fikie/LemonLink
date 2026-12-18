import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateCommunityDto {
  @ApiProperty({
    example: 'Addis Coffee Lovers',
    minLength: 3,
    maxLength: 80,
    description: 'Community name, 3 to 80 characters after trimming.',
  })
  @Transform(trim)
  @IsString()
  @Length(3, 80, { message: 'name must be 3 to 80 characters' })
  name!: string;

  @ApiProperty({
    example: 'A community for people who love Ethiopian coffee traditions.',
    minLength: 1,
    maxLength: 500,
  })
  @Transform(trim)
  @IsString()
  @Length(1, 500, { message: 'description must be 1 to 500 characters' })
  description!: string;

  @ApiProperty({
    example: 'Culture',
    minLength: 1,
    maxLength: 50,
    description: 'Short category label.',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 50, { message: 'category must be 1 to 50 characters' })
  category!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    maxLength: 500,
    description: 'Optional community avatar URL.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  avatarUrl?: string | null;
}

export class UpdateCommunityDto {
  @ApiPropertyOptional({
    example: 'Addis Coffee Lovers',
    minLength: 3,
    maxLength: 80,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(3, 80, { message: 'name must be 3 to 80 characters' })
  name?: string;

  @ApiPropertyOptional({
    example: 'A community for people who love Ethiopian coffee traditions.',
    minLength: 1,
    maxLength: 500,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 500, { message: 'description must be 1 to 500 characters' })
  description?: string;

  @ApiPropertyOptional({ example: 'Culture', minLength: 1, maxLength: 50 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 50, { message: 'category must be 1 to 50 characters' })
  category?: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    maxLength: 500,
    description: 'New avatar URL, or null to clear it.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  avatarUrl?: string | null;
}

export class ListCommunitiesQueryDto {
  @ApiPropertyOptional({
    description: 'Case-insensitive search in name, description, or category.',
    maxLength: 80,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({
    description: 'Exact category filter (case-insensitive).',
    maxLength: 50,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  category?: string;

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

export class ListJoinRequestsQueryDto {
  @ApiPropertyOptional({
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
    default: 'pending',
  })
  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected', 'cancelled'], {
    message: 'status must be pending, approved, rejected, or cancelled',
  })
  status?: 'pending' | 'approved' | 'rejected' | 'cancelled' = 'pending';

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}

export class UpdateCommunityMemberRoleDto {
  @ApiProperty({
    enum: ['admin', 'member'],
    description:
      'Promote to admin or demote to member. Ownership transfer is not implemented yet.',
  })
  @IsIn(['admin', 'member'], { message: 'role must be admin or member' })
  role!: 'admin' | 'member';
}

export class CommunityMemberDto {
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

  @ApiProperty({ example: '2026-12-18T09:00:00.000Z' })
  joinedAt!: string;
}

export class CommunityDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  id!: string;

  @ApiProperty({ example: 'Addis Coffee Lovers' })
  name!: string;

  @ApiProperty({ example: 'A community for coffee lovers.' })
  description!: string;

  @ApiProperty({ example: 'Culture' })
  category!: string;

  @ApiProperty({ example: null, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({
    example: '11111111-1111-4111-8111-111111111111',
    description: 'Creator user id. The creator is the community owner.',
  })
  ownerId!: string;

  @ApiProperty({ example: 3 })
  memberCount!: number;

  @ApiProperty({
    enum: ['owner', 'admin', 'member'],
    nullable: true,
    description:
      'The signed-in user role, or null when not an approved member.',
  })
  myRole!: 'owner' | 'admin' | 'member' | null;

  @ApiProperty({
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
    nullable: true,
    description:
      'Status of the latest membership request when the viewer is not a member. Null when no request exists or when already a member.',
  })
  myRequestStatus!: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;

  @ApiPropertyOptional({
    type: [CommunityMemberDto],
    description:
      'Approved members, visible to approved members only. Blocked pairs are hidden from each other. Present on detail responses for members.',
  })
  members?: CommunityMemberDto[];

  @ApiPropertyOptional({
    nullable: true,
    example: 2,
    description:
      'Pending request count, visible to owners and admins only. Present on detail responses.',
  })
  pendingRequestCount?: number | null;

  @ApiProperty({ example: '2026-12-18T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-12-18T09:00:00.000Z' })
  updatedAt!: string;
}

export class CommunityListDto {
  @ApiProperty({ type: [CommunityDto] })
  items!: CommunityDto[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

export class CommunityMemberListDto {
  @ApiProperty({ type: [CommunityMemberDto] })
  items!: CommunityMemberDto[];
}

export class MembershipRequestUserDto {
  @ApiProperty({ example: '22222222-2222-4222-8222-222222222222' })
  id!: string;

  @ApiProperty({ example: 'dawit_kebede' })
  username!: string;

  @ApiProperty({ example: 'Dawit Kebede' })
  displayName!: string;

  @ApiProperty({ example: null, nullable: true })
  avatarUrl!: string | null;
}

export class MembershipRequestDto {
  @ApiProperty({ example: 'c3d4e5f6-0000-4000-8000-000000000003' })
  id!: string;

  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  communityId!: string;

  @ApiProperty({ type: MembershipRequestUserDto })
  user!: MembershipRequestUserDto;

  @ApiProperty({ enum: ['pending', 'approved', 'rejected', 'cancelled'] })
  status!: 'pending' | 'approved' | 'rejected' | 'cancelled';

  @ApiProperty({ example: '2026-12-18T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: null, nullable: true })
  reviewedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  reviewedBy!: string | null;
}

export class MembershipRequestListDto {
  @ApiProperty({ type: [MembershipRequestDto] })
  items!: MembershipRequestDto[];
}

export class CommunityMemberRemovalDto {
  @ApiProperty({ example: 'b2c3d4e5-0000-4000-8000-000000000002' })
  communityId!: string;

  @ApiProperty({ example: '22222222-2222-4222-8222-222222222222' })
  userId!: string;

  @ApiProperty({
    example: false,
    description: 'True when the signed-in user left the community.',
  })
  left!: boolean;
}
