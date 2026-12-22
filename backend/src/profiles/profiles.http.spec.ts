import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { configureApp } from '../bootstrap';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { setupSwagger } from '../swagger';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import type { UserRecord } from '../auth/auth.types';
import type { ProfileRecord, PublicProfileRecord } from './profile.types';
import { ProfileExistsError, ProfilesRepository } from './profiles.repository';

interface FakeSession {
  id: string;
  userId: string;
}

/** Minimal auth repository: only session lookup is used by the guard here. */
class FakeAuthRepository {
  users = new Map<string, UserRecord>();
  sessions = new Map<string, FakeSession>();

  addUser(overrides: Partial<UserRecord> & { id: string; username: string }) {
    const user: UserRecord = {
      email: `${overrides.username}@example.com`,
      phone: null,
      password_hash: '$argon2id$secret-hash',
      date_of_birth: '2000-01-01',
      role: 'user',
      status: 'active',
      display_name: overrides.username,
      bio: null,
      locale: 'en',
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      ...overrides,
    };
    this.users.set(user.id, user);
    return user;
  }

  async findActiveSessionWithUser(
    sessionId: string,
  ): Promise<{ sessionId: string; user: UserRecord } | null> {
    const session = this.sessions.get(sessionId);
    const user = session ? this.users.get(session.userId) : undefined;
    if (!session || !user || user.status !== 'active') {
      return null;
    }
    return { sessionId, user };
  }
}

/** In-memory profiles repository with symmetric block rules. */
class FakeProfilesRepository {
  profiles = new Map<string, ProfileRecord>();
  blocks = new Set<string>();
  connections = new Set<string>();
  hiddenUsers = new Set<string>();

  reset(): void {
    this.profiles.clear();
    this.blocks.clear();
    this.connections.clear();
    this.hiddenUsers.clear();
  }

  seedProfile(
    userId: string,
    username: string,
    overrides: Partial<ProfileRecord> = {},
  ): ProfileRecord {
    const now = new Date('2026-01-02T00:00:00.000Z');
    const record: ProfileRecord = {
      user_id: userId,
      username,
      display_name: username,
      bio: null,
      avatar_url: null,
      cover_url: null,
      locale: 'en',
      created_at: now,
      updated_at: now,
      ...overrides,
    };
    this.profiles.set(userId, record);
    return { ...record };
  }

