import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import {
  ConnectionRecord,
  ConnectionWithUserRecord,
  sortUserPair,
} from './connections.types';

const CONNECTION_COLUMNS = `id, user_low_id, user_high_id, created_at`;

/**
 * SQL for accepted connections. Every pair is stored once with
 * user_low_id < user_high_id; the unique constraint blocks duplicates.
 */
@Injectable()
export class ConnectionsRepository {
  constructor(private readonly database: DatabaseService) {}

  async areConnected(a: string, b: string): Promise<boolean> {
    const [low, high] = sortUserPair(a, b);
    const result = await runQuery<{ id: string }>(
      this.database.getPool(),
      `SELECT id FROM connections
       WHERE user_low_id = $1 AND user_high_id = $2
       LIMIT 1`,
      [low, high],
    );
    return result.rows.length > 0;
  }

  async findConnection(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    const [low, high] = sortUserPair(a, b);
    const result = await runQuery<ConnectionRecord>(
      client,
      `SELECT ${CONNECTION_COLUMNS}
       FROM connections
       WHERE user_low_id = $1 AND user_high_id = $2`,
      [low, high],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Create the connection for a pair, or return the existing row. Must run
   * inside the transaction that marks the exchange accepted.
   */
  async insertConnection(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<{ connection: ConnectionRecord; created: boolean }> {
    const [low, high] = sortUserPair(a, b);
    const inserted = await runQuery<ConnectionRecord>(
      client,
      `INSERT INTO connections (user_low_id, user_high_id)
       VALUES ($1, $2)
       ON CONFLICT ON CONSTRAINT connections_pair_unique DO NOTHING
       RETURNING ${CONNECTION_COLUMNS}`,
      [low, high],
    );
    if (inserted.rows[0]) {
      return { connection: inserted.rows[0], created: true };
    }
    const existing = await this.findConnection(client, low, high);
    if (!existing) {
      throw new Error('Connection pair missing after conflict');
    }
    return { connection: existing, created: false };
  }

  async deleteConnection(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    const [low, high] = sortUserPair(a, b);
    const result = await runQuery<ConnectionRecord>(
      client,
      `DELETE FROM connections
       WHERE user_low_id = $1 AND user_high_id = $2
       RETURNING ${CONNECTION_COLUMNS}`,
      [low, high],
    );
    return result.rows[0] ?? null;
  }

  /** One page of connections, newest first, with the other user's card. */
  async listForUser(
    userId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<ConnectionWithUserRecord[]> {
    const params: unknown[] = [userId];
    let cursorClause = '';
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      cursorClause = `AND (c.created_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<ConnectionWithUserRecord>(
      this.database.getPool(),
      `SELECT
         c.id,
         c.user_low_id,
         c.user_high_id,
         c.created_at,
         u.id AS user_id,
         u.username,
         p.display_name,
         p.bio,
         p.avatar_url
       FROM connections c
       JOIN users u
         ON u.id = CASE
           WHEN c.user_low_id = $1 THEN c.user_high_id
           ELSE c.user_low_id
         END
       JOIN profiles p ON p.user_id = u.id
       WHERE (c.user_low_id = $1 OR c.user_high_id = $1)
         AND u.status = 'active'
         ${cursorClause}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }

  /** Other user ids of every accepted connection of this user. */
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
