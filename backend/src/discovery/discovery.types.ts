import type { PublicProfileDto } from '../profiles/dto/profile.dto';

export interface DiscoveryProfileRecord {
  user_id: string;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  status: string;
}

export type DiscoverySearchFilters = {
  q?: string;
  username?: string;
  displayName?: string;
};

export type DiscoveryPublicProfile = PublicProfileDto;