  private isBlocked(a: string, b: string): boolean {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  async findOwnProfile(userId: string): Promise<ProfileRecord | null> {
    const profile = this.profiles.get(userId);
    return profile ? { ...profile } : null;
  }

  async findPublicProfile(
    viewerId: string,
    username: string,
  ): Promise<PublicProfileRecord | null> {
    const profile = [...this.profiles.values()].find(
      (candidate) => candidate.username === username,
    );
    if (
      !profile ||
      this.hiddenUsers.has(profile.user_id) ||
      this.isBlocked(viewerId, profile.user_id)
    ) {
      return null;
    }
    const [low, high] =
      viewerId < profile.user_id
        ? [viewerId, profile.user_id]
        : [profile.user_id, viewerId];
    return {
      user_id: profile.user_id,
      username: profile.username,
      display_name: profile.display_name,
      bio: profile.bio,
      avatar_url: profile.avatar_url,
      cover_url: profile.cover_url,
      is_connected: this.connections.has(`${low}:${high}`),
    };
  }

  async createProfile(input: {
    userId: string;
    displayName: string;
    bio: string | null;
    locale: 'en' | 'am';
  }): Promise<ProfileRecord> {
    if (this.profiles.has(input.userId)) {
      throw new ProfileExistsError();
    }
    const now = new Date();
    const record: ProfileRecord = {
      user_id: input.userId,
      username: this.usernameFor(input.userId),
      display_name: input.displayName,
      bio: input.bio,
      avatar_url: null,
      cover_url: null,
      locale: input.locale,
      created_at: now,
      updated_at: now,
    };
    this.profiles.set(input.userId, record);
    return { ...record };
  }

  private usernames = new Map<string, string>();

  setUsername(userId: string, username: string): void {
    this.usernames.set(userId, username);
  }

  private usernameFor(userId: string): string {
    return this.usernames.get(userId) ?? userId;
  }

  async updateProfile(
    userId: string,
    patch: {
      displayName?: string;
      bio?: string | null;
      locale?: 'en' | 'am';
    },
  ): Promise<ProfileRecord | null> {
    const profile = this.profiles.get(userId);
    if (!profile) {
      return null;
    }
    if (patch.displayName !== undefined) {
      profile.display_name = patch.displayName;
    }
    if (patch.bio !== undefined) {
      profile.bio = patch.bio;
    }
    if (patch.locale !== undefined) {
      profile.locale = patch.locale;
    }
    profile.updated_at = new Date('2026-01-03T00:00:00.000Z');
    return { ...profile };
  }

  async updateAvatar(
    userId: string,
    avatarUrl: string,
  ): Promise<ProfileRecord | null> {
    const profile = this.profiles.get(userId);
    if (!profile) {
      return null;
    }
    profile.avatar_url = avatarUrl;
    profile.updated_at = new Date('2026-01-03T00:00:00.000Z');
    return { ...profile };
  }
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('Profile HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const mediaDir = mkdtempSync(join(tmpdir(), 'lemonlink-media-test-'));
  const authRepository = new FakeAuthRepository();
  const profilesRepository = new FakeProfilesRepository();
  const database = { ping: jest.fn() };
  const redis = { ping: jest.fn() };
  const kafka = { ping: jest.fn() };

  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const userC = '33333333-3333-4333-8333-333333333333';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.INSTANCE_ID = 'test-instance';
    process.env.DB_PASSWORD = 'test-password';
    process.env.CORS_ORIGINS = '*';
    process.env.JWT_ACCESS_SECRET = 'test_access_secret_at_least_32_characters';
    process.env.MEDIA_DIR = mediaDir;

    const { AppModule } = await import('../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useValue(database)
      .overrideProvider(RedisService)
      .useValue(redis)
      .overrideProvider(KafkaService)
      .useValue(kafka)
      .overrideProvider(AuthRepository)
      .useValue(authRepository)
      .overrideProvider(ProfilesRepository)
      .useValue(profilesRepository)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
    tokenService = moduleRef.get(TokenService, { strict: false });
  });

  afterAll(async () => {
    await app.close();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    profilesRepository.reset();
    profilesRepository.setUsername(userA, 'mekdes_alemu');
    profilesRepository.setUsername(userB, 'dawit_kebede');
    profilesRepository.setUsername(userC, 'selam_tadesse');
    authRepository.users.clear();
    authRepository.sessions.clear();

    authRepository.addUser({ id: userA, username: 'mekdes_alemu' });
    authRepository.addUser({ id: userB, username: 'dawit_kebede' });
    authRepository.addUser({ id: userC, username: 'selam_tadesse' });

    profilesRepository.seedProfile(userA, 'mekdes_alemu', {
      display_name: 'Mekdes Alemu',
      bio: 'Sharing culture, one lemon at a time.',
      locale: 'am',
    });
    profilesRepository.seedProfile(userB, 'dawit_kebede', {
      display_name: 'Dawit Kebede',
      bio: 'Coffee and community.',
    });
  });

  async function tokenFor(userId: string): Promise<string> {
    const sessionId = randomUUID();
    authRepository.sessions.set(sessionId, { id: sessionId, userId });
    return tokenService.signAccessToken({
      sub: userId,
      sid: sessionId,
      role: 'user',
    });
  }

  describe('own profile', () => {
    it('requires authentication', async () => {
      const response = await request(app.getHttpServer()).get(
        '/api/v1/profiles/me',
      );
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHORIZED');
    });

    it('returns the current user profile without private account fields', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body).toMatchObject({
        id: userA,
        username: 'mekdes_alemu',
        displayName: 'Mekdes Alemu',
        bio: 'Sharing culture, one lemon at a time.',
        avatarUrl: null,
        coverUrl: null,
        locale: 'am',
      });
      const serialized = JSON.stringify(response.body);
      for (const forbidden of [
        'email',
        'phone',
        'password',
        'password_hash',
        'dateOfBirth',
        'date_of_birth',
        'passions',
        'role',
        'status',
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });

    it('creates a profile when missing and rejects duplicates', async () => {
      profilesRepository.profiles.delete(userB);
      const token = await tokenFor(userB);

      const created = await request(app.getHttpServer())
        .post('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({
          displayName: 'Dawit K.',
          bio: '  New profile bio  ',
          locale: 'en',
        });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        username: 'dawit_kebede',
        displayName: 'Dawit K.',
        bio: 'New profile bio',
        locale: 'en',
      });
      expect(profilesRepository.profiles.has(userB)).toBe(true);

      const duplicate = await request(app.getHttpServer())
        .post('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ displayName: 'Again' });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.code).toBe('PROFILE_EXISTS');

      const invalid = await request(app.getHttpServer())
        .post('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ displayName: '' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.code).toBe('VALIDATION_ERROR');
    });

    it('updates only the authenticated user profile', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ displayName: 'Mekdes A.', bio: '  Updated bio  ' });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: userA,
        displayName: 'Mekdes A.',
        bio: 'Updated bio',
      });
      // User B is unchanged.
      const other = await request(app.getHttpServer())
        .get('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${await tokenFor(userB)}`)
        .expect(200);
      expect(other.body.displayName).toBe('Dawit Kebede');

      // Clearing the bio works.
      const cleared = await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ bio: '   ' });
      expect(cleared.status).toBe(200);
      expect(cleared.body.bio).toBeNull();
    });

    it('rejects attempts to modify another profile through the body or missing auth', async () => {
      const token = await tokenFor(userA);

      const targetInBody = await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ userId: userB, displayName: 'Hacked' });
      expect(targetInBody.status).toBe(400);
      expect(targetInBody.body.code).toBe('VALIDATION_ERROR');
      expect(profilesRepository.profiles.get(userB)?.display_name).toBe(
        'Dawit Kebede',
      );

      const unknownField = await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ email: 'leak@example.com' });
      expect(unknownField.status).toBe(400);

      const invalidLocale = await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ locale: 'fr' });
      expect(invalidLocale.status).toBe(400);

      await request(app.getHttpServer())
        .patch('/api/v1/profiles/me')
        .send({ displayName: 'No Auth' })
        .expect(401);
    });
  });

  describe('public profiles and blocking', () => {
    it('returns basic public profile fields only', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body).toEqual({
        id: userB,
        username: 'dawit_kebede',
        displayName: 'Dawit Kebede',
        bio: 'Coffee and community.',
        avatarUrl: null,
        coverUrl: null,
        isConnected: false,
        canMessage: false,
      });
      const serialized = JSON.stringify(response.body);
      for (const forbidden of [
        'email',
        'phone',
        'password',
        'dateOfBirth',
        'locale',
        'role',
        'status',
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });

    it('reports connection and messaging eligibility only for connected users', async () => {
      const token = await tokenFor(userA);
      const [low, high] = userA < userB ? [userA, userB] : [userB, userA];
      profilesRepository.connections.add(`${low}:${high}`);
      const connected = await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(connected.body.isConnected).toBe(true);
      expect(connected.body.canMessage).toBe(true);

      // A block hides the profile entirely, even when a stale connection row exists.
      profilesRepository.blocks.add(`${userA}:${userB}`);
      const blocked = await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
      expect(blocked.body.code).toBe('PROFILE_NOT_FOUND');
    });

    it('requires authentication and hides unknown or inactive profiles', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .expect(401);

      const token = await tokenFor(userA);
      const missing = await request(app.getHttpServer())
        .get('/api/v1/profiles/nobody_here')
        .set('Authorization', `Bearer ${token}`);
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('PROFILE_NOT_FOUND');

      profilesRepository.hiddenUsers.add(userB);
      const hidden = await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .set('Authorization', `Bearer ${token}`);
      expect(hidden.status).toBe(404);
      expect(hidden.body.code).toBe('PROFILE_NOT_FOUND');
    });

    it('hides the blocker profile from the blocked user and hides both directions', async () => {
      const tokenB = await tokenFor(userB);
      const tokenA = await tokenFor(userA);
      const tokenC = await tokenFor(userC);

      // A blocks B (blocker_id = A, blocked_id = B).
      profilesRepository.blocks.add(`${userA}:${userB}`);

      const blockedView = await request(app.getHttpServer())
        .get('/api/v1/profiles/mekdes_alemu')
        .set('Authorization', `Bearer ${tokenB}`);
      expect(blockedView.status).toBe(404);
      expect(blockedView.body.code).toBe('PROFILE_NOT_FOUND');

      // Full blocking: the blocker also cannot see the blocked profile.
      const reverseView = await request(app.getHttpServer())
        .get('/api/v1/profiles/dawit_kebede')
        .set('Authorization', `Bearer ${tokenA}`);
      expect(reverseView.status).toBe(404);

      // A third user can still view A.
      const thirdView = await request(app.getHttpServer())
        .get('/api/v1/profiles/mekdes_alemu')
        .set('Authorization', `Bearer ${tokenC}`);
      expect(thirdView.status).toBe(200);

      // The owner can still read their own profile while blocked.
      const ownView = await request(app.getHttpServer())
        .get('/api/v1/profiles/me')
        .set('Authorization', `Bearer ${tokenA}`);
      expect(ownView.status).toBe(200);

      // Removing the block restores visibility.
      profilesRepository.blocks.clear();
      await request(app.getHttpServer())
        .get('/api/v1/profiles/mekdes_alemu')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
    });
  });

  describe('avatar upload', () => {
    it('stores a valid PNG, serves it, and replaces the old file', async () => {
      const token = await tokenFor(userA);

      const first = await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .set('Authorization', `Bearer ${token}`)
        .attach('avatar', PNG_BYTES, {
          filename: 'avatar.png',
          contentType: 'image/png',
        });
      expect(first.status).toBe(200);
      expect(first.body.avatarUrl).toMatch(
        /^\/media\/avatars\/[a-f0-9-]+\.png$/,
      );
      const firstUrl: string = first.body.avatarUrl;
      const firstFile = firstUrl.split('/').pop() as string;
      expect(readdirSync(join(mediaDir, 'avatars'))).toContain(firstFile);

      const served = await request(app.getHttpServer()).get(firstUrl);
      expect(served.status).toBe(200);
      expect(served.headers['content-type']).toContain('image/png');

      const second = await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .set('Authorization', `Bearer ${token}`)
        .attach('avatar', PNG_BYTES, {
          filename: 'new.png',
          contentType: 'image/png',
        });
      expect(second.status).toBe(200);
      expect(second.body.avatarUrl).not.toBe(firstUrl);
      const files = readdirSync(join(mediaDir, 'avatars'));
      expect(files).not.toContain(firstFile);
      expect(files).toHaveLength(1);
    });

    it('rejects missing files, non-images, and oversized uploads', async () => {
      const token = await tokenFor(userA);

      const missing = await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .set('Authorization', `Bearer ${token}`);
      expect(missing.status).toBe(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');

      const notImage = await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .set('Authorization', `Bearer ${token}`)
        .attach('avatar', Buffer.from('this is not an image'), {
          filename: 'fake.png',
          contentType: 'image/png',
        });
      expect(notImage.status).toBe(400);
      expect(notImage.body.code).toBe('INVALID_MEDIA_TYPE');

      const big = Buffer.concat([
        PNG_BYTES,
        Buffer.alloc(2 * 1024 * 1024 + 10, 1),
      ]);
      const oversized = await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .set('Authorization', `Bearer ${token}`)
        .attach('avatar', big, {
          filename: 'big.png',
          contentType: 'image/png',
        });
      expect(oversized.status).toBe(413);

      await request(app.getHttpServer())
        .post('/api/v1/profiles/me/avatar')
        .attach('avatar', PNG_BYTES, {
          filename: 'avatar.png',
          contentType: 'image/png',
        })
        .expect(401);
    });
  });
});
