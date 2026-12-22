import { Injectable } from '@nestjs/common';
import { DbClient, runQuery } from '../common/database-client';
import type { ActiveUserRecord } from '../messaging/messaging.types';
import type { CallRecord, CallStatus, CallType } from './calls.types';

const CALL_COLUMNS = `
  id, caller_id, callee_id, type, status, started_at, answered_at, ended_at, ended_by
`;

@Injectable()
export class CallsRepository {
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

  /**
   * Serialize call creation for both participants. Locking in sorted user-id
   * order prevents two concurrent calls from creating overlapping active calls
   * and avoids lock-order deadlocks.
   */
  async lockCallParticipants(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<void> {
    for (const userId of [a, b].sort()) {
      await runQuery(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `call:${userId}`,
      ]);
    }
  }

  async insertCall(
    client: DbClient,
    input: { callerId: string; calleeId: string; type: CallType },
  ): Promise<CallRecord> {
    const result = await runQuery<CallRecord>(
      client,
      `INSERT INTO calls (caller_id, callee_id, type, status)
       VALUES ($1, $2, $3, 'ringing')
       RETURNING ${CALL_COLUMNS}`,
      [input.callerId, input.calleeId, input.type],
    );
    return result.rows[0];
  }

  async findCallById(
    client: DbClient,
    callId: string,
  ): Promise<CallRecord | null> {
    const result = await runQuery<CallRecord>(
      client,
      `SELECT ${CALL_COLUMNS} FROM calls WHERE id = $1`,
      [callId],
    );
    return result.rows[0] ?? null;
  }

  async lockCall(client: DbClient, callId: string): Promise<CallRecord | null> {
    const result = await runQuery<CallRecord>(
      client,
      `SELECT ${CALL_COLUMNS} FROM calls WHERE id = $1 FOR UPDATE`,
      [callId],
    );
    return result.rows[0] ?? null;
  }

  async updateCall(
    client: DbClient,
    callId: string,
    fields: {
      status?: CallStatus;
      answeredAt?: Date | null;
      endedAt?: Date | null;
      endedBy?: string | null;
    },
  ): Promise<CallRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let index = 1;
    if (fields.status !== undefined) {
      sets.push(`status = $${index++}`);
      values.push(fields.status);
    }
    if (fields.answeredAt !== undefined) {
      sets.push(`answered_at = $${index++}`);
      values.push(fields.answeredAt);
    }
    if (fields.endedAt !== undefined) {
      sets.push(`ended_at = $${index++}`);
      values.push(fields.endedAt);
    }
    if (fields.endedBy !== undefined) {
      sets.push(`ended_by = $${index++}`);
      values.push(fields.endedBy);
    }
    if (sets.length === 0) {
      return this.findCallById(client, callId);
    }
    values.push(callId);
    const result = await runQuery<CallRecord>(
      client,
      `UPDATE calls SET ${sets.join(', ')} WHERE id = $${index} RETURNING ${CALL_COLUMNS}`,
      values,
    );
    return result.rows[0] ?? null;
  }

  async findActiveCallForUser(
    client: DbClient,
    userId: string,
  ): Promise<CallRecord | null> {
    const result = await runQuery<CallRecord>(
      client,
      `SELECT ${CALL_COLUMNS}
       FROM calls
       WHERE (caller_id = $1 OR callee_id = $1)
         AND status IN ('ringing', 'accepted')
       ORDER BY started_at DESC
       LIMIT 1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  async findActiveCallsBetween(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<CallRecord[]> {
    const result = await runQuery<CallRecord>(
      client,
      `SELECT ${CALL_COLUMNS}
       FROM calls
       WHERE status IN ('ringing', 'accepted')
         AND (
           (caller_id = $1 AND callee_id = $2)
           OR (caller_id = $2 AND callee_id = $1)
         )
       ORDER BY started_at ASC
       FOR UPDATE`,
      [a, b],
    );
    return result.rows;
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
}
