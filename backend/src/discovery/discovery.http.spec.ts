import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../bootstrap';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { setupSwagger } from '../swagger';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import type { UserRecord } from '../auth/auth.types';
import { DiscoveryRepository } from './discovery.repository';

interface FakeSession {
  id: string;
  userId: string;
}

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

  async findActiveSessionWithUser(sessionId: string) {
    const session = this.sessions.get(sessionId);
    const user = session ? this.users.get(session.userId) : undefined;
    if (!session || !user || user.status !== 'active') {
      return null;
    }
    return { sessionId, user };
  }
}

class FakeDiscoveryRepository {
  users = new Map<
    string,
    { id: string; username: string; displayName: string; status: string }
  >();
  profiles = new Map<
    string,
    {
      userId: string;
      displayName: string;
      bio: string | null;
      avatarUrl: string | null;
      coverUrl: string | null;
    }
  >();
  blocks = new Set<string>();

  seedUser(
    id: string,
    username: string,
    displayName: string,
    status = 'active',
  ) {
    this.users.set(id, { id, username, displayName, status });
    this.profiles.set(id, {
      userId: id,
      displayName,
      bio: `${displayName} bio`,
      avatarUrl: null,
      coverUrl: null,
    });
  }

  private isBlocked(a: string, b: string): boolean {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  async search(
    currentUserId: string,
    filters: { q?: string; username?: string; displayName?: string },
    limit: number,
  ) {
    const rows: Array<{
      user_id: string;
      username: string;
      display_name: string;
      bio: string | null;
      avatar_url: string | null;
      cover_url: string | null;
    }> = [];
    for (const [id, user] of this.users.entries()) {
      if (id === currentUserId || user.status !== 'active') {
        continue;
      }
      if (this.isBlocked(currentUserId, id)) {
        continue;
      }
      const profile = this.profiles.get(id);
      if (!profile) {
        continue;
      }
      const q = filters.q?.toLowerCase();
      const usernameFilter = filters.username?.toLowerCase();
      const displayNameFilter = filters.displayName?.toLowerCase();
      const username = user.username.toLowerCase();
      const displayName = profile.displayName.toLowerCase();
      let matches = true;
      if (usernameFilter) {
        matches = matches && username.includes(usernameFilter);
      }
      if (displayNameFilter) {
        matches = matches && displayName.includes(displayNameFilter);
      }
      if (q) {
        matches = matches && (username.includes(q) || displayName.includes(q));
      }
      if (matches) {
        rows.push({
          user_id: id,
          username: user.username,
          display_name: profile.displayName,
          bio: profile.bio,
          avatar_url: profile.avatarUrl,
          cover_url: profile.coverUrl,
        });
      }
    }
    return rows.slice(0, limit);
  }

  async findUsername(userId: string): Promise<string | null> {
    return this.users.get(userId)?.username ?? null;
  }
}

describe('Discovery HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const authRepository = new FakeAuthRepository();
  const discoveryRepository = new FakeDiscoveryRepository();
  const database = { ping: jest.fn() };
  const redis = { ping: jest.fn() };
  const kafka = { ping: jest.fn() };

  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const userC = '33333333-3333-4333-8333-333333333333';
  const userHidden = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.INSTANCE_ID = 'test-instance';
    process.env.DB_PASSWORD = 'test-password';
    process.env.CORS_ORIGINS = '*';
    process.env.JWT_ACCESS_SECRET = 'test_access_secret_at_least_32_characters';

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
      .overrideProvider(DiscoveryRepository)
      .useValue(discoveryRepository)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
    tokenService = moduleRef.get(TokenService, { strict: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    authRepository.users.clear();
    authRepository.sessions.clear();
    discoveryRepository.users.clear();
    discoveryRepository.profiles.clear();
    discoveryRepository.blocks.clear();

    authRepository.addUser({ id: userA, username: 'mekdes_alemu' });
    authRepository.addUser({ id: userB, username: 'dawit_kebede' });
    authRepository.addUser({ id: userC, username: 'selam_tadesse' });
    authRepository.addUser({ id: userHidden, username: 'hidden_user' });

    discoveryRepository.seedUser(userA, 'mekdes_alemu', 'Mekdes Alemu');
    discoveryRepository.seedUser(userB, 'dawit_kebede', 'Dawit Kebede');
    discoveryRepository.seedUser(userC, 'selam_tadesse', 'Selam Tadesse');
    discoveryRepository.seedUser(
      userHidden,
      'hidden_user',
      'Hidden User',
      'suspended',
    );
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

  describe('search', () => {
    it('requires authentication', async () => {
      const response = await request(app.getHttpServer()).get(
        '/api/v1/discovery/search?q=mekdes',
      );
      expect(response.status).toBe(401);
    });

    it('requires a search query', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search')
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_ERROR');
    });

    it('searches by username', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?username=dawit')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body).toHaveLength(1);
      expect(response.body[0]).toMatchObject({
        id: userB,
        username: 'dawit_kebede',
        displayName: 'Dawit Kebede',
      });
    });

    it('searches by display name', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?displayName=Selam')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body).toHaveLength(1);
      expect(response.body[0].username).toBe('selam_tadesse');
    });

    it('searches both fields with q', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?q=kebede')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(
        response.body.map((item: { username: string }) => item.username),
      ).toEqual(['dawit_kebede']);
    });

    it('returns only basic public fields', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?q=dawit')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body[0]).toEqual({
        id: userB,
        username: 'dawit_kebede',
        displayName: 'Dawit Kebede',
        bio: 'Dawit Kebede bio',
        avatarUrl: null,
        coverUrl: null,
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

    it('excludes the current user, suspended users, and blocked users in both directions', async () => {
      discoveryRepository.blocks.add(`${userA}:${userB}`);
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?q=e')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const usernames = response.body.map(
        (item: { username: string }) => item.username,
      );
      expect(usernames).not.toContain('mekdes_alemu');
      expect(usernames).not.toContain('dawit_kebede');
      expect(usernames).not.toContain('hidden_user');
      expect(usernames).toContain('selam_tadesse');

      // Reverse block direction is also excluded.
      discoveryRepository.blocks.clear();
      discoveryRepository.blocks.add(`${userB}:${userA}`);
      const reverse = await request(app.getHttpServer())
        .get('/api/v1/discovery/search?q=e')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(
        reverse.body.map((item: { username: string }) => item.username),
      ).not.toContain('dawit_kebede');
    });
  });

  describe('QR code', () => {
    it('requires authentication', async () => {
      const response = await request(app.getHttpServer()).get(
        '/api/v1/discovery/qr/me',
      );
      expect(response.status).toBe(401);
    });

    it('returns a safe unique payload for the current user', async () => {
      const token = await tokenFor(userA);
      const response = await request(app.getHttpServer())
        .get('/api/v1/discovery/qr/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body).toEqual({
        payload: 'lemonlink://profile/mekdes_alemu',
        username: 'mekdes_alemu',
        profileUrl: '/profiles/mekdes_alemu',
      });
      const serialized = JSON.stringify(response.body);
      for (const forbidden of ['email', 'phone', 'password', 'token']) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });
});
