export interface ConnectionRecord {
  id: string;
  user_low_id: string;
  user_high_id: string;
  created_at: Date | string;
}

/** Connection row joined with the other user's public profile card. */
export interface ConnectionWithUserRecord extends ConnectionRecord {
  user_id: string;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
}

/** Return the pair in normalized order: user_low_id < user_high_id. */
export function sortUserPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** Stable Kafka key for a user pair, independent of direction. */
export function pairKey(a: string, b: string): string {
  const [low, high] = sortUserPair(a, b);
  return `${low}:${high}`;
}
