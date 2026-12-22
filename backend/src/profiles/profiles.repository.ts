import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../infra/database.service';
import type { ProfileRecord, PublicProfileRecord } from './profile.types';

interface DbError {
  code?: string;
  constraint?: string;
}

function dbErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null
    ? (error as DbError).code
    : undefined;
}

export class ProfileExistsError extends Error {
  constructor() {
    super('Profile already exists');
  }
}

export class ProfileUserMissingError extends Error {
  constructor() {
    super('User not found');
  }
}

const PROFILE_COLUMNS = `
  p.user_id,
  u.username,
  p.display_name,
  p.bio,
  p.avatar_url,
  p.cover_url,
  p.locale,
  p.created_at,
  p.updated_at
`;

/**
 * SQL for the Profiles module. Every query is parameterized. Public profile
 * queries never select email, phone, date of birth, password hash, role, or
 * session data.
 */
@Injectable()
export class ProfilesRepository {
  constructor(private readonly database: DatabaseService) {}

  private get pool() {
    return this.database.getPool();
  }

  async findOwnProfile(userId: string): Promise<ProfileRecord | null> {
    const result = await this.pool.query<ProfileRecord>(
      `SELECT ${PROFILE_COLUMNS}
       FROM profiles p
       JOIN users u ON u.id = p.user_id
       WHERE p.user_id = $1`,
      [userId],
    );
    return result.rows[0] ?? null;
  }

  /**
   * Public profile lookup by username. Missing, suspended, deleted, and
   * blocked profiles all return null so the API can answer 404 for each.
   */
  async findPublicProfile(
    viewerId: string,
    username: string,
  ): Promise<PublicProfileRecord | null> {
    const result = await this.pool.query<PublicProfileRecord>(
      `SELECT
         u.id AS user_id,
         u.username,
         p.display_name,
         p.bio,
         p.avatar_url,
         p.cover_url,
         EXISTS (
           SELECT 1 FROM connections c
           WHERE (c.user_low_id = $1 AND c.user_high_id = u.id)
              OR (c.user_low_id = u.id AND c.user_high_id = $1)
         ) AS is_connected
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.username = $2
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
              OR (b.blocker_id = u.id AND b.blocked_id = $1)
         )
       LIMIT 1`,
      [viewerId, username],
    );
    return result.rows[0] ?? null;
  }

  async createProfile(input: {
    userId: string;
    displayName: string;
    bio: string | null;
    locale: 'en' | 'am';
  }): Promise<ProfileRecord> {
    try {
      await this.pool.query(
        `INSERT INTO profiles (user_id, display_name, bio, locale)
         VALUES ($1, $2, $3, $4)`,
        [input.userId, input.displayName, input.bio, input.locale],
      );
    } catch (error) {
      const code = dbErrorCode(error);
      if (code === '23505') {
        throw new ProfileExistsError();
      }
      if (code === '23503') {
        throw new ProfileUserMissingError();
      }
      throw error;
    }

    const profile = await this.findOwnProfile(input.userId);
    if (!profile) {
      throw new ProfileUserMissingError();
    }
    return profile;
  }

  async updateProfile(
    userId: string,
    patch: {
      displayName?: string;
      bio?: string | null;
      locale?: 'en' | 'am';
    },
  ): Promise<ProfileRecord | null> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (patch.displayName !== undefined) {
      values.push(patch.displayName);
      fields.push(`display_name = $${values.length}`);
    }
    if (patch.bio !== undefined) {
      values.push(patch.bio);
      fields.push(`bio = $${values.length}`);
    }
    if (patch.locale !== undefined) {
      values.push(patch.locale);
      fields.push(`locale = $${values.length}`);
    }
    if (fields.length === 0) {
      return this.findOwnProfile(userId);
    }

    values.push(userId);
    const result = await this.pool.query<ProfileRecord>(
      `UPDATE profiles p
       SET ${fields.join(', ')}, updated_at = now()
       FROM users u
       WHERE p.user_id = $${values.length}
         AND u.id = p.user_id
       RETURNING ${PROFILE_COLUMNS}`,
      values,
    );
    return result.rows[0] ?? null;
  }

  async updateAvatar(
    userId: string,
    avatarUrl: string,
  ): Promise<ProfileRecord | null> {
    const result = await this.pool.query<ProfileRecord>(
      `UPDATE profiles p
       SET avatar_url = $1, updated_at = now()
       FROM users u
       WHERE p.user_id = $2
         AND u.id = p.user_id
       RETURNING ${PROFILE_COLUMNS}`,
      [avatarUrl, userId],
    );
    return result.rows[0] ?? null;
  }
}
