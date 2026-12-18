import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type {
  CommunityMemberRecord,
  CommunityRecord,
  CommunityRole,
  CommunitySummaryRecord,
  MembershipRequestRecord,
  MembershipRequestStatus,
  MembershipRequestWithUserRecord,
} from './communities.types';

const COMMUNITY_COLUMNS = `
  id, owner_id, name, description, category, avatar_url, created_at, updated_at
`;

const REQUEST_COLUMNS = `
  id, community_id, user_id, status, reviewed_by, created_at, reviewed_at
`;

/**
 * Community row plus the viewer state. Blocking rules are applied when member
 * lists and request lists are read, not here.
 */
const COMMUNITY_SUMMARY_SELECT = `
  SELECT
    c.id,
    c.owner_id,
    c.name,
    c.description,
    c.category,
    c.avatar_url,
    c.created_at,
    c.updated_at,
    COALESCE(mc.cnt, 0)::int AS member_count,
    me.role AS my_role,
    lr.status AS my_request_status,
    COALESCE(pr.cnt, 0)::int AS pending_request_count
  FROM communities c
  LEFT JOIN community_members me
    ON me.community_id = c.id AND me.user_id = $1
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS cnt
    FROM community_members cm
    WHERE cm.community_id = c.id
  ) mc ON true
  LEFT JOIN LATERAL (
    SELECT r.status
    FROM community_membership_requests r
    WHERE r.community_id = c.id AND r.user_id = $1
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 1
  ) lr ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS cnt
    FROM community_membership_requests r
    WHERE r.community_id = c.id AND r.status = 'pending'
  ) pr ON true
`;

const COMMUNITY_MEMBER_SELECT = `
  SELECT
    cm.community_id,
    cm.user_id,
    cm.role,
    cm.joined_at,
    u.username,
    p.display_name,
    p.avatar_url
  FROM community_members cm
  JOIN users u ON u.id = cm.user_id
  JOIN profiles p ON p.user_id = cm.user_id
  WHERE cm.community_id = $1
    AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = $2 AND b.blocked_id = cm.user_id)
         OR (b.blocker_id = cm.user_id AND b.blocked_id = $2)
    )
  ORDER BY
    CASE cm.role
      WHEN 'owner' THEN 0
      WHEN 'admin' THEN 1
      ELSE 2
    END ASC,
    cm.joined_at ASC,
    cm.user_id ASC
`;

const REQUEST_WITH_USER_SELECT = `
  SELECT
    r.id,
    r.community_id,
    r.user_id,
    r.status,
    r.reviewed_by,
    r.created_at,
    r.reviewed_at,
    u.username,
    p.display_name,
    p.avatar_url
  FROM community_membership_requests r
  JOIN users u ON u.id = r.user_id
  JOIN profiles p ON p.user_id = r.user_id
`;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

@Injectable()
export class CommunitiesRepository {
  constructor(private readonly database: DatabaseService) {}

