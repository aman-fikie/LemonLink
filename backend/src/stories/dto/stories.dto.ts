import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateStoryDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  caption?: string;

  @IsOptional()
  @IsString()
  mediaUrl?: string | null;

  @IsOptional()
  @IsIn(['public', 'connections'])
  visibility?: 'public' | 'connections';
}

export class StoryAuthorDto {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export class StoryDto {
  id: string;
  author: StoryAuthorDto;
  caption: string | null;
  mediaUrl: string | null;
  visibility: 'public' | 'connections';
  createdAt: string;
  expiresAt: string;
}

export class StoryGroupDto {
  author: StoryAuthorDto;
  stories: StoryDto[];
}

export class StoryFeedDto {
  groups: StoryGroupDto[];
}

export interface CreateStoryMediaResponseDto {
  mediaUrl: string;
}
