import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type {
  ActiveUserRecord,
  ConversationListRecord,
  ConversationMemberRecord,
  ConversationRecord,
  MessageRecord,
  MessageWithSenderRecord,
} from './messaging.types';

interface DbError {
  code?: string;
  constraint?: string;
}

function dbError(error: unknown): DbError {
  return typeof error === 'object' && error !== null ? (error as DbError) : {};
}

/** Thrown when the idempotency index blocks a duplicate clientEventId. */
export class DuplicateClientEventError extends Error {
  constructor() {
    super('Message with this clientEventId already exists');
  }
}

const CONVERSATION_COLUMNS = `
  id, type, title, avatar_url, created_by, direct_key, created_at, updated_at
`;

const MEMBER_COLUMNS = `
  conversation_id, user_id, role, joined_at, left_at, last_read_at
`;

const MESSAGE_COLUMNS = `
  id, conversation_id, sender_id, type, body, media_url, reply_to_id,
  client_event_id, created_at, edited_at, deleted_at, delivered_at, read_at,
  metadata
`;

const MESSAGE_WITH_SENDER_SELECT = `
  SELECT
    m.id,
    m.conversation_id,
    m.sender_id,
    m.type,
    m.body,
    m.media_url,
    m.reply_to_id,
    m.client_event_id,
    m.created_at,
    m.edited_at,
    m.deleted_at,
    m.delivered_at,
    m.read_at,
    m.metadata,
    u.username AS sender_username,
    p.display_name AS sender_display_name,
    p.avatar_url AS sender_avatar_url
  FROM messages m
  JOIN users u ON u.id = m.sender_id
  JOIN profiles p ON p.user_id = m.sender_id
`;

const CONVERSATION_SUMMARY_SELECT = `
  SELECT
    c.id,
    c.type,
    c.title,
    c.avatar_url,
    c.created_by,
    c.direct_key,
    c.created_at,
    c.updated_at,
    u.id AS other_user_id,
    u.username AS other_username,
    p.display_name AS other_display_name,
    p.avatar_url AS other_avatar_url,
    lm.id AS last_message_id,
    lm.body AS last_message_body,
    lm.sender_id AS last_message_sender_id,
    lm.created_at AS last_message_created_at,
    lm.deleted_at AS last_message_deleted_at,
    COALESCE(unread.cnt, 0)::int AS unread_count
  FROM conversation_members me
  JOIN conversations c ON c.id = me.conversation_id
  JOIN conversation_members other_member
    ON other_member.conversation_id = c.id
   AND other_member.user_id <> $1
   AND other_member.left_at IS NULL
  JOIN users u ON u.id = other_member.user_id
  JOIN profiles p ON p.user_id = other_member.user_id
  LEFT JOIN LATERAL (
    SELECT m.id, m.body, m.sender_id, m.created_at, m.deleted_at
    FROM messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) lm ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS cnt
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.sender_id <> $1
      AND m.read_at IS NULL
      AND m.deleted_at IS NULL
  ) unread ON true
  WHERE me.user_id = $1
    AND me.left_at IS NULL
    AND c.type = 'direct'
    AND u.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = $1)
    )
`;

/**
 * SQL for private messaging. Every query is parameterized. Reads of the
 * `blocks` and `connections` tables follow the same pattern as the existing
 * discovery, profiles, and Lemon Exchange repositories.
 */
@Injectable()
export class MessagingRepository {
  constructor(private readonly database: DatabaseService) {}

