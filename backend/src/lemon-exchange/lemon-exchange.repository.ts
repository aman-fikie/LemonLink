import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { PageCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import type {
  ActiveUserRecord,
  ExchangeRecord,
  ExchangeStatus,
  ExchangeWithUsersRecord,
} from './lemon-exchange.types';

interface DbError {
  code?: string;
  constraint?: string;
}

function dbError(error: unknown): DbError {
  return typeof error === 'object' && error !== null ? (error as DbError) : {};
}

/** Thrown when the partial unique index blocks a second pending request. */
export class PendingExchangeExistsError extends Error {
  constructor() {
    super('A pending exchange already exists for this pair');
  }
}

const EXCHANGE_COLUMNS = `
  id, sender_id, recipient_id, status, message, created_at, responded_at
`;

const EXCHANGE_WITH_USERS_SELECT = `
  SELECT
    e.id,
    e.sender_id,
    e.recipient_id,
    e.status,
    e.message,
    e.created_at,
    e.responded_at,
    su.username AS sender_username,
    sp.display_name AS sender_display_name,
    sp.avatar_url AS sender_avatar_url,
    ru.username AS recipient_username,
    rp.display_name AS recipient_display_name,
    rp.avatar_url AS recipient_avatar_url
  FROM lemon_exchanges e
  JOIN users su ON su.id = e.sender_id
  JOIN profiles sp ON sp.user_id = e.sender_id
  JOIN users ru ON ru.id = e.recipient_id
  JOIN profiles rp ON rp.user_id = e.recipient_id
`;

/**
 * SQL for Lemon Exchange rows. Callers pass the transaction client for state
 * changes so exchange status, connection creation, and outbox events commit
 * or roll back together.
 */
@Injectable()
export class LemonExchangeRepository {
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

  /** Full blocking: a block in either direction blocks the exchange. */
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

  async findPendingBetween(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ExchangeRecord | null> {
    const result = await runQuery<ExchangeRecord>(
      client,
      `SELECT ${EXCHANGE_COLUMNS}
       FROM lemon_exchanges
       WHERE status = 'pending'
         AND (
           (sender_id = $1 AND recipient_id = $2)
           OR (sender_id = $2 AND recipient_id = $1)
         )
       LIMIT 1`,
      [a, b],
    );
    return result.rows[0] ?? null;
  }

  async insertExchange(
    client: DbClient,
    input: { senderId: string; recipientId: string; message: string | null },
  ): Promise<ExchangeRecord> {
    try {
      const result = await runQuery<ExchangeRecord>(
        client,
        `INSERT INTO lemon_exchanges (sender_id, recipient_id, message)
         VALUES ($1, $2, $3)
         RETURNING ${EXCHANGE_COLUMNS}`,
        [input.senderId, input.recipientId, input.message],
      );
      return result.rows[0];
    } catch (error) {
      const info = dbError(error);
      if (
        info.code === '23505' &&
        info.constraint === 'lemon_exchanges_one_pending_pair'
      ) {
        throw new PendingExchangeExistsError();
      }
      throw error;
    }
  }

  async findById(client: DbClient, id: string): Promise<ExchangeRecord | null> {
    const result = await runQuery<ExchangeRecord>(
      client,
      `SELECT ${EXCHANGE_COLUMNS}
       FROM lemon_exchanges
       WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  /** Read the row and hold its lock until the transaction ends. */
  async lockById(client: DbClient, id: string): Promise<ExchangeRecord | null> {
    const result = await runQuery<ExchangeRecord>(
      client,
      `SELECT ${EXCHANGE_COLUMNS}
       FROM lemon_exchanges
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Full blocking: cancel every pending exchange between two users, in either
   * direction, and return the rows that changed.
   */
  async cancelPendingBetween(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ExchangeRecord[]> {
    const result = await runQuery<ExchangeRecord>(
      client,
      `UPDATE lemon_exchanges
       SET status = 'cancelled', responded_at = now()
       WHERE status = 'pending'
         AND (
           (sender_id = $1 AND recipient_id = $2)
           OR (sender_id = $2 AND recipient_id = $1)
         )
       RETURNING ${EXCHANGE_COLUMNS}`,
      [a, b],
    );
    return result.rows;
  }

  /** Move a pending exchange to a terminal status exactly once. */
  async markTerminal(
    client: DbClient,
    id: string,
    status: Exclude<ExchangeStatus, 'pending'>,
  ): Promise<ExchangeRecord | null> {
    const result = await runQuery<ExchangeRecord>(
      client,
      `UPDATE lemon_exchanges
       SET status = $2, responded_at = now()
       WHERE id = $1 AND status = 'pending'
       RETURNING ${EXCHANGE_COLUMNS}`,
      [id, status],
    );
    return result.rows[0] ?? null;
  }

  async findWithUsers(
    client: DbClient,
    id: string,
  ): Promise<ExchangeWithUsersRecord | null> {
    const result = await runQuery<ExchangeWithUsersRecord>(
      client,
      `${EXCHANGE_WITH_USERS_SELECT}
       WHERE e.id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  /** One page of the user's exchange history, newest first. */
  async listForUser(
    userId: string,
    filters: {
      direction?: 'incoming' | 'outgoing';
      status?: ExchangeStatus;
    },
    limit: number,
    cursor: PageCursor | null,
  ): Promise<ExchangeWithUsersRecord[]> {
    const params: unknown[] = [userId];
    const where: string[] = ['(e.sender_id = $1 OR e.recipient_id = $1)'];

    if (filters.direction === 'incoming') {
      where.push('e.recipient_id = $1');
    } else if (filters.direction === 'outgoing') {
      where.push('e.sender_id = $1');
    }
    if (filters.status) {
      params.push(filters.status);
      where.push(`e.status = $${params.length}`);
    }
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      where.push(
        `(e.created_at, e.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }

    params.push(limit + 1);
    const limitIndex = params.length;

    const result = await runQuery<ExchangeWithUsersRecord>(
      this.database.getPool(),
      `${EXCHANGE_WITH_USERS_SELECT}
       WHERE ${where.join(' AND ')}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT $${limitIndex}`,
      params,
    );
    return result.rows;
  }
}
