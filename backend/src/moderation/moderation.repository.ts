import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type {
  BlockedUserRecord,
  ModerationActionRecord,
  ReportReason,
  ReportRecord,
  ReportStatus,
  ReportTargetRecord,
  ReportTargetType,
  ReportWithUsersRecord,
} from './moderation.types';

const REPORT_SELECT = `
  SELECT
    r.id,
    r.reporter_id,
    r.target_type,
    r.target_id,
    r.reason,
    r.details,
    r.status,
    r.reviewed_by,
    r.created_at,
    r.reviewed_at,
    ru.username AS reporter_username,
    rp.display_name AS reporter_display_name,
    rp.avatar_url AS reporter_avatar_url,
    mu.username AS reviewer_username,
    mp.display_name AS reviewer_display_name
  FROM reports r
  JOIN users ru ON ru.id = r.reporter_id
  JOIN profiles rp ON rp.user_id = r.reporter_id
  LEFT JOIN users mu ON mu.id = r.reviewed_by
  LEFT JOIN profiles mp ON mp.user_id = r.reviewed_by
`;

const REPORT_COLUMNS = `
  id, reporter_id, target_type, target_id, reason, details, status,
  reviewed_by, created_at, reviewed_at
`;

function blockedPairClause(viewerParam: string, targetParam: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.blocker_id = ${viewerParam} AND b.blocked_id = ${targetParam})
       OR (b.blocker_id = ${targetParam} AND b.blocked_id = ${viewerParam})
  )`;
}

/**
 * SQL for blocking, reports, and moderation audit history. Report targets are
 * polymorphic (no foreign key), so target existence and visibility are checked
 * here in the service-owned repository before insert.
 */
@Injectable()
export class ModerationRepository {
  constructor(private readonly database: DatabaseService) {}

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

  async findActiveUser(
    client: DbClient,
    userId: string,
  ): Promise<{ id: string } | null> {
    const result = await runQuery<{ id: string }>(
      client,
      `SELECT id FROM users WHERE id = $1 AND status = 'active' LIMIT 1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  async insertBlock(
    client: DbClient,
    blockerId: string,
    blockedId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ blocker_id: string }>(
      client,
      `INSERT INTO blocks (blocker_id, blocked_id)
       VALUES ($1, $2)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING
       RETURNING blocker_id`,
      [blockerId, blockedId],
    );
    return result.rows.length > 0;
  }

  async deleteBlock(
    client: DbClient,
    blockerId: string,
    blockedId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ blocker_id: string }>(
      client,
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2
       RETURNING blocker_id`,
      [blockerId, blockedId],
    );
    return result.rows.length > 0;
  }

  async listBlocks(
    blockerId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<BlockedUserRecord[]> {
    const params: unknown[] = [blockerId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (b.created_at, b.blocked_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;
    const result = await runQuery<BlockedUserRecord>(
      this.database.getPool(),
      `SELECT
         u.id AS user_id,
         u.username,
         p.display_name,
         p.avatar_url,
         b.created_at AS blocked_at
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       JOIN profiles p ON p.user_id = u.id
       WHERE b.blocker_id = $1
         ${cursorClause}
       ORDER BY b.created_at DESC, b.blocked_id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /**
   * Return the target id and author id only when the target exists and is
   * visible or reachable by the reporter. Blocked pairs and hidden content
   * return null so the API can answer 404.
   */
  async findReportTarget(
    client: DbClient,
    reporterId: string,
    targetType: ReportTargetType,
    targetId: string,
  ): Promise<ReportTargetRecord | null> {
    if (targetType === 'user') {
      const result = await runQuery<ReportTargetRecord>(
        client,
        `SELECT u.id, u.id AS author_id
         FROM users u
         WHERE u.id = $2
           AND u.status = 'active'
           AND ${blockedPairClause('$1::uuid', 'u.id')}
         LIMIT 1`,
        [reporterId, targetId],
      );
      return result.rows[0] ?? null;
    }
    if (targetType === 'post') {
      const result = await runQuery<ReportTargetRecord>(
        client,
        `SELECT p.id, p.author_id
         FROM posts p
         JOIN users u ON u.id = p.author_id
         WHERE p.id = $2
           AND p.deleted_at IS NULL
           AND u.status = 'active'
           AND ${blockedPairClause('$1::uuid', 'p.author_id')}
           AND (
             p.author_id = $1
             OR p.visibility = 'public'
             OR (
               p.visibility = 'connections'
               AND EXISTS (
                 SELECT 1 FROM connections c
                 WHERE c.user_low_id = LEAST(p.author_id, $1::uuid)
                   AND c.user_high_id = GREATEST(p.author_id, $1::uuid)
               )
             )
           )
         LIMIT 1`,
        [reporterId, targetId],
      );
      return result.rows[0] ?? null;
    }
    if (targetType === 'story') {
      const result = await runQuery<ReportTargetRecord>(
        client,
        `SELECT s.id, s.author_id
         FROM stories s
         JOIN users u ON u.id = s.author_id
         WHERE s.id = $2
           AND s.deleted_at IS NULL
           AND s.expires_at > now()
           AND u.status = 'active'
           AND ${blockedPairClause('$1::uuid', 's.author_id')}
           AND (
             s.author_id = $1
             OR s.visibility = 'public'
             OR (
               s.visibility = 'connections'
               AND EXISTS (
                 SELECT 1 FROM connections c
                 WHERE c.user_low_id = LEAST(s.author_id, $1::uuid)
                   AND c.user_high_id = GREATEST(s.author_id, $1::uuid)
               )
             )
           )
         LIMIT 1`,
        [reporterId, targetId],
      );
      return result.rows[0] ?? null;
    }
    if (targetType === 'message') {
      const result = await runQuery<ReportTargetRecord>(
        client,
        `SELECT m.id, m.sender_id AS author_id
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         JOIN users u ON u.id = m.sender_id
         JOIN conversation_members cm
           ON cm.conversation_id = m.conversation_id
          AND cm.user_id = $1
          AND cm.left_at IS NULL
         WHERE m.id = $2
           AND m.deleted_at IS NULL
           AND u.status = 'active'
           AND ${blockedPairClause('$1::uuid', 'm.sender_id')}
         LIMIT 1`,
        [reporterId, targetId],
      );
      return result.rows[0] ?? null;
    }
    if (targetType === 'community') {
      const result = await runQuery<ReportTargetRecord>(
        client,
        `SELECT c.id, c.owner_id AS author_id
         FROM communities c
         WHERE c.id = $2
         LIMIT 1`,
        [reporterId, targetId],
      );
      return result.rows[0] ?? null;
    }
    return null;
  }

  /** Resolve the author/owner of a target for moderation actions. */
  async findTargetAuthor(
    client: DbClient,
    targetType: ReportTargetType,
    targetId: string,
  ): Promise<string | null> {
    if (targetType === 'user') {
      const result = await runQuery<{ id: string }>(
        client,
        `SELECT id FROM users WHERE id = $1 LIMIT 1`,
        [targetId],
      );
      return result.rows[0]?.id ?? null;
    }
    if (targetType === 'post') {
      const result = await runQuery<{ author_id: string }>(
        client,
        `SELECT author_id FROM posts WHERE id = $1 LIMIT 1`,
        [targetId],
      );
      return result.rows[0]?.author_id ?? null;
    }
    if (targetType === 'story') {
      const result = await runQuery<{ author_id: string }>(
        client,
        `SELECT author_id FROM stories WHERE id = $1 LIMIT 1`,
        [targetId],
      );
      return result.rows[0]?.author_id ?? null;
    }
    if (targetType === 'message') {
      const result = await runQuery<{ sender_id: string }>(
        client,
        `SELECT sender_id FROM messages WHERE id = $1 LIMIT 1`,
        [targetId],
      );
      return result.rows[0]?.sender_id ?? null;
    }
    if (targetType === 'community') {
      const result = await runQuery<{ owner_id: string }>(
        client,
        `SELECT owner_id FROM communities WHERE id = $1 LIMIT 1`,
        [targetId],
      );
      return result.rows[0]?.owner_id ?? null;
    }
    return null;
  }

  async insertReport(
    client: DbClient,
    input: {
      reporterId: string;
      targetType: ReportTargetType;
      targetId: string;
      reason: ReportReason;
      details: string | null;
    },
  ): Promise<ReportRecord> {
    const result = await runQuery<ReportRecord>(
      client,
      `INSERT INTO reports
         (reporter_id, target_type, target_id, reason, details, status)
       VALUES ($1, $2, $3, $4, $5, 'open')
       RETURNING ${REPORT_COLUMNS}`,
      [
        input.reporterId,
        input.targetType,
        input.targetId,
        input.reason,
        input.details,
      ],
    );
    return result.rows[0];
  }

  async findReportWithUsers(
    client: DbClient,
    reportId: string,
  ): Promise<ReportWithUsersRecord | null> {
    const result = await runQuery<ReportWithUsersRecord>(
      client,
      `${REPORT_SELECT}
       WHERE r.id = $1
       LIMIT 1`,
      [reportId],
    );
    return result.rows[0] ?? null;
  }

  async lockReport(
    client: DbClient,
    reportId: string,
  ): Promise<ReportRecord | null> {
    const result = await runQuery<ReportRecord>(
      client,
      `SELECT ${REPORT_COLUMNS}
       FROM reports
       WHERE id = $1
       FOR UPDATE`,
      [reportId],
    );
    return result.rows[0] ?? null;
  }

  async updateReportStatus(
    client: DbClient,
    reportId: string,
    status: ReportStatus,
    reviewedBy: string,
  ): Promise<ReportRecord | null> {
    const result = await runQuery<ReportRecord>(
      client,
      `UPDATE reports
       SET status = $2, reviewed_by = $3, reviewed_at = now()
       WHERE id = $1
       RETURNING ${REPORT_COLUMNS}`,
      [reportId, status, reviewedBy],
    );
    return result.rows[0] ?? null;
  }

  async listReports(
    filters: {
      reporterId?: string;
      status?: ReportStatus;
      targetType?: ReportTargetType;
    },
    limit: number,
    cursor: PageCursor | null,
  ): Promise<ReportWithUsersRecord[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (filters.reporterId) {
      params.push(filters.reporterId);
      where.push(`r.reporter_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      where.push(`r.status = $${params.length}`);
    }
    if (filters.targetType) {
      params.push(filters.targetType);
      where.push(`r.target_type = $${params.length}`);
    }
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      where.push(
        `(r.created_at, r.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }
    params.push(limit + 1);
    const limitIndex = params.length;
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const result = await runQuery<ReportWithUsersRecord>(
      this.database.getPool(),
      `${REPORT_SELECT}
       ${clause}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  async insertModerationAction(
    client: DbClient,
    input: {
      reportId: string | null;
      moderatorId: string;
      action: string;
      targetType: ReportTargetType | null;
      targetId: string | null;
      fromStatus: ReportStatus | null;
      toStatus: ReportStatus | null;
      details: Record<string, unknown>;
    },
  ): Promise<ModerationActionRecord> {
    const result = await runQuery<ModerationActionRecord>(
      client,
      `INSERT INTO moderation_actions
         (report_id, moderator_id, action, target_type, target_id,
          from_status, to_status, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING id, report_id, moderator_id, NULL AS moderator_username,
                 NULL AS moderator_display_name, action, target_type,
                 target_id, from_status, to_status, details, created_at`,
      [
        input.reportId,
        input.moderatorId,
        input.action,
        input.targetType,
        input.targetId,
        input.fromStatus,
        input.toStatus,
        JSON.stringify(input.details),
      ],
    );
    return result.rows[0];
  }

  async listActionsForReport(
    client: DbClient,
    reportId: string,
  ): Promise<ModerationActionRecord[]> {
    const result = await runQuery<ModerationActionRecord>(
      client,
      `SELECT
         a.id,
         a.report_id,
         a.moderator_id,
         mu.username AS moderator_username,
         mp.display_name AS moderator_display_name,
         a.action,
         a.target_type,
         a.target_id,
         a.from_status,
         a.to_status,
         a.details,
         a.created_at
       FROM moderation_actions a
       LEFT JOIN users mu ON mu.id = a.moderator_id
       LEFT JOIN profiles mp ON mp.user_id = a.moderator_id
       WHERE a.report_id = $1
       ORDER BY a.created_at ASC, a.id ASC`,
      [reportId],
    );
    return result.rows;
  }
}
