export const REPORT_TARGET_TYPES = [
  'user',
  'post',
  'story',
  'message',
  'community',
] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  'harassment',
  'spam',
  'impersonation',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = [
  'open',
  'reviewing',
  'resolved',
  'dismissed',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const MODERATION_ACTIONS = [
  'none',
  'remove_content',
  'suspend_user',
] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export interface BlockedUserRecord {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  blocked_at: Date | string;
}

export interface ReportRecord {
  id: string;
  reporter_id: string;
  target_type: ReportTargetType;
  target_id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  reviewed_by: string | null;
  created_at: Date | string;
  reviewed_at: Date | string | null;
}

export interface ReportWithUsersRecord extends ReportRecord {
  reporter_username: string;
  reporter_display_name: string;
  reporter_avatar_url: string | null;
  reviewer_username: string | null;
  reviewer_display_name: string | null;
}

export interface ModerationActionRecord {
  id: string;
  report_id: string | null;
  moderator_id: string | null;
  moderator_username: string | null;
  moderator_display_name: string | null;
  action: string;
  target_type: ReportTargetType | null;
  target_id: string | null;
  from_status: ReportStatus | null;
  to_status: ReportStatus | null;
  details: Record<string, unknown>;
  created_at: Date | string;
}

export interface ReportTargetRecord {
  id: string;
  author_id: string | null;
}