  async findActiveUser(
    client: DbClient,
    userId: string,
  ): Promise<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
  } | null> {
    const result = await runQuery<{
      id: string;
      username: string;
      display_name: string;
      avatar_url: string | null;
    }>(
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

  async insertCommunity(
    client: DbClient,
    input: {
      ownerId: string;
      name: string;
      description: string;
      category: string;
      avatarUrl: string | null;
    },
  ): Promise<CommunityRecord> {
    const result = await runQuery<CommunityRecord>(
      client,
      `INSERT INTO communities (owner_id, name, description, category, avatar_url)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COMMUNITY_COLUMNS}`,
      [
        input.ownerId,
        input.name,
        input.description,
        input.category,
        input.avatarUrl,
      ],
    );
    return result.rows[0];
  }

  async lockCommunity(
    client: DbClient,
    communityId: string,
  ): Promise<CommunityRecord | null> {
    const result = await runQuery<CommunityRecord>(
      client,
      `SELECT ${COMMUNITY_COLUMNS}
       FROM communities
       WHERE id = $1
       FOR UPDATE`,
      [communityId],
    );
    return result.rows[0] ?? null;
  }

  async updateCommunity(
    client: DbClient,
    communityId: string,
    fields: {
      name?: string;
      description?: string;
      category?: string;
      avatarUrl?: string | null;
    },
  ): Promise<CommunityRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (fields.name !== undefined) {
      params.push(fields.name);
      sets.push(`name = $${params.length}`);
    }
    if (fields.description !== undefined) {
      params.push(fields.description);
      sets.push(`description = $${params.length}`);
    }
    if (fields.category !== undefined) {
      params.push(fields.category);
      sets.push(`category = $${params.length}`);
    }
    if (fields.avatarUrl !== undefined) {
      params.push(fields.avatarUrl);
      sets.push(`avatar_url = $${params.length}`);
    }
    if (sets.length === 0) {
      return null;
    }
    params.push(communityId);
    const result = await runQuery<CommunityRecord>(
      client,
      `UPDATE communities
       SET ${sets.join(', ')}, updated_at = now()
       WHERE id = $${params.length}
       RETURNING ${COMMUNITY_COLUMNS}`,
      params,
    );
    return result.rows[0] ?? null;
  }

  async findCommunityForViewer(
    client: DbClient,
    communityId: string,
    viewerId: string,
  ): Promise<CommunitySummaryRecord | null> {
    const result = await runQuery<CommunitySummaryRecord>(
      client,
      `${COMMUNITY_SUMMARY_SELECT}
       WHERE c.id = $2
       LIMIT 1`,
      [viewerId, communityId],
    );
    return result.rows[0] ?? null;
  }

  async listCommunities(
    viewerId: string,
    filters: { q?: string; category?: string },
    limit: number,
    cursor: PageCursor | null,
  ): Promise<CommunitySummaryRecord[]> {
    const params: unknown[] = [viewerId];
    const clauses: string[] = [];

    const q = filters.q?.trim();
    if (q) {
      params.push(`%${escapeLike(q)}%`);
      const index = params.length;
      clauses.push(
        `(c.name ILIKE $${index} ESCAPE '\\'
          OR c.description ILIKE $${index} ESCAPE '\\'
          OR c.category ILIKE $${index} ESCAPE '\\')`,
      );
    }

    const category = filters.category?.trim();
    if (category) {
      params.push(category);
      clauses.push(`lower(c.category) = lower($${params.length})`);
    }

    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      clauses.push(
        `(c.created_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }

    params.push(limit + 1);
    const limitIndex = params.length;
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const result = await runQuery<CommunitySummaryRecord>(
      this.database.getPool(),
      `${COMMUNITY_SUMMARY_SELECT}
       ${whereClause}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  async findMember(
    client: DbClient,
    communityId: string,
    userId: string,
  ): Promise<{ role: CommunityRole } | null> {
    const result = await runQuery<{ role: CommunityRole }>(
      client,
      `SELECT role
       FROM community_members
       WHERE community_id = $1 AND user_id = $2
       LIMIT 1`,
      [communityId, userId],
    );
    return result.rows[0] ?? null;
  }

  async listMembers(
    client: DbClient,
    communityId: string,
    viewerId: string,
  ): Promise<CommunityMemberRecord[]> {
    const result = await runQuery<CommunityMemberRecord>(
      client,
      COMMUNITY_MEMBER_SELECT,
      [communityId, viewerId],
    );
    return result.rows;
  }

  async insertMember(
    client: DbClient,
    communityId: string,
    userId: string,
    role: CommunityRole,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `INSERT INTO community_members (community_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (community_id, user_id) DO NOTHING
       RETURNING user_id`,
      [communityId, userId, role],
    );
    return result.rows.length > 0;
  }

  async deleteMember(
    client: DbClient,
    communityId: string,
    userId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `DELETE FROM community_members
       WHERE community_id = $1 AND user_id = $2
       RETURNING user_id`,
      [communityId, userId],
    );
    return result.rows.length > 0;
  }

  async updateMemberRole(
    client: DbClient,
    communityId: string,
    userId: string,
    role: CommunityRole,
  ): Promise<boolean> {
    const result = await runQuery<{ user_id: string }>(
      client,
      `UPDATE community_members
       SET role = $3
       WHERE community_id = $1 AND user_id = $2
       RETURNING user_id`,
      [communityId, userId, role],
    );
    return result.rows.length > 0;
  }

  async findLatestRequest(
    client: DbClient,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord | null> {
    const result = await runQuery<MembershipRequestRecord>(
      client,
      `SELECT ${REQUEST_COLUMNS}
       FROM community_membership_requests
       WHERE community_id = $1 AND user_id = $2
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [communityId, userId],
    );
    return result.rows[0] ?? null;
  }

  async findPendingRequest(
    client: DbClient,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord | null> {
    const result = await runQuery<MembershipRequestRecord>(
      client,
      `SELECT ${REQUEST_COLUMNS}
       FROM community_membership_requests
       WHERE community_id = $1 AND user_id = $2 AND status = 'pending'
       LIMIT 1`,
      [communityId, userId],
    );
    return result.rows[0] ?? null;
  }

  async insertRequest(
    client: DbClient,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord> {
    const result = await runQuery<MembershipRequestRecord>(
      client,
      `INSERT INTO community_membership_requests (community_id, user_id, status)
       VALUES ($1, $2, 'pending')
       RETURNING ${REQUEST_COLUMNS}`,
      [communityId, userId],
    );
    return result.rows[0];
  }

  async findRequestById(
    client: DbClient,
    requestId: string,
  ): Promise<MembershipRequestWithUserRecord | null> {
    const result = await runQuery<MembershipRequestWithUserRecord>(
      client,
      `${REQUEST_WITH_USER_SELECT}
       WHERE r.id = $1
       LIMIT 1`,
      [requestId],
    );
    return result.rows[0] ?? null;
  }

  async lockRequest(
    client: DbClient,
    requestId: string,
  ): Promise<MembershipRequestRecord | null> {
    const result = await runQuery<MembershipRequestRecord>(
      client,
      `SELECT ${REQUEST_COLUMNS}
       FROM community_membership_requests
       WHERE id = $1
       FOR UPDATE`,
      [requestId],
    );
    return result.rows[0] ?? null;
  }

  async listRequests(
    client: DbClient,
    communityId: string,
    viewerId: string,
    status: MembershipRequestStatus,
    limit: number,
  ): Promise<MembershipRequestWithUserRecord[]> {
    const result = await runQuery<MembershipRequestWithUserRecord>(
      client,
      `${REQUEST_WITH_USER_SELECT}
       WHERE r.community_id = $1
         AND r.status = $2
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $3 AND b.blocked_id = r.user_id)
              OR (b.blocker_id = r.user_id AND b.blocked_id = $3)
         )
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT $4`,
      [communityId, status, viewerId, limit],
    );
    return result.rows;
  }

  async updateRequestStatus(
    client: DbClient,
    requestId: string,
    status: 'approved' | 'rejected',
    reviewedBy: string,
  ): Promise<boolean> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE community_membership_requests
       SET status = $2,
           reviewed_by = $3,
           reviewed_at = now()
       WHERE id = $1 AND status = 'pending'
       RETURNING id`,
      [requestId, status, reviewedBy],
    );
    return result.rows.length > 0;
  }
}
