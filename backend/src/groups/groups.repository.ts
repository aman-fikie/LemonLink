import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type {
  ConversationRecord,
  GroupMemberRecord,
  GroupRole,
  GroupSummaryRecord,
} from '../messaging/messaging.types';

const CONVERSATION_COLUMNS = `
  id, type, title, avatar_url, created_by, direct_key, created_at, updated_at
`;

const GROUP_MEMBER_SELECT = `
  SELECT
    cm.conversation_id,
    cm.user_id,
    cm.role,
    cm.joined_at,
    cm.left_at,
    cm.last_read_at,
    u.username,
    p.display_name,
    p.avatar_url
  FROM conversation_members cm
  JOIN users u ON u.id = cm.user_id
  JOIN profiles p ON p.user_id = cm.user_id
  WHERE cm.conversation_id = $1
    AND cm.left_at IS NULL
  ORDER BY cm.joined_at ASC, cm.user_id ASC
`;

/**
 * Group summary for one viewer. Blocked users' messages are hidden from the
 * last-message preview and the unread count (documented current design).
 * Unread counts use the member's last_read_at marker.
 */
const GROUP_SUMMARY_SELECT = `
  SELECT
    c.id,
    c.type,
    c.title,
    c.avatar_url,
    c.created_by,
    c.direct_key,
    c.created_at,
    c.updated_at,
    me.role AS my_role,
    COALESCE(mc.cnt, 0)::int AS member_count,
    lm.id AS last_message_id,
    lm.body AS last_message_body,
    lm.sender_id AS last_message_sender_id,
    lm.created_at AS last_message_created_at,
    lm.deleted_at AS last_message_deleted_at,
    COALESCE(unread.cnt, 0)::int AS unread_count
  FROM conversation_members me
  JOIN conversations c ON c.id = me.conversation_id
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS cnt
    FROM conversation_members cm
    WHERE cm.conversation_id = c.id
      AND cm.left_at IS NULL
  ) mc ON true
  LEFT JOIN LATERAL (
    SELECT m.id, m.body, m.sender_id, m.created_at, m.deleted_at
    FROM messages m
    WHERE m.conversation_id = c.id
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = $1 AND b.blocked_id = m.sender_id)
           OR (b.blocker_id = m.sender_id AND b.blocked_id = $1)
      )
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) lm ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS cnt
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.sender_id <> $1
      AND m.deleted_at IS NULL
      AND m.created_at > COALESCE(me.last_read_at, 'epoch'::timestamptz)
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = $1 AND b.blocked_id = m.sender_id)
           OR (b.blocker_id = m.sender_id AND b.blocked_id = $1)
      )
  ) unread ON true
  WHERE me.user_id = $1
    AND me.left_at IS NULL
    AND c.type = 'group'
`;

/** SQL for group conversations. Shares the messaging tables (decision D-24). */
@Injectable()
export class GroupsRepository {
  constructor(private readonly database: DatabaseService) {}

  async insertGroupConversation(
    client: DbClient,
    input: { createdBy: string; title: string; avatarUrl: string | null },
  ): Promise<ConversationRecord> {
    const result = await runQuery<ConversationRecord>(
      client,
      `INSERT INTO conversations (type, title, avatar_url, created_by, direct_key)
       VALUES ('group', $1, $2, $3, NULL)
       RETURNING ${CONVERSATION_COLUMNS}`,
      [input.title, input.avatarUrl, input.createdBy],
    );
    return result.rows[0];
  }

  /**
   * Insert a member or reactivate a member who left earlier. Returns false
   * when the user is already an active member.
   */
  async insertMemberWithRole(
    client: DbClient,
    conversationId: string,
    userId: string,
    role: GroupRole,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `INSERT INTO conversation_members (conversation_id, user_id, role, last_read_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (conversation_id, user_id) DO UPDATE
       SET role = EXCLUDED.role,
           joined_at = now(),
           left_at = NULL,
           last_read_at = now()
       WHERE conversation_members.left_at IS NOT NULL
       RETURNING user_id`,
      [conversationId, userId, role],
    );
    return result.rows.length > 0;
  }

  async setMemberLeft(
    client: DbClient,
    conversationId: string,
    userId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `UPDATE conversation_members
       SET left_at = now()
       WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL
       RETURNING user_id`,
      [conversationId, userId],
    );
    return result.rows.length > 0;
  }

  async setMemberRole(
    client: DbClient,
    conversationId: string,
    userId: string,
    role: GroupRole,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `UPDATE conversation_members
       SET role = $3
       WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL
       RETURNING user_id`,
      [conversationId, userId, role],
    );
    return result.rows.length > 0;
  }

  async updateConversationFields(
    client: DbClient,
    conversationId: string,
    fields: { title?: string; avatarUrl?: string | null },
  ): Promise<ConversationRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.title !== undefined) {
      params.push(fields.title);
      sets.push(`title = $${params.length}`);
    }
    if (fields.avatarUrl !== undefined) {
      params.push(fields.avatarUrl);
      sets.push(`avatar_url = $${params.length}`);
    }
    if (sets.length === 0) {
      return null;
    }
    params.push(conversationId);
    const result = await runQuery<ConversationRecord>(
      client,
      `UPDATE conversations
       SET ${sets.join(', ')}
       WHERE id = $${params.length} AND type = 'group'
       RETURNING ${CONVERSATION_COLUMNS}`,
      params,
    );
    return result.rows[0] ?? null;
  }

  async listActiveMembers(
    client: DbClient,
    conversationId: string,
  ): Promise<GroupMemberRecord[]> {
    const result = await runQuery<GroupMemberRecord>(
      client,
      GROUP_MEMBER_SELECT,
      [conversationId],
    );
    return result.rows;
  }

  async findGroupSummary(
    client: DbClient,
    viewerId: string,
    groupId: string,
  ): Promise<GroupSummaryRecord | null> {
    const result = await runQuery<GroupSummaryRecord>(
      client,
      `${GROUP_SUMMARY_SELECT}
       AND c.id = $2
       LIMIT 1`,
      [viewerId, groupId],
    );
    return result.rows[0] ?? null;
  }

  async listGroupsForUser(
    userId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<GroupSummaryRecord[]> {
    const params: unknown[] = [userId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (c.updated_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<GroupSummaryRecord>(
      this.database.getPool(),
      `${GROUP_SUMMARY_SELECT}
       ${cursorClause}
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }
}
