import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import type {
  CreateNotificationInput,
  DevicePushProvider,
  DeviceTokenRecord,
  NotificationRecord,
  OutboxEventRow,
} from './notifications.types';

const NOTIFICATION_SELECT = `
  SELECT
    n.id,
    n.user_id,
    n.type,
    n.actor_id,
    n.entity_type,
    n.entity_id,
    n.payload,
    n.title,
    n.body,
    n.read_at,
    n.push_sent_at,
    n.push_attempts,
    n.push_last_error,
    n.created_at,
    u.username AS actor_username,
    p.display_name AS actor_display_name,
    p.avatar_url AS actor_avatar_url
  FROM notifications n
  LEFT JOIN users u ON u.id = n.actor_id
  LEFT JOIN profiles p ON p.user_id = n.actor_id
`;

const DEVICE_COLUMNS = `
  id, user_id, provider, endpoint, created_at, last_seen_at
`;

@Injectable()
export class NotificationsRepository {
  /** Returns false when (eventId, consumerGroup) was already processed. */
  async claimEvent(
    client: DbClient,
    eventId: string,
    consumerGroup: string,
  ): Promise<boolean> {
    const result = await runQuery(
      client,
      `INSERT INTO processed_events (event_id, consumer_group)
       VALUES ($1, $2)
       ON CONFLICT (event_id, consumer_group) DO NOTHING
       RETURNING event_id`,
      [eventId, consumerGroup],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async findActiveUser(
    client: DbClient,
    userId: string,
  ): Promise<{ id: string; locale: 'en' | 'am' } | null> {
    const result = await runQuery<{
      id: string;
      locale: 'en' | 'am';
    }>(
      client,
      `SELECT u.id, COALESCE(p.locale, 'en') AS locale
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'active'`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  async findActiveUserIds(
    client: DbClient,
    userIds: string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const result = await runQuery<{ id: string }>(
      client,
      `SELECT id FROM users
       WHERE id = ANY($1::uuid[]) AND status = 'active'`,
      [userIds],
    );
    return result.rows.map((row) => row.id);
  }

  /** Full block in either direction. */
  async isBlocked(client: DbClient, a: string, b: string): Promise<boolean> {
    const result = await runQuery(
      client,
      `SELECT 1 FROM blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)
       LIMIT 1`,
      [a, b],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async filteredUserIds(
    client: DbClient,
    viewerId: string,
    candidateIds: string[],
  ): Promise<string[]> {
    const unique = [...new Set(candidateIds)].filter((id) => id !== viewerId);
    if (unique.length === 0) return [];
    const result = await runQuery<{ id: string }>(
      client,
      `SELECT candidate AS id
       FROM unnest($2::uuid[]) AS candidate
       WHERE NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = candidate)
            OR (b.blocker_id = candidate AND b.blocked_id = $1)
       )`,
      [viewerId, unique],
    );
    return result.rows.map((row) => row.id);
  }

  /** Accepted connections of a user, active users only. */
  async findConnectionUserIds(
    client: DbClient,
    userId: string,
  ): Promise<string[]> {
    const result = await runQuery<{ id: string }>(
      client,
      `SELECT u.id
       FROM connections c
       JOIN users u ON u.id = CASE
         WHEN c.user_low_id = $1 THEN c.user_high_id
         ELSE c.user_low_id
       END
       WHERE (c.user_low_id = $1 OR c.user_high_id = $1)
         AND u.status = 'active'`,
      [userId],
    );
    return result.rows.map((row) => row.id);
  }

  async findConversationMembers(
    client: DbClient,
    conversationId: string,
  ): Promise<{
    id: string;
    type: string;
    memberIds: string[];
  } | null> {
    const conversation = await runQuery<{ id: string; type: string }>(
      client,
      `SELECT id, type FROM conversations WHERE id = $1`,
      [conversationId],
    );
    if (conversation.rows.length === 0) return null;
    const members = await runQuery<{ user_id: string }>(
      client,
      `SELECT cm.user_id
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = $1
         AND cm.left_at IS NULL
         AND u.status = 'active'`,
      [conversationId],
    );
    return {
      id: conversation.rows[0].id,
      type: conversation.rows[0].type,
      memberIds: members.rows.map((row) => row.user_id),
    };
  }

  async insertNotification(
    client: DbClient,
    input: CreateNotificationInput,
  ): Promise<NotificationRecord> {
    const result = await runQuery<NotificationRecord>(
      client,
      `INSERT INTO notifications
         (user_id, type, actor_id, entity_type, entity_id, payload, title, body)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       RETURNING
         id, user_id, type, actor_id, entity_type, entity_id, payload,
         title, body, read_at, push_sent_at, push_attempts, push_last_error,
         created_at`,
      [
        input.userId,
        input.type,
        input.actorId,
        input.entityType,
        input.entityId,
        JSON.stringify(input.payload),
        input.title,
        input.body,
      ],
    );
    return result.rows[0];
  }

  async findNotificationById(
    client: DbClient,
    id: string,
  ): Promise<NotificationRecord | null> {
    const result = await runQuery<NotificationRecord>(
      client,
      `${NOTIFICATION_SELECT} WHERE n.id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async listNotifications(
    client: DbClient,
    userId: string,
    limit: number,
    cursor: PageCursor | null,
    excludeTypes: string[] = [],
  ): Promise<NotificationRecord[]> {
    const values: unknown[] = [userId, limit + 1];
    let paramIndex = 3;
    let typeSql = '';
    if (excludeTypes.length > 0) {
      values.push(excludeTypes);
      typeSql = ` AND NOT (n.type = ANY($${paramIndex}::text[]))`;
      paramIndex += 1;
    }
    let cursorSql = '';
    if (cursor) {
      values.push(cursor.createdAt, cursor.id);
      cursorSql = ` AND (n.created_at, n.id) < ($${paramIndex}::timestamptz, $${
        paramIndex + 1
      }::uuid)`;
      paramIndex += 2;
    }
    const result = await runQuery<NotificationRecord>(
      client,
      `${NOTIFICATION_SELECT}
       WHERE n.user_id = $1${typeSql}${cursorSql}
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $2`,
      values,
    );
    return result.rows;
  }

  async countUnread(
    client: DbClient,
    userId: string,
    excludeTypes: string[] = [],
  ): Promise<number> {
    const values: unknown[] = [userId];
    let typeSql = '';
    if (excludeTypes.length > 0) {
      values.push(excludeTypes);
      typeSql = ` AND NOT (type = ANY($2::text[]))`;
    }
    const result = await runQuery<{ count: number }>(
      client,
      `SELECT count(*)::int AS count
       FROM notifications
       WHERE user_id = $1 AND read_at IS NULL${typeSql}`,
      values,
    );
    return result.rows[0]?.count ?? 0;
  }

  async markRead(
    client: DbClient,
    notificationId: string,
    userId: string,
  ): Promise<NotificationRecord | null> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE notifications
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [notificationId, userId],
    );
    if (result.rows.length === 0) return null;
    return this.findNotificationById(client, notificationId);
  }

  async markAllRead(client: DbClient, userId: string): Promise<number> {
    const result = await runQuery(
      client,
      `UPDATE notifications
       SET read_at = now()
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
    return result.rowCount ?? 0;
  }

  async registerDevice(
    client: DbClient,
    userId: string,
    provider: DevicePushProvider,
    endpoint: string,
  ): Promise<DeviceTokenRecord> {
    const result = await runQuery<DeviceTokenRecord>(
      client,
      `INSERT INTO device_tokens (user_id, provider, endpoint)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         provider = EXCLUDED.provider,
         last_seen_at = now()
       RETURNING ${DEVICE_COLUMNS}`,
      [userId, provider, endpoint],
    );
    return result.rows[0];
  }

  async deleteDevice(
    client: DbClient,
    userId: string,
    deviceId: string,
  ): Promise<boolean> {
    const result = await runQuery(
      client,
      `DELETE FROM device_tokens WHERE id = $1 AND user_id = $2`,
      [deviceId, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async listDevicesForUser(
    client: DbClient,
    userId: string,
  ): Promise<DeviceTokenRecord[]> {
    const result = await runQuery<DeviceTokenRecord>(
      client,
      `SELECT ${DEVICE_COLUMNS}
       FROM device_tokens
       WHERE user_id = $1
       ORDER BY created_at ASC, id ASC`,
      [userId],
    );
    return result.rows;
  }

  async removeDeviceEndpoint(
    client: DbClient,
    provider: DevicePushProvider,
    endpoint: string,
  ): Promise<void> {
    await runQuery(
      client,
      `DELETE FROM device_tokens WHERE provider = $1 AND endpoint = $2`,
      [provider, endpoint],
    );
  }

  async listPendingPush(
    client: DbClient,
    maxAttempts: number,
    limit: number,
  ): Promise<NotificationRecord[]> {
    const result = await runQuery<NotificationRecord>(
      client,
      `SELECT
         id, user_id, type, actor_id, entity_type, entity_id, payload,
         title, body, read_at, push_sent_at, push_attempts, push_last_error,
         created_at
       FROM notifications
       WHERE push_sent_at IS NULL
         AND push_attempts < $1
         AND created_at > now() - interval '24 hours'
       ORDER BY created_at ASC, id ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [maxAttempts, limit],
    );
    return result.rows;
  }

  async markPushSent(client: DbClient, notificationId: string): Promise<void> {
    await runQuery(
      client,
      `UPDATE notifications
       SET push_sent_at = now(),
           push_last_error = NULL
       WHERE id = $1`,
      [notificationId],
    );
  }

  async markPushFailed(
    client: DbClient,
    notificationId: string,
    errorCode: string,
  ): Promise<void> {
    await runQuery(
      client,
      `UPDATE notifications
       SET push_attempts = push_attempts + 1,
           push_last_error = $2
       WHERE id = $1`,
      [notificationId, errorCode.slice(0, 200)],
    );
  }

  async lockUnpublishedOutbox(
    client: DbClient,
    limit: number,
  ): Promise<OutboxEventRow[]> {
    const result = await runQuery<OutboxEventRow>(
      client,
      `SELECT id, topic, event_key, envelope, attempts
       FROM outbox_events
       WHERE published_at IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    return result.rows;
  }

  async markOutboxPublished(client: DbClient, id: string): Promise<void> {
    await runQuery(
      client,
      `UPDATE outbox_events SET published_at = now() WHERE id = $1`,
      [id],
    );
  }

  async incrementOutboxAttempts(client: DbClient, id: string): Promise<void> {
    await runQuery(
      client,
      `UPDATE outbox_events
       SET attempts = attempts + 1
       WHERE id = $1 AND published_at IS NULL`,
      [id],
    );
  }
}
