import type { DomainEventType } from '../events/events.constants';

export const NOTIFICATION_TYPES = [
  'exchange_requested',
  'exchange_accepted',
  'exchange_declined',
  'exchange_cancelled',
  'message_received',
  'group_added',
  'group_removed',
  'missed_call',
  'post_created',
  'story_created',
  'community_requested',
  'community_approved',
  'community_rejected',
  'moderation_action',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type DevicePushProvider = 'apns' | 'unifiedpush';

export interface NotificationRecord {
  id: string;
  user_id: string;
  type: NotificationType;
  actor_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  payload: Record<string, unknown>;
  title: string | null;
  body: string | null;
  read_at: Date | string | null;
  push_sent_at: Date | string | null;
  push_attempts: number;
  push_last_error: string | null;
  created_at: Date | string;
  actor_username?: string | null;
  actor_display_name?: string | null;
  actor_avatar_url?: string | null;
}

export interface DeviceTokenRecord {
  id: string;
  user_id: string;
  provider: DevicePushProvider;
  endpoint: string;
  created_at: Date | string;
  last_seen_at: Date | string;
}

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  actorId: string | null;
  entityType: string | null;
  entityId: string | null;
  payload: Record<string, unknown>;
  title: string;
  body: string;
}

export interface OutboxEventRow {
  id: string;
  topic: string;
  event_key: string;
  envelope: unknown;
  attempts: number;
}

export interface NotificationRecipient {
  userId: string;
  type: NotificationType;
  actorId: string | null;
  entityType: string | null;
  entityId: string | null;
  payload: Record<string, unknown>;
}

export interface ResolvedEvent {
  eventType: DomainEventType;
  recipients: NotificationRecipient[];
}
