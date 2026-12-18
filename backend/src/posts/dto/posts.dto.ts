import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePostDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  body?: string;

  @IsOptional()
  @IsString()
  mediaUrl?: string;

  @IsOptional()
  @IsIn(['public', 'connections'])
  visibility?: 'public' | 'connections';
}

export class UpdatePostDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  body?: string;

  @IsOptional()
  @IsString()
  mediaUrl?: string | null;

  @IsOptional()
  @IsIn(['public', 'connections'])
  visibility?: 'public' | 'connections';
}

export class PostAuthorDto {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export class PostDto {
  id: string;
  author: PostAuthorDto;
  body: string;
  mediaUrl: string | null;
  visibility: 'public' | 'connections';
  createdAt: string;
  updatedAt: string;
}

export class PostPageDto {
  items: PostDto[];
  nextCursor: string | null;
}

export interface CreatePostMediaResponseDto {
  mediaUrl: string;
}
