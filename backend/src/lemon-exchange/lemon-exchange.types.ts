export type ExchangeStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export type ExchangeDirection = 'incoming' | 'outgoing';

export interface ExchangeRecord {
  id: string;
  sender_id: string;
  recipient_id: string;
  status: ExchangeStatus;
  message: string | null;
  created_at: Date | string;
  responded_at: Date | string | null;
}

/** Exchange row joined with both users' public profile cards. */
export interface ExchangeWithUsersRecord extends ExchangeRecord {
  sender_username: string;
  sender_display_name: string;
  sender_avatar_url: string | null;
  recipient_username: string;
  recipient_display_name: string;
  recipient_avatar_url: string | null;
}

/** Active recipient lookup used before sending a lemon. */
export interface ActiveUserRecord {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}
