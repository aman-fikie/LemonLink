import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type { ActiveUserRecord } from '../messaging/messaging.types';
import type { PostRecord, PostWithAuthorRecord } from './posts.types';

const POST_SELECT = `
  SELECT
    p.id,
    p.author_id,
    p.body,
    p.media_url,
    p.visibility,
    p.created_at,
    p.updated_at,
    p.deleted_at,
    u.username AS author_username,
    prof.display_name AS author_display_name,
    prof.avatar_url AS author_avatar_url
  FROM posts p
  JOIN users u ON u.id = p.author_id
  JOIN profiles prof ON prof.user_id = p.author_id
`;

@Injectable()
export class PostsRepository {
  constructor(private readonly database: DatabaseService) {}

  async findActiveUser(
    client: DbClient,
    userId: string,
  ): Promise<ActiveUserRecord | null> {
    const result = await runQuery<ActiveUserRecord>(
      client,
      `SELECT u.id, u.username, p.display_name, p.avatar_url,
              to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'active'
       LIMIT 1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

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

  async insertPost(
    client: DbClient,
    input: {
      authorId: string;
      body: string;
      mediaUrl: string | null;
      visibility: 'public' | 'connections';
    },
  ): Promise<PostRecord> {
    const result = await runQuery<PostRecord>(
      client,
      `INSERT INTO posts (author_id, body, media_url, visibility)
       VALUES ($1, $2, $3, $4)
       RETURNING id, author_id, body, media_url, visibility, created_at, updated_at, deleted_at`,
      [input.authorId, input.body, input.mediaUrl, input.visibility],
    );
    return result.rows[0];
  }

  async findPostById(
    client: DbClient,
    postId: string,
    viewerId: string,
  ): Promise<PostWithAuthorRecord | null> {
    const result = await runQuery<PostWithAuthorRecord>(
      client,
      `${POST_SELECT}
       WHERE p.id = $1
         AND p.deleted_at IS NULL
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = p.author_id)
              OR (b.blocker_id = p.author_id AND b.blocked_id = $2)
         )
         AND (
           p.author_id = $2
           OR p.visibility = 'public'
           OR (
             p.visibility = 'connections'
             AND EXISTS (
               SELECT 1 FROM connections c
               WHERE c.user_low_id = LEAST(p.author_id, $2::uuid)
                 AND c.user_high_id = GREATEST(p.author_id, $2::uuid)
             )
           )
         )
       LIMIT 1`,
      [postId, viewerId],
    );
    return result.rows[0] ?? null;
  }

  async updatePost(
    client: DbClient,
    postId: string,
    authorId: string,
    fields: {
      body?: string;
      mediaUrl?: string | null;
      visibility?: 'public' | 'connections';
    },
  ): Promise<PostRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let index = 1;
    if (fields.body !== undefined) {
      sets.push(`body = $${index++}`);
      values.push(fields.body);
    }
    if (fields.mediaUrl !== undefined) {
      sets.push(`media_url = $${index++}`);
      values.push(fields.mediaUrl);
    }
    if (fields.visibility !== undefined) {
      sets.push(`visibility = $${index++}`);
      values.push(fields.visibility);
    }
    if (sets.length === 0) {
      return null;
    }
    sets.push('updated_at = now()');
    values.push(postId, authorId);
    const result = await runQuery<PostRecord>(
      client,
      `UPDATE posts
       SET ${sets.join(', ')}
       WHERE id = $${index} AND author_id = $${index + 1} AND deleted_at IS NULL
       RETURNING id, author_id, body, media_url, visibility, created_at, updated_at, deleted_at`,
      values,
    );
    return result.rows[0] ?? null;
  }

  async softDelete(
    client: DbClient,
    postId: string,
    authorId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE posts
       SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [postId, authorId],
    );
    return result.rows.length > 0;
  }

  async findPostForModeration(
    client: DbClient,
    postId: string,
  ): Promise<PostRecord | null> {
    const result = await runQuery<PostRecord>(
      client,
      `SELECT id, author_id, body, media_url, visibility,
              created_at, updated_at, deleted_at
       FROM posts
       WHERE id = $1
       LIMIT 1`,
      [postId],
    );
    return result.rows[0] ?? null;
  }

  async softDeleteByModerator(
    client: DbClient,
    postId: string,
  ): Promise<PostRecord | null> {
    const result = await runQuery<PostRecord>(
      client,
      `UPDATE posts
       SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, author_id, body, media_url, visibility,
                 created_at, updated_at, deleted_at`,
      [postId],
    );
    return result.rows[0] ?? null;
  }

  /** Visible feed: public posts from anyone plus connections-only from connections. */
  async listFeed(
    viewerId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<PostWithAuthorRecord[]> {
    const params: unknown[] = [viewerId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (p.created_at, p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<PostWithAuthorRecord>(
      this.database.getPool(),
      `${POST_SELECT}
       WHERE p.deleted_at IS NULL
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = p.author_id)
              OR (b.blocker_id = p.author_id AND b.blocked_id = $1)
         )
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
         ${cursorClause}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /** Connections feed: the viewer's own posts plus posts from accepted connections. */
  async listConnectionsFeed(
    viewerId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<PostWithAuthorRecord[]> {
    const params: unknown[] = [viewerId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (p.created_at, p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<PostWithAuthorRecord>(
      this.database.getPool(),
      `${POST_SELECT}
       WHERE p.deleted_at IS NULL
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = p.author_id)
              OR (b.blocker_id = p.author_id AND b.blocked_id = $1)
         )
         AND (
           p.author_id = $1
           OR EXISTS (
             SELECT 1 FROM connections c
             WHERE c.user_low_id = LEAST(p.author_id, $1::uuid)
               AND c.user_high_id = GREATEST(p.author_id, $1::uuid)
           )
         )
         ${cursorClause}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /** Posts by one author that the viewer may see (public profile). */
  async listUserPosts(
    viewerId: string,
    authorId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<PostWithAuthorRecord[]> {
    const params: unknown[] = [viewerId, authorId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (p.created_at, p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<PostWithAuthorRecord>(
      this.database.getPool(),
      `${POST_SELECT}
       WHERE p.author_id = $2
         AND p.deleted_at IS NULL
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = p.author_id)
              OR (b.blocker_id = p.author_id AND b.blocked_id = $1)
         )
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
         ${cursorClause}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  async listConnectedUserIds(userId: string): Promise<string[]> {
    const result = await runQuery<{ other_id: string }>(
      this.database.getPool(),
      `SELECT CASE
                WHEN user_low_id = $1 THEN user_high_id
                ELSE user_low_id
              END AS other_id
       FROM connections
       WHERE user_low_id = $1 OR user_high_id = $1`,
      [userId],
    );
    return result.rows.map((row) => row.other_id);
  }
}
