export interface ProfileRecord {
  user_id: string;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  locale: 'en' | 'am';
  created_at: Date | string;
  updated_at: Date | string;
}

/** Public profile row: no locale, timestamps, or account data. */
export interface PublicProfileRecord {
  user_id: string;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
}
