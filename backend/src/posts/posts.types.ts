export interface PostRecord {
  id: string;
  author_id: string;
  body: string;
  media_url: string | null;
  visibility: 'public' | 'connections';
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface PostWithAuthorRecord extends PostRecord {
  author_username: string;
  author_display_name: string;
  author_avatar_url: string | null;
}
