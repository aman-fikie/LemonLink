export interface StoryRecord {
  id: string;
  author_id: string;
  caption: string | null;
  media_url: string | null;
  visibility: 'public' | 'connections';
  created_at: Date | string;
  expires_at: Date | string;
  deleted_at: Date | string | null;
}

export interface StoryWithAuthorRecord extends StoryRecord {
  author_username: string;
  author_display_name: string;
  author_avatar_url: string | null;
}
