import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../infra/database.service';
import type { PlatformRole, UserRecord } from './auth.types';

interface SessionRecord {
  id: string;
  user_id: string;
  family_id: string;
  revoked: boolean;
  expired: boolean;
}

interface SessionUserResult {
  sessionId: string;
  user: UserRecord;
}

interface DbError {
  code?: string;
  constraint?: string;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as DbError).code === '23505'
  );
}

const USER_COLUMNS = `
  u.id,
  u.username,
  u.email,
  u.phone,
  u.password_hash,
  to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
  u.role,
  u.status,
  p.display_name,
  p.bio,
  p.locale,
  u.created_at
`;

export class AccountConflictError extends Error {
  constructor() {
    super('An account with these details already exists');
  }
}

/**
 * All SQL for the auth module. Every query uses parameters; user input is
 * never concatenated into SQL.
 */
@Injectable()
export class AuthRepository {
  constructor(private readonly database: DatabaseService) {}

  private get pool() {
    return this.database.getPool();
  }

  async findUserByIdentifier(identifier: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRecord>(
      `SELECT ${USER_COLUMNS}
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.username = $1
          OR u.email = $1::citext
          OR u.phone = $1
       LIMIT 1`,
      [identifier],
    );
    return result.rows[0] ?? null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRecord>(
      `SELECT ${USER_COLUMNS}
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Create the user, profile, and first session in one transaction. A unique
   * constraint violation (username, email, or phone) becomes
   * AccountConflictError so callers return a generic 409 without revealing
   * which value was already taken.
   */
  async createAccountWithSession(input: {
    username: string;
    email: string | null;
    phone: string | null;
    passwordHash: string;
    dateOfBirth: string;
    role: PlatformRole;
    displayName: string;
    locale: 'en' | 'am';
    familyId: string;
    refreshTokenHash: string;
    refreshTtlSeconds: number;
    userAgent: string | null;
    ip: string | null;
  }): Promise<{ sessionId: string; user: UserRecord }> {
    try {
      return await this.database.withTransaction(async (client) => {
        const userResult = await client.query<{ id: string }>(
          `INSERT INTO users
             (username, email, phone, password_hash, date_of_birth, role, status)
           VALUES ($1, $2, $3, $4, $5::date, $6, 'active')
           RETURNING id`,
          [
            input.username,
            input.email,
            input.phone,
            input.passwordHash,
            input.dateOfBirth,
            input.role,
          ],
        );
        const userId = userResult.rows[0].id;

        await client.query(
          `INSERT INTO profiles (user_id, display_name, locale)
           VALUES ($1, $2, $3)`,
          [userId, input.displayName, input.locale],
        );

        const sessionResult = await client.query<{ id: string }>(
          `INSERT INTO sessions
             (user_id, family_id, refresh_token_hash, expires_at, user_agent, ip)
           VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet)
           RETURNING id`,
          [
            userId,
            input.familyId,
            input.refreshTokenHash,
            input.refreshTtlSeconds,
            input.userAgent,
            input.ip,
          ],
        );

        const user = await this.findUserWithClient(client, userId);
        if (!user) {
          throw new Error('Created user could not be read back');
        }
        return { sessionId: sessionResult.rows[0].id, user };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AccountConflictError();
      }
      throw error;
    }
  }

  async createSession(input: {
    userId: string;
    familyId: string;
    refreshTokenHash: string;
    refreshTtlSeconds: number;
    userAgent: string | null;
    ip: string | null;
  }): Promise<string> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO sessions
         (user_id, family_id, refresh_token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet)
       RETURNING id`,
      [
        input.userId,
        input.familyId,
        input.refreshTokenHash,
        input.refreshTtlSeconds,
        input.userAgent,
        input.ip,
      ],
    );
    return result.rows[0].id;
  }

  /**
   * Rotate a refresh token inside one transaction.
   *
   * - Unknown hash -> { kind: 'invalid' }.
   * - Hash belongs to a revoked (already rotated or logged-out) session ->
   *   revoke the whole family and return { kind: 'reuse' }.
   * - Expired session -> revoke it and return { kind: 'invalid' }.
   * - Inactive/missing user -> revoke session and return { kind: 'inactive' }.
   * - Otherwise revoke the old row, insert a new row in the same family, and
   *   return the new session id and fresh user record.
   */
  async rotateRefreshToken(input: {
    oldHash: string;
    newHash: string;
    refreshTtlSeconds: number;
    userAgent: string | null;
    ip: string | null;
  }): Promise<
    | { kind: 'ok'; sessionId: string; user: UserRecord }
    | { kind: 'reuse' }
    | { kind: 'invalid' }
    | { kind: 'inactive' }
  > {
    return this.database.withTransaction(async (client) => {
      const found = await client.query<SessionRecord>(
        `SELECT id, user_id, family_id,
                (revoked_at IS NOT NULL) AS revoked,
                (expires_at <= now()) AS expired
         FROM sessions
         WHERE refresh_token_hash = $1
         FOR UPDATE`,
        [input.oldHash],
      );
      const session = found.rows[0];
      if (!session) {
        return { kind: 'invalid' };
      }

      if (session.revoked) {
        // Reuse of an old token: assume theft and revoke the whole family.
        await client.query(
          `UPDATE sessions
           SET revoked_at = now()
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [session.family_id],
        );
        return { kind: 'reuse' };
      }

      if (session.expired) {
        await client.query(
          `UPDATE sessions SET revoked_at = now() WHERE id = $1`,
          [session.id],
        );
        return { kind: 'invalid' };
      }

      const user = await this.findUserWithClient(client, session.user_id);
      if (!user || user.status !== 'active') {
        await client.query(
          `UPDATE sessions SET revoked_at = now() WHERE id = $1`,
          [session.id],
        );
        return user ? { kind: 'inactive' } : { kind: 'invalid' };
      }

      await client.query(
        `UPDATE sessions
         SET revoked_at = now(), last_used_at = now()
         WHERE id = $1`,
        [session.id],
      );

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO sessions
           (user_id, family_id, refresh_token_hash, expires_at, user_agent, ip)
         VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet)
         RETURNING id`,
        [
          session.user_id,
          session.family_id,
          input.newHash,
          input.refreshTtlSeconds,
          input.userAgent,
          input.ip,
        ],
      );

      return { kind: 'ok', sessionId: inserted.rows[0].id, user };
    });
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    await this.pool.query(
      `UPDATE sessions
       SET revoked_at = now()
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [sessionId, userId],
    );
  }

  async revokeAllSessions(userId: string): Promise<number> {
    const result = await this.pool.query(
      `UPDATE sessions
       SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return result.rowCount ?? 0;
  }

  /**
   * Load the session and user for an access token. Used on every protected
   * request so logout and suspension take effect on every instance.
   */
  async findActiveSessionWithUser(
    sessionId: string,
  ): Promise<SessionUserResult | null> {
    const result = await this.pool.query<UserRecord>(
      `SELECT ${USER_COLUMNS}
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN profiles p ON p.user_id = u.id
       WHERE s.id = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND u.status = 'active'`,
      [sessionId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return { sessionId, user: row };
  }

  /** Suspend an active account and revoke every session in one transaction. */
  async suspendUser(
    userId: string,
  ): Promise<{ userId: string; suspended: boolean }> {
    return this.database.withTransaction((client) =>
      this.suspendUserInTransaction(client, userId),
    );
  }

  /** Same as [suspendUser] inside a caller-owned transaction. */
  async suspendUserInTransaction(
    client: PoolClient,
    userId: string,
  ): Promise<{ userId: string; suspended: boolean }> {
    const updated = await client.query<{ id: string }>(
      `UPDATE users
       SET status = 'suspended', updated_at = now()
       WHERE id = $1 AND status = 'active'
       RETURNING id`,
      [userId],
    );
    if ((updated.rowCount ?? 0) === 0) {
      return { userId, suspended: false };
    }
    await client.query(
      `UPDATE sessions
       SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return { userId, suspended: true };
  }

  async findUserStatus(
    userId: string,
  ): Promise<'active' | 'suspended' | 'deleted' | null> {
    const result = await this.pool.query<{
      status: 'active' | 'suspended' | 'deleted';
    }>(`SELECT status FROM users WHERE id = $1`, [userId]);
    return result.rows[0]?.status ?? null;
  }

  async updateAccount(
    userId: string,
    patch: {
      displayName?: string;
      bio?: string | null;
      locale?: 'en' | 'am';
      email?: string;
      phone?: string;
    },
  ): Promise<UserRecord> {
    try {
      return await this.database.withTransaction(async (client) => {
        const userFields: string[] = [];
        const userValues: unknown[] = [];
        if (patch.email !== undefined) {
          userValues.push(patch.email);
          userFields.push(`email = $${userValues.length}`);
        }
        if (patch.phone !== undefined) {
          userValues.push(patch.phone);
          userFields.push(`phone = $${userValues.length}`);
        }
        if (userFields.length > 0) {
          userValues.push(userId);
          await client.query(
            `UPDATE users
             SET ${userFields.join(', ')}, updated_at = now()
             WHERE id = $${userValues.length}`,
            userValues,
          );
        }

        const profileFields: string[] = [];
        const profileValues: unknown[] = [];
        if (patch.displayName !== undefined) {
          profileValues.push(patch.displayName);
          profileFields.push(`display_name = $${profileValues.length}`);
        }
        if (patch.bio !== undefined) {
          profileValues.push(patch.bio);
          profileFields.push(`bio = $${profileValues.length}`);
        }
        if (patch.locale !== undefined) {
          profileValues.push(patch.locale);
          profileFields.push(`locale = $${profileValues.length}`);
        }
        if (profileFields.length > 0) {
          profileValues.push(userId);
          await client.query(
            `UPDATE profiles
             SET ${profileFields.join(', ')}, updated_at = now()
             WHERE user_id = $${profileValues.length}`,
            profileValues,
          );
        }

        const user = await this.findUserWithClient(client, userId);
        if (!user) {
          throw new Error('Updated user could not be read back');
        }
        return user;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AccountConflictError();
      }
      throw error;
    }
  }

  private async findUserWithClient(
    client: PoolClient,
    userId: string,
  ): Promise<UserRecord | null> {
    const result = await client.query<UserRecord>(
      `SELECT ${USER_COLUMNS}
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  static newFamilyId(): string {
    return randomUUID();
  }
}
