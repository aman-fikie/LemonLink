import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../infra/database.service';

function likeTerm(value: string): string {
  return `%${value.trim().replace(/[\\%_]/g, '\\$&')}%`;
}

@Injectable()
export class DiscoveryRepository {
  constructor(private readonly database: DatabaseService) {}

  async search(
    currentUserId: string,
    filters: {
      q?: string;
      username?: string;
      displayName?: string;
    },
    limit: number,
  ): Promise<
    Array<{
      user_id: string;
      username: string;
      display_name: string;
      bio: string | null;
      avatar_url: string | null;
      cover_url: string | null;
    }>
  > {
    const params: unknown[] = [currentUserId];
    const where: string[] = [
      'u.id <> $1',
      "u.status = 'active'",
      `NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = $1)
      )`,
    ];

    const conditions: string[] = [];
    if (filters.username?.trim()) {
      params.push(likeTerm(filters.username));
      conditions.push(`u.username ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (filters.displayName?.trim()) {
      params.push(likeTerm(filters.displayName));
      conditions.push(`p.display_name ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (filters.q?.trim()) {
      params.push(likeTerm(filters.q));
      const index = params.length;
      conditions.push(
        `(u.username ILIKE $${index} ESCAPE '\\' OR p.display_name ILIKE $${index} ESCAPE '\\')`,
      );
    }
    if (conditions.length > 0) {
      where.push(`(${conditions.join(' AND ')})`);
    }

    params.push(limit);
    const limitIndex = params.length;
    const result = await this.database.getPool().query<{
      user_id: string;
      username: string;
      display_name: string;
      bio: string | null;
      avatar_url: string | null;
      cover_url: string | null;
    }>(
      `SELECT u.id AS user_id, u.username, p.display_name, p.bio, p.avatar_url, p.cover_url
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE ${where.join(' AND ')}
       ORDER BY u.username ASC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  async findUsername(userId: string): Promise<string | null> {
    const result = await this.database
      .getPool()
      .query<{ username: string }>(
        `SELECT username FROM users WHERE id = $1 AND status = 'active'`,
        [userId],
      );
    return result.rows[0]?.username ?? null;
  }
}
