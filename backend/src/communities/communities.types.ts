export type CommunityRole = 'owner' | 'admin' | 'member';

export type MembershipRequestStatus =
  'pending' | 'approved' | 'rejected' | 'cancelled';

export interface CommunityRecord {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  category: string;
  avatar_url: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CommunitySummaryRecord extends CommunityRecord {
  member_count: number;
  my_role: CommunityRole | null;
  my_request_status: MembershipRequestStatus | null;
  pending_request_count: number;
}

export interface CommunityMemberRecord {
  community_id: string;
  user_id: string;
  role: CommunityRole;
  joined_at: Date | string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

export interface MembershipRequestRecord {
  id: string;
  community_id: string;
  user_id: string;
  status: MembershipRequestStatus;
  reviewed_by: string | null;
  created_at: Date | string;
  reviewed_at: Date | string | null;
}

export interface MembershipRequestWithUserRecord extends MembershipRequestRecord {
  username: string;
  display_name: string;
  avatar_url: string | null;
}
