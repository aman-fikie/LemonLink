/** Kafka topic for one-to-one call events. */
export const CALL_EVENTS_TOPIC = 'call.events';

/** Kafka topic for connection, block, and Lemon Exchange events. */
export const CONNECTION_EVENTS_TOPIC = 'connection.events';

/** Kafka topic for report and moderation action events. */
export const MODERATION_EVENTS_TOPIC = 'moderation.events';

/** Kafka topic for messaging and group events. */
export const MESSAGING_EVENTS_TOPIC = 'messaging.events';

/** Kafka topic for social feed and content events. */
export const CONTENT_EVENTS_TOPIC = 'content.events';

/** Event types produced on the connection events topic. */
export const CONNECTION_EVENT_TYPES = [
  'exchange.requested',
  'exchange.accepted',
  'exchange.declined',
  'exchange.cancelled',
  'connection.created',
  'connection.removed',
  'user.blocked',
  'user.unblocked',
] as const;

export type ConnectionEventType = (typeof CONNECTION_EVENT_TYPES)[number];

/** Event types produced on the messaging events topic. */
export const MESSAGING_EVENT_TYPES = [
  'message.created',
  'message.deleted',
  'group.created',
  'group.member_added',
  'group.member_removed',
] as const;

export type MessagingEventType = (typeof MESSAGING_EVENT_TYPES)[number];

/** Event types produced on the content events topic. */
export const CONTENT_EVENT_TYPES = [
  'post.created',
  'post.updated',
  'post.deleted',
  'story.created',
  'story.deleted',
  'story.expired',
] as const;

export type ContentEventType = (typeof CONTENT_EVENT_TYPES)[number];

/** Kafka topic for community membership events. */
export const COMMUNITY_EVENTS_TOPIC = 'community.events';

/** Event types produced on the community events topic. */
export const COMMUNITY_EVENT_TYPES = [
  'community.membership_requested',
  'community.membership_approved',
  'community.membership_rejected',
] as const;

export type CommunityEventType = (typeof COMMUNITY_EVENT_TYPES)[number];

/** Event types produced on the moderation events topic. */
export const MODERATION_EVENT_TYPES = [
  'report.created',
  'moderation.action_taken',
] as const;

export type ModerationEventType = (typeof MODERATION_EVENT_TYPES)[number];

/** Event types produced on the call events topic. */
export const CALL_EVENT_TYPES = [
  'call.initiated',
  'call.answered',
  'call.ended',
  'call.missed',
] as const;

export type CallEventType = (typeof CALL_EVENT_TYPES)[number];

export type DomainEventType =
  | ConnectionEventType
  | MessagingEventType
  | CallEventType
  | ContentEventType
  | CommunityEventType
  | ModerationEventType;

export const EVENT_TOPIC_BY_TYPE: Record<DomainEventType, string> = {
  'exchange.requested': CONNECTION_EVENTS_TOPIC,
  'exchange.accepted': CONNECTION_EVENTS_TOPIC,
  'exchange.declined': CONNECTION_EVENTS_TOPIC,
  'exchange.cancelled': CONNECTION_EVENTS_TOPIC,
  'connection.created': CONNECTION_EVENTS_TOPIC,
  'connection.removed': CONNECTION_EVENTS_TOPIC,
  'user.blocked': CONNECTION_EVENTS_TOPIC,
  'user.unblocked': CONNECTION_EVENTS_TOPIC,
  'message.created': MESSAGING_EVENTS_TOPIC,
  'message.deleted': MESSAGING_EVENTS_TOPIC,
  'group.created': MESSAGING_EVENTS_TOPIC,
  'group.member_added': MESSAGING_EVENTS_TOPIC,
  'group.member_removed': MESSAGING_EVENTS_TOPIC,
  'call.initiated': CALL_EVENTS_TOPIC,
  'call.answered': CALL_EVENTS_TOPIC,
  'call.ended': CALL_EVENTS_TOPIC,
  'call.missed': CALL_EVENTS_TOPIC,
  'post.created': CONTENT_EVENTS_TOPIC,
  'post.updated': CONTENT_EVENTS_TOPIC,
  'post.deleted': CONTENT_EVENTS_TOPIC,
  'story.created': CONTENT_EVENTS_TOPIC,
  'story.deleted': CONTENT_EVENTS_TOPIC,
  'story.expired': CONTENT_EVENTS_TOPIC,
  'community.membership_requested': COMMUNITY_EVENTS_TOPIC,
  'community.membership_approved': COMMUNITY_EVENTS_TOPIC,
  'community.membership_rejected': COMMUNITY_EVENTS_TOPIC,
  'report.created': MODERATION_EVENTS_TOPIC,
  'moderation.action_taken': MODERATION_EVENTS_TOPIC,
};

export const EVENT_PRODUCERS = [
  'lemon-exchange',
  'connections',
  'messaging',
  'groups',
  'calls',
  'posts',
  'stories',
  'communities',
  'moderation',
] as const;

export type EventProducer = (typeof EVENT_PRODUCERS)[number];

/** Common event envelope (docs/architecture/realtime-communication.md 3.1). */
export interface OutboxEnvelope {
  eventId: string;
  eventType: DomainEventType;
  eventVersion: number;
  occurredAt: string;
  producer: EventProducer;
  key: string;
  payload: Record<string, unknown>;
}