  async findActiveUser(
    client: DbClient,
    userId: string,
  ): Promise<ActiveUserRecord | null> {
    const result = await runQuery<ActiveUserRecord>(
      client,
      `SELECT u.id, u.username, p.display_name, p.avatar_url
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'active'
       LIMIT 1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  /** Full blocking: a block in either direction blocks messaging. */
  async isBlocked(client: DbClient, a: string, b: string): Promise<boolean> {
    const result = await runQuery<{ found: number }>(
      client,
      `SELECT 1 AS found
       FROM blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)
       LIMIT 1`,
      [a, b],
    );
    return result.rows.length > 0;
  }

  async findDirectByKey(
    client: DbClient,
    directKey: string,
  ): Promise<ConversationRecord | null> {
    const result = await runQuery<ConversationRecord>(
      client,
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE direct_key = $1
       LIMIT 1`,
      [directKey],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Insert a direct conversation. Returns null when the direct_key unique
   * constraint reports a concurrent create; the caller selects the existing row.
   */
  async insertDirectConversation(
    client: DbClient,
    input: { createdBy: string; directKey: string },
  ): Promise<ConversationRecord | null> {
    const result = await runQuery<ConversationRecord>(
      client,
      `INSERT INTO conversations (type, created_by, direct_key)
       VALUES ('direct', $1, $2)
       ON CONFLICT ON CONSTRAINT conversations_direct_key_unique DO NOTHING
       RETURNING ${CONVERSATION_COLUMNS}`,
      [input.createdBy, input.directKey],
    );
    return result.rows[0] ?? null;
  }

  async insertMember(
    client: DbClient,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    await runQuery(
      client,
      `INSERT INTO conversation_members (conversation_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (conversation_id, user_id) DO NOTHING`,
      [conversationId, userId],
    );
  }

  async findActiveMember(
    client: DbClient,
    conversationId: string,
    userId: string,
  ): Promise<ConversationMemberRecord | null> {
    const result = await runQuery<ConversationMemberRecord>(
      client,
      `SELECT ${MEMBER_COLUMNS}
       FROM conversation_members
       WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`,
      [conversationId, userId],
    );
    return result.rows[0] ?? null;
  }

  async findOtherActiveMember(
    client: DbClient,
    conversationId: string,
    userId: string,
  ): Promise<{ user_id: string } | null> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `SELECT user_id
       FROM conversation_members
       WHERE conversation_id = $1
         AND user_id <> $2
         AND left_at IS NULL
       LIMIT 1`,
      [conversationId, userId],
    );
    return result.rows[0] ?? null;
  }

  async findConversationById(
    client: DbClient,
    conversationId: string,
  ): Promise<ConversationRecord | null> {
    const result = await runQuery<ConversationRecord>(
      client,
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE id = $1`,
      [conversationId],
    );
    return result.rows[0] ?? null;
  }

  /** Read the conversation row and hold its lock until the transaction ends. */
  async lockConversation(
    client: DbClient,
    conversationId: string,
  ): Promise<ConversationRecord | null> {
    const result = await runQuery<ConversationRecord>(
      client,
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE id = $1
       FOR UPDATE`,
      [conversationId],
    );
    return result.rows[0] ?? null;
  }

  async touchConversation(
    client: DbClient,
    conversationId: string,
  ): Promise<void> {
    await runQuery(
      client,
      `UPDATE conversations SET updated_at = now() WHERE id = $1`,
      [conversationId],
    );
  }

  async markMemberReadAt(
    client: DbClient,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    await runQuery(
      client,
      `UPDATE conversation_members
       SET last_read_at = now()
       WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
  }

  /** One page of conversations, newest activity first. */
  async listConversations(
    userId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<ConversationListRecord[]> {
    const params: unknown[] = [userId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (c.updated_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<ConversationListRecord>(
      this.database.getPool(),
      `${CONVERSATION_SUMMARY_SELECT}
       ${cursorClause}
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  async findConversationDetail(
    client: DbClient,
    viewerId: string,
    conversationId: string,
  ): Promise<ConversationListRecord | null> {
    const result = await runQuery<ConversationListRecord>(
      client,
      `${CONVERSATION_SUMMARY_SELECT}
       AND c.id = $2
       LIMIT 1`,
      [viewerId, conversationId],
    );
    return result.rows[0] ?? null;
  }

  async insertMessage(
    client: DbClient,
    input: {
      conversationId: string;
      senderId: string;
      body: string;
      clientEventId: string | null;
      deliveredAt: Date | null;
    },
  ): Promise<MessageRecord> {
    try {
      const result = await runQuery<MessageRecord>(
        client,
        `INSERT INTO messages
           (conversation_id, sender_id, type, body, client_event_id, delivered_at)
         VALUES ($1, $2, 'text', $3, $4, $5)
         RETURNING ${MESSAGE_COLUMNS}`,
        [
          input.conversationId,
          input.senderId,
          input.body,
          input.clientEventId,
          input.deliveredAt,
        ],
      );
      return result.rows[0];
    } catch (error) {
      const info = dbError(error);
      if (
        info.code === '23505' &&
        info.constraint === 'messages_client_event_unique'
      ) {
        throw new DuplicateClientEventError();
      }
      throw error;
    }
  }

  async insertSystemMessage(
    client: DbClient,
    input: {
      conversationId: string;
      senderId: string;
      body: string | null;
      metadata: Record<string, unknown> | null;
      clientEventId: string | null;
      deliveredAt: Date | null;
    },
  ): Promise<MessageRecord> {
    try {
      const result = await runQuery<MessageRecord>(
        client,
        `INSERT INTO messages
           (conversation_id, sender_id, type, body, metadata, client_event_id, delivered_at)
         VALUES ($1, $2, 'system', $3, $4::jsonb, $5, $6)
         RETURNING ${MESSAGE_COLUMNS}`,
        [
          input.conversationId,
          input.senderId,
          input.body,
          input.metadata ? JSON.stringify(input.metadata) : null,
          input.clientEventId,
          input.deliveredAt,
        ],
      );
      return result.rows[0];
    } catch (error) {
      const info = dbError(error);
      if (
        info.code === '23505' &&
        info.constraint === 'messages_client_event_unique'
      ) {
        throw new DuplicateClientEventError();
      }
      throw error;
    }
  }

  async findMessageByClientEvent(
    client: DbClient,
    conversationId: string,
    senderId: string,
    clientEventId: string,
  ): Promise<MessageRecord | null> {
    const result = await runQuery<MessageRecord>(
      client,
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE conversation_id = $1
         AND sender_id = $2
         AND client_event_id = $3`,
      [conversationId, senderId, clientEventId],
    );
    return result.rows[0] ?? null;
  }

  async findMessageById(
    client: DbClient,
    messageId: string,
  ): Promise<MessageRecord | null> {
    const result = await runQuery<MessageRecord>(
      client,
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE id = $1`,
      [messageId],
    );
    return result.rows[0] ?? null;
  }

  async lockMessage(
    client: DbClient,
    messageId: string,
  ): Promise<MessageRecord | null> {
    const result = await runQuery<MessageRecord>(
      client,
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE id = $1
       FOR UPDATE`,
      [messageId],
    );
    return result.rows[0] ?? null;
  }

  async findMessageWithSender(
    client: DbClient,
    messageId: string,
  ): Promise<MessageWithSenderRecord | null> {
    const result = await runQuery<MessageWithSenderRecord>(
      client,
      `${MESSAGE_WITH_SENDER_SELECT}
       WHERE m.id = $1`,
      [messageId],
    );
    return result.rows[0] ?? null;
  }

  /** Tombstone: keep the row, clear the text and media. */
  async markMessageDeleted(
    client: DbClient,
    messageId: string,
  ): Promise<MessageRecord | null> {
    const result = await runQuery<MessageRecord>(
      client,
      `UPDATE messages
       SET deleted_at = now(), body = NULL, media_url = NULL
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING ${MESSAGE_COLUMNS}`,
      [messageId],
    );
    return result.rows[0] ?? null;
  }

  /** Mark undelivered incoming messages delivered. Returns changed ids. */
  async markIncomingDelivered(
    client: DbClient,
    conversationId: string,
    recipientId: string,
  ): Promise<string[]> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE messages
       SET delivered_at = now()
       WHERE conversation_id = $1
         AND sender_id <> $2
         AND delivered_at IS NULL
         AND deleted_at IS NULL
       RETURNING id`,
      [conversationId, recipientId],
    );
    return result.rows.map((row) => row.id);
  }

  /**
   * Mark all undelivered direct messages addressed to this user delivered.
   * Called when a socket connects so offline-queued messages get receipts.
   */
  async markIncomingDeliveredForUser(
    client: DbClient,
    recipientId: string,
  ): Promise<
    Array<{ id: string; conversation_id: string; sender_id: string }>
  > {
    const result = await runQuery<{
      id: string;
      conversation_id: string;
      sender_id: string;
    }>(
      client,
      `UPDATE messages m
       SET delivered_at = now()
       FROM conversation_members me
       JOIN conversations c ON c.id = me.conversation_id
       WHERE me.conversation_id = m.conversation_id
         AND me.user_id = $1
         AND me.left_at IS NULL
         AND c.type = 'direct'
         AND m.sender_id <> $1
         AND m.delivered_at IS NULL
         AND m.deleted_at IS NULL
       RETURNING m.id, m.conversation_id, m.sender_id`,
      [recipientId],
    );
    return result.rows;
  }

  /**
   * Mark incoming messages read (up to the cutoff when provided). Returns the
   * changed ids and the receipt timestamp.
   */
  async markIncomingRead(
    client: DbClient,
    conversationId: string,
    readerId: string,
    cutoffMessageId: string | null,
  ): Promise<{ ids: string[]; readAt: Date }> {
    const result = await runQuery<{ id: string; read_at: Date | string }>(
      client,
      `UPDATE messages
       SET read_at = now(), delivered_at = COALESCE(delivered_at, now())
       WHERE conversation_id = $1
         AND sender_id <> $2
         AND read_at IS NULL
         AND deleted_at IS NULL
         AND (
           $3::uuid IS NULL
           OR (created_at, id) <= (
             SELECT anchor.created_at, anchor.id
             FROM messages anchor
             WHERE anchor.id = $3::uuid
           )
         )
       RETURNING id, read_at`,
      [conversationId, readerId, cutoffMessageId],
    );
    const readAt = result.rows[0]?.read_at
      ? new Date(result.rows[0].read_at)
      : new Date();
    return { ids: result.rows.map((row) => row.id), readAt };
  }

  /** One page of message history, newest first. */
  async listMessages(
    client: DbClient,
    conversationId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<MessageWithSenderRecord[]> {
    const params: unknown[] = [conversationId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (m.created_at, m.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<MessageWithSenderRecord>(
      client,
      `${MESSAGE_WITH_SENDER_SELECT}
       WHERE m.conversation_id = $1
       ${cursorClause}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /** Active member user ids of a conversation (direct or group). */
  async findActiveMemberIds(
    client: DbClient,
    conversationId: string,
  ): Promise<string[]> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `SELECT user_id
       FROM conversation_members
       WHERE conversation_id = $1 AND left_at IS NULL`,
      [conversationId],
    );
    return result.rows.map((row) => row.user_id);
  }

  /**
   * Subset of candidate user ids with a block in either direction with the
   * given user. Used to hide blocked users' group messages.
   */
  async findBlockedUserIds(
    client: DbClient,
    userId: string,
    candidateIds: string[],
  ): Promise<string[]> {
    if (candidateIds.length === 0) {
      return [];
    }
    const result = await runQuery<{ user_id: string }>(
      client,
      `SELECT blocked_id AS user_id
       FROM blocks
       WHERE blocker_id = $1 AND blocked_id = ANY($2::uuid[])
       UNION
       SELECT blocker_id AS user_id
       FROM blocks
       WHERE blocked_id = $1 AND blocker_id = ANY($2::uuid[])`,
      [userId, candidateIds],
    );
    return result.rows.map((row) => row.user_id);
  }

  /**
   * Group message history, newest first. Messages from users blocked in
   * either direction with the viewer are hidden (documented current design;
   * see docs/architecture/group-messaging.md).
   */
  async listGroupMessages(
    client: DbClient,
    conversationId: string,
    viewerId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<MessageWithSenderRecord[]> {
    const params: unknown[] = [conversationId, viewerId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (m.created_at, m.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<MessageWithSenderRecord>(
      client,
      `${MESSAGE_WITH_SENDER_SELECT}
       WHERE m.conversation_id = $1
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = m.sender_id)
              OR (b.blocker_id = m.sender_id AND b.blocked_id = $2)
         )
         ${cursorClause}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /** Conversation ids the user can receive live events for. */
  async findActiveConversationIds(userId: string): Promise<string[]> {
    const result = await runQuery<{ id: string }>(
      this.database.getPool(),
      `SELECT DISTINCT c.id
       FROM conversation_members me
       JOIN conversations c ON c.id = me.conversation_id
       WHERE me.user_id = $1
         AND me.left_at IS NULL
         AND (
           c.type = 'group'
           OR (
             c.type = 'direct'
             AND NOT EXISTS (
               SELECT 1
               FROM conversation_members other_member
               JOIN blocks b
                 ON (b.blocker_id = $1 AND b.blocked_id = other_member.user_id)
                 OR (b.blocker_id = other_member.user_id AND b.blocked_id = $1)
               WHERE other_member.conversation_id = c.id
                 AND other_member.user_id <> $1
                 AND other_member.left_at IS NULL
             )
           )
         )`,
      [userId],
    );
    return result.rows.map((row) => row.id);
  }
}
