import { Injectable, Logger } from '@nestjs/common';
import type { DbClient } from '../common/database-client';
import type { OutboxEnvelope } from '../events/events.constants';
import { DatabaseService } from '../infra/database.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import {
  type NotificationActorDto,
  type NotificationDto,
} from './dto/notifications.dto';
import { notificationCopy } from './notifications.copy';
import { NotificationsRepository } from './notifications.repository';
import type {
  NotificationRecord,
  NotificationRecipient,
  NotificationType,
  ResolvedEvent,
} from './notifications.types';
import { PushService } from './push/push.service';

export const NOTIFICATIONS_CONSUMER_GROUP = 'notifications-worker';

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item))
    .filter((item): item is string => item !== null);
}

export interface ProcessEnvelopeResult {
  processed: boolean;
  duplicate: boolean;
  notificationIds: string[];
}

/**
 * Turns a domain event from Kafka into in-app notifications and push work.
 *
 * Rules enforced here:
 * - One processed_events row per (eventId, consumer group), in the same
 *   transaction as the notification inserts, so Kafka redelivery cannot create
 *   duplicates.
 * - The actor never receives a notification for their own action.
 * - Recipients must be active users and must not be blocked with the actor.
 * - Event payloads and notification payloads contain ids only; never message
 *   bodies, captions, or private profile data.
 * - Group/direct messages and content events are checked against current
 *   membership/connections, not only the event payload.
 */
@Injectable()
export class NotificationEventsService {
  private readonly logger = new Logger(NotificationEventsService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly database: DatabaseService,
    private readonly bus: RealtimeBus,
    private readonly push: PushService,
  ) {}

  async processEnvelope(
    envelope: OutboxEnvelope,
    consumerGroup = NOTIFICATIONS_CONSUMER_GROUP,
  ): Promise<ProcessEnvelopeResult> {
    if (
      !envelope ||
      typeof envelope.eventId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        envelope.eventId,
      ) ||
      typeof envelope.eventType !== 'string' ||
      envelope.eventType.length === 0
    ) {
      this.logger.warn('Skipped malformed event envelope');
      return { processed: false, duplicate: false, notificationIds: [] };
    }

    const result = await this.database.withTransaction(async (client) => {
      const claimed = await this.repository.claimEvent(
        client,
        envelope.eventId,
        consumerGroup,
      );
      if (!claimed) {
        return { duplicate: true, rows: [] as NotificationRecord[] };
      }

      const resolved = await this.resolveRecipients(client, envelope);
      const inserted: NotificationRecord[] = [];
      const seen = new Set<string>();
      for (const recipient of resolved.recipients) {
        if (!recipient.userId || recipient.userId === recipient.actorId) {
          continue;
        }
        const dedupeKey = [
          recipient.userId,
          recipient.type,
          recipient.entityType ?? '',
          recipient.entityId ?? '',
        ].join(':');
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const active = await this.repository.findActiveUser(
          client,
          recipient.userId,
        );
        if (!active) continue;
        if (
          recipient.actorId &&
          (await this.repository.isBlocked(
            client,
            recipient.userId,
            recipient.actorId,
          ))
        ) {
          continue;
        }

        const copy = notificationCopy(recipient.type, active.locale);
        const row = await this.repository.insertNotification(client, {
          userId: recipient.userId,
          type: recipient.type,
          actorId: recipient.actorId,
          entityType: recipient.entityType,
          entityId: recipient.entityId,
          payload: recipient.payload,
          title: copy.title,
          body: copy.body,
        });
        const full = await this.repository.findNotificationById(client, row.id);
        if (full) inserted.push(full);
      }
      return { duplicate: false, rows: inserted };
    });

    if (result.duplicate) {
      return { processed: false, duplicate: true, notificationIds: [] };
    }

    // Delivery happens after the transaction commits. Failures here never
    // remove the stored notification row.
    for (const row of result.rows) {
      try {
        this.bus.publish({
          type: 'notification.new',
          userId: row.user_id,
          notification: this.toDto(row),
        });
      } catch (error) {
        this.logger.warn(
          `In-app notification emit failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    await Promise.all(
      result.rows.map((row) =>
        this.push.deliver(row).catch((error: unknown) => {
          this.logger.warn(
            `Push delivery failed for ${row.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }),
      ),
    );

