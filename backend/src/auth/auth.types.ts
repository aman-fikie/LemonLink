export type PlatformRole = 'user' | 'moderator';
export type AccountStatus = 'active' | 'suspended' | 'deleted';
export type AgeBand = '13-17' | '18+';

/** User row joined with its profile, as returned by the auth repository. */
export interface UserRecord {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  password_hash: string;
  /** ISO date (YYYY-MM-DD), selected with to_char to avoid timezone shifts. */
  date_of_birth: string;
  role: PlatformRole;
  status: AccountStatus;
  display_name: string;
  bio: string | null;
  locale: 'en' | 'am';
  created_at: Date | string;
}

export interface AuthenticatedUser {
  id: string;
  sessionId: string;
  role: PlatformRole;
  username: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  bio: string | null;
  locale: 'en' | 'am';
  status: AccountStatus;
  ageBand: AgeBand;
  createdAt: string;
}
