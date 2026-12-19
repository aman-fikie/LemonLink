import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import { DatabaseService } from '../infra/database.service';
import type { ActiveUserRecord } from '../messaging/messaging.types';
import type { StoryRecord, StoryWithAuthorRecord } from './stories.types';

const STORY_SELECT = `
  SELECT
    s.id,
    s.author_id,
    s.caption,
    s.media_url,
    s.visibility,
    s.created_at,
    s.expires_at,
    s.deleted_at,
    u.username AS author_username,
    prof.display_name AS author_display_name,
    prof.avatar_url AS author_avatar_url
  FROM stories s
  JOIN users u ON u.id = s.author_id
  JOIN profiles prof ON prof.user_id = s.author_id
`;

@Injectable()
export class StoriesRepository {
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

  async insertStory(
    client: DbClient,
    input: {
      authorId: string;
      caption: string | null;
      mediaUrl: string | null;
      visibility: 'public' | 'connections';
    },
  ): Promise<StoryRecord> {
    const result = await runQuery<StoryRecord>(
      client,
      `INSERT INTO stories (author_id, caption, media_url, visibility)
       VALUES ($1, $2, $3, $4)
       RETURNING id, author_id, caption, media_url, visibility,
                 created_at, expires_at, deleted_at`,
      [input.authorId, input.caption, input.mediaUrl, input.visibility],
    );
    return result.rows[0];
  }

  /**
   * Active, unexpired story visible to the viewer. Expiry is checked with the
   * database clock on every read, so expired rows are hidden before cleanup.
   */
  async findVisibleStoryById(
    client: DbClient,
    storyId: string,
    viewerId: string,
  ): Promise<StoryWithAuthorRecord | null> {
    const result = await runQuery<StoryWithAuthorRecord>(
      client,
      `${STORY_SELECT}
       WHERE s.id = $1
         AND s.deleted_at IS NULL
         AND s.expires_at > now()
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = s.author_id)
              OR (b.blocker_id = s.author_id AND b.blocked_id = $2)
         )
         AND (
           s.author_id = $2
           OR s.visibility = 'public'
           OR (
             s.visibility = 'connections'
             AND EXISTS (
               SELECT 1 FROM connections c
               WHERE c.user_low_id = LEAST(s.author_id, $2::uuid)
                 AND c.user_high_id = GREATEST(s.author_id, $2::uuid)
             )
           )
         )
       LIMIT 1`,
      [storyId, viewerId],
    );
    return result.rows[0] ?? null;
  }

  /** Every unexpired story the viewer may see, newest first. */
  async listVisibleStories(viewerId: string): Promise<StoryWithAuthorRecord[]> {
    const result = await runQuery<StoryWithAuthorRecord>(
      this.database.getPool(),
      `${STORY_SELECT}
       WHERE s.deleted_at IS NULL
         AND s.expires_at > now()
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = s.author_id)
              OR (b.blocker_id = s.author_id AND b.blocked_id = $1)
         )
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
       ORDER BY s.created_at DESC, s.id DESC`,
      [viewerId],
    );
    return result.rows;
  }

  async softDeleteStory(
    client: DbClient,
    storyId: string,
    authorId: string,
  ): Promise<boolean> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE stories
       SET deleted_at = now()
       WHERE id = $1
         AND author_id = $2
         AND deleted_at IS NULL
         AND expires_at > now()
       RETURNING id`,
      [storyId, authorId],
    );
    return result.rows.length > 0;
  }

  async findStoryForModeration(
    client: DbClient,
    storyId: string,
  ): Promise<StoryRecord | null> {
    const result = await runQuery<StoryRecord>(
      client,
      `SELECT id, author_id, caption, media_url, visibility,
              created_at, expires_at, deleted_at
       FROM stories
       WHERE id = $1
       LIMIT 1`,
      [storyId],
    );
    return result.rows[0] ?? null;
  }

  async softDeleteByModerator(
    client: DbClient,
    storyId: string,
  ): Promise<StoryRecord | null> {
    const result = await runQuery<StoryRecord>(
      client,
      `UPDATE stories
       SET deleted_at = now()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, author_id, caption, media_url, visibility,
                 created_at, expires_at, deleted_at`,
      [storyId],
    );
    return result.rows[0] ?? null;
  }

  async listExpiredStories(limit: number): Promise<StoryRecord[]> {
    const result = await runQuery<StoryRecord>(
      this.database.getPool(),
      `SELECT id, author_id, caption, media_url, visibility,
              created_at, expires_at, deleted_at
       FROM stories
       WHERE deleted_at IS NULL
         AND expires_at <= now()
       ORDER BY expires_at ASC, id ASC
       LIMIT $1`,
      [limit],
    );
    return result.rows;
  }

  /**
   * Lock one expired row for cleanup. SKIP LOCKED lets another backend
   * instance handle rows that are already locked, so no story is expired twice.
   */
  async lockExpiredStory(
    client: DbClient,
    storyId: string,
  ): Promise<StoryRecord | null> {
    const result = await runQuery<StoryRecord>(
      client,
      `SELECT id, author_id, caption, media_url, visibility,
              created_at, expires_at, deleted_at
       FROM stories
       WHERE id = $1
         AND deleted_at IS NULL
         AND expires_at <= now()
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [storyId],
    );
    return result.rows[0] ?? null;
  }

  async markStoryExpired(client: DbClient, storyId: string): Promise<boolean> {
    const result = await runQuery<{ id: string }>(
      client,
      `UPDATE stories
       SET deleted_at = now()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id`,
      [storyId],
    );
    return result.rows.length > 0;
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