    return {
      processed: true,
      duplicate: false,
      notificationIds: result.rows.map((row) => row.id),
    };
  }

  private async resolveRecipients(
    client: DbClient,
    envelope: OutboxEnvelope,
  ): Promise<ResolvedEvent> {
    const p = (envelope.payload ?? {}) as Record<string, unknown>;
    const base = (
      userId: string | null,
      type: NotificationType,
      actorId: string | null,
      entityType: string | null,
      entityId: string | null,
      payload: Record<string, unknown>,
    ): NotificationRecipient | null => {
      if (!userId) return null;
      return {
        userId,
        type,
        actorId: actorId && actorId.length > 0 ? actorId : null,
        entityType,
        entityId,
        payload,
      };
    };
    const compact = (
      items: Array<NotificationRecipient | null>,
    ): NotificationRecipient[] =>
      items.filter((item): item is NotificationRecipient => item !== null);

    switch (envelope.eventType) {
      case 'exchange.requested': {
        const senderId = asString(p.senderId);
        const recipientId = asString(p.recipientId);
        const exchangeId = asString(p.exchangeId);
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              recipientId,
              'exchange_requested',
              senderId,
              'exchange',
              exchangeId,
              { exchangeId, senderId, recipientId },
            ),
          ]),
        };
      }
      case 'exchange.accepted': {
        const senderId = asString(p.senderId);
        const recipientId = asString(p.recipientId);
        const exchangeId = asString(p.exchangeId);
        const connectionId = asString(p.connectionId);
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              senderId,
              'exchange_accepted',
              recipientId,
              'exchange',
              exchangeId,
              {
                exchangeId,
                senderId,
                recipientId,
                ...(connectionId ? { connectionId } : {}),
              },
            ),
          ]),
        };
      }
      case 'exchange.declined': {
        const senderId = asString(p.senderId);
        const recipientId = asString(p.recipientId);
        const exchangeId = asString(p.exchangeId);
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              senderId,
              'exchange_declined',
              recipientId,
              'exchange',
              exchangeId,
              {
                exchangeId,
                senderId,
                recipientId,
              },
            ),
          ]),
        };
      }
      case 'exchange.cancelled': {
        const senderId = asString(p.senderId);
        const recipientId = asString(p.recipientId);
        const exchangeId = asString(p.exchangeId);
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              recipientId,
              'exchange_cancelled',
              senderId,
              'exchange',
              exchangeId,
              { exchangeId, senderId, recipientId },
            ),
          ]),
        };
      }
      case 'message.created': {
        const senderId = asString(p.senderId);
        const conversationId = asString(p.conversationId);
        const messageId = asString(p.messageId);
        if (!senderId || !conversationId) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const conversation = await this.repository.findConversationMembers(
          client,
          conversationId,
        );
        if (!conversation) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const isGroup =
          conversation.type === 'group' || p.conversationType === 'group';
        if (isGroup) {
          const members = conversation.memberIds.filter(
            (id) => id !== senderId,
          );
          const allowed = await this.repository.filteredUserIds(
            client,
            senderId,
            members,
          );
          return {
            eventType: envelope.eventType,
            recipients: compact(
              allowed.map((userId) =>
                base(
                  userId,
                  'message_received',
                  senderId,
                  'conversation',
                  conversationId,
                  {
                    conversationId,
                    messageId,
                    senderId,
                    conversationType: 'group',
                  },
                ),
              ),
            ),
          };
        }
        const recipientId = asString(p.recipientId);
        if (
          !recipientId ||
          !conversation.memberIds.includes(senderId) ||
          !conversation.memberIds.includes(recipientId)
        ) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              recipientId,
              'message_received',
              senderId,
              'conversation',
              conversationId,
              { conversationId, messageId, senderId },
            ),
          ]),
        };
      }
      case 'group.created': {
        const groupId = asString(p.groupId) ?? asString(p.conversationId);
        const conversationId =
          asString(p.conversationId) ?? asString(p.groupId);
        const creatorId = asString(p.creatorId);
        if (!groupId || !conversationId || !creatorId) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const conversation = await this.repository.findConversationMembers(
          client,
          conversationId,
        );
        const candidates = conversation
          ? conversation.memberIds
          : asStringArray(p.memberIds);
        return {
          eventType: envelope.eventType,
          recipients: compact(
            candidates.map((userId) =>
              base(userId, 'group_added', creatorId, 'group', groupId, {
                groupId,
                conversationId,
                creatorId,
              }),
            ),
          ),
        };
      }
      case 'group.member_added': {
        const groupId = asString(p.groupId) ?? asString(p.conversationId);
        const conversationId =
          asString(p.conversationId) ?? asString(p.groupId);
        const actorId = asString(p.actorId);
        if (!groupId || !conversationId || !actorId) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const payloadIds = asStringArray(p.memberIds);
        const conversation = await this.repository.findConversationMembers(
          client,
          conversationId,
        );
        const current = conversation ? conversation.memberIds : null;
        const candidates = current
          ? payloadIds.filter((id) => current.includes(id))
          : payloadIds;
        return {
          eventType: envelope.eventType,
          recipients: compact(
            candidates.map((userId) =>
              base(userId, 'group_added', actorId, 'group', groupId, {
                groupId,
                conversationId,
                actorId,
              }),
            ),
          ),
        };
      }
      case 'group.member_removed': {
        const groupId = asString(p.groupId) ?? asString(p.conversationId);
        const conversationId =
          asString(p.conversationId) ?? asString(p.groupId);
        const actorId = asString(p.actorId);
        const targetId = asString(p.userId);
        const reason = asString(p.reason) ?? 'removed';
        if (
          !groupId ||
          !conversationId ||
          !actorId ||
          !targetId ||
          reason !== 'removed'
        ) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(targetId, 'group_removed', actorId, 'group', groupId, {
              groupId,
              conversationId,
              actorId,
            }),
          ]),
        };
      }
      case 'call.missed': {
        const callId = asString(p.callId);
        const callerId = asString(p.callerId);
        const calleeId = asString(p.calleeId);
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(calleeId, 'missed_call', callerId, 'call', callId, {
              callId,
              callerId,
              calleeId,
            }),
          ]),
        };
      }
      case 'post.created':
      case 'story.created': {
        const isPost = envelope.eventType === 'post.created';
        const entityId = asString(isPost ? p.postId : p.storyId);
        const authorId = asString(p.authorId);
        if (!entityId || !authorId) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const connections = await this.repository.findConnectionUserIds(
          client,
          authorId,
        );
        const allowed = await this.repository.filteredUserIds(
          client,
          authorId,
          connections,
        );
        const type: NotificationType = isPost
          ? 'post_created'
          : 'story_created';
        return {
          eventType: envelope.eventType,
          recipients: compact(
            allowed.map((userId) =>
              base(
                userId,
                type,
                authorId,
                isPost ? 'post' : 'story',
                entityId,
                isPost
                  ? {
                      postId: entityId,
                      authorId,
                      visibility: asString(p.visibility) ?? 'public',
                    }
                  : {
                      storyId: entityId,
                      authorId,
                      visibility: asString(p.visibility) ?? 'public',
                    },
              ),
            ),
          ),
        };
      }
      case 'community.membership_requested': {
        const communityId = asString(p.communityId);
        const requestId = asString(p.requestId);
        const requesterId = asString(p.userId);
        const ownerId = asString(p.ownerId);
        if (!communityId || !requestId || !requesterId) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        const admins = await this.repository.findCommunityAdminIds(
          client,
          communityId,
        );
        const recipients =
          admins.length > 0 ? admins : ownerId ? [ownerId] : [];
        const allowed = await this.repository.filteredUserIds(
          client,
          requesterId,
          recipients,
        );
        return {
          eventType: envelope.eventType,
          recipients: compact(
            allowed.map((userId) =>
              base(
                userId,
                'community_requested',
                requesterId,
                'community',
                communityId,
                { communityId, requestId, userId: requesterId },
              ),
            ),
          ),
        };
      }
      case 'community.membership_approved':
      case 'community.membership_rejected': {
        const communityId = asString(p.communityId);
        const requestId = asString(p.requestId);
        const userId = asString(p.userId);
        const reviewedBy = asString(p.reviewedBy);
        const type: NotificationType =
          envelope.eventType === 'community.membership_approved'
            ? 'community_approved'
            : 'community_rejected';
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(userId, type, reviewedBy, 'community', communityId, {
              communityId,
              requestId,
              reviewedBy,
            }),
          ]),
        };
      }
      case 'moderation.action_taken': {
        const reportId = asString(p.reportId);
        const affectedUserId = asString(p.affectedUserId);
        const action = asString(p.action);
        const targetType = asString(p.targetType);
        const targetId = asString(p.targetId);
        if (!affectedUserId || !reportId || !action) {
          return { eventType: envelope.eventType, recipients: [] };
        }
        return {
          eventType: envelope.eventType,
          recipients: compact([
            base(
              affectedUserId,
              'moderation_action',
              null,
              'report',
              reportId,
              {
                reportId,
                action,
                targetType,
                targetId,
              },
            ),
          ]),
        };
      }
      default:
        return { eventType: envelope.eventType, recipients: [] };
    }
  }

  toDto(row: NotificationRecord): NotificationDto {
    let actor: NotificationActorDto | null = null;
    if (row.actor_id && row.actor_username) {
      actor = {
        id: row.actor_id,
        username: row.actor_username,
        displayName: row.actor_display_name ?? row.actor_username,
        avatarUrl: row.actor_avatar_url ?? null,
      };
    }
    return {
      id: row.id,
      type: row.type,
      actor,
      entityType: row.entity_type,
      entityId: row.entity_id,
      payload: row.payload ?? {},
      title: row.title,
      body: row.body,
      readAt: iso(row.read_at),
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    };
  }
}
