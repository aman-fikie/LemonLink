import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../bootstrap';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { setupSwagger } from '../swagger';
import { AccountConflictError, AuthRepository } from './auth.repository';
import type { UserRecord } from './auth.types';

interface FakeSession {
  id: string;
  userId: string;
  familyId: string;
  refreshTokenHash: string;
  expiresAt: number;
  revoked: boolean;
}

/**
 * In-memory replacement for the PostgreSQL repository. HTTP tests exercise the
 * real controller, validation pipe, guards, password hashing, JWTs, and error
 * filter without needing a database. Live database checks are run separately.
 */
class FakeAuthRepository {
  users = new Map<string, UserRecord>();
  sessions = new Map<string, FakeSession>();

  reset(): void {
    this.users.clear();
    this.sessions.clear();
  }

  private findSessionByHash(hash: string): FakeSession | undefined {
    return [...this.sessions.values()].find(
      (session) => session.refreshTokenHash === hash,
    );
  }

  private clone(user: UserRecord): UserRecord {
    return { ...user };
  }

  async findUserByIdentifier(identifier: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) {
      if (
        user.username === identifier ||
        (user.email !== null &&
          user.email.toLowerCase() === identifier.toLowerCase()) ||
        user.phone === identifier
      ) {
        return this.clone(user);
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    return user ? this.clone(user) : null;
  }

  private assertUnique(
    username: string,
    email: string | null,
    phone: string | null,
    exceptUserId?: string,
  ): void {
    for (const user of this.users.values()) {
      if (user.id === exceptUserId) {
        continue;
      }
      if (
        user.username === username ||
        (email !== null &&
          user.email !== null &&
          user.email.toLowerCase() === email.toLowerCase()) ||
        (phone !== null && user.phone === phone)
      ) {
        throw new AccountConflictError();
      }
    }
  }

  async createAccountWithSession(
    input: Parameters<AuthRepository['createAccountWithSession']>[0],
  ): Promise<{ sessionId: string; user: UserRecord }> {
    this.assertUnique(input.username, input.email, input.phone);
    const id = randomUUID();
    const user: UserRecord = {
      id,
      username: input.username,
      email: input.email,
      phone: input.phone,
      password_hash: input.passwordHash,
      date_of_birth: input.dateOfBirth,
      role: input.role,
      status: 'active',
      display_name: input.displayName,
      bio: null,
      locale: input.locale,
      created_at: new Date(),
    };
    this.users.set(id, user);
    const sessionId = randomUUID();
    this.sessions.set(sessionId, {
      id: sessionId,
      userId: id,
      familyId: input.familyId,
      refreshTokenHash: input.refreshTokenHash,
      expiresAt: Date.now() + input.refreshTtlSeconds * 1000,
      revoked: false,
    });
    return { sessionId, user: this.clone(user) };
  }

  async createSession(
    input: Parameters<AuthRepository['createSession']>[0],
  ): Promise<string> {
    const sessionId = randomUUID();
    this.sessions.set(sessionId, {
      id: sessionId,
      userId: input.userId,
      familyId: input.familyId,
      refreshTokenHash: input.refreshTokenHash,
      expiresAt: Date.now() + input.refreshTtlSeconds * 1000,
      revoked: false,
    });
    return sessionId;
  }

  async rotateRefreshToken(
    input: Parameters<AuthRepository['rotateRefreshToken']>[0],
  ): Promise<Awaited<ReturnType<AuthRepository['rotateRefreshToken']>>> {
    const session = this.findSessionByHash(input.oldHash);
    if (!session) {
      return { kind: 'invalid' };
    }
    if (session.revoked) {
      for (const other of this.sessions.values()) {
        if (other.familyId === session.familyId) {
          other.revoked = true;
        }
      }
      return { kind: 'reuse' };
    }
    if (session.expiresAt <= Date.now()) {
      session.revoked = true;
      return { kind: 'invalid' };
    }
    const user = this.users.get(session.userId);
    if (!user || user.status !== 'active') {
      session.revoked = true;
      return user ? { kind: 'inactive' } : { kind: 'invalid' };
    }

    session.revoked = true;
    const newId = randomUUID();
    this.sessions.set(newId, {
      id: newId,
      userId: session.userId,
      familyId: session.familyId,
      refreshTokenHash: input.newHash,
      expiresAt: Date.now() + input.refreshTtlSeconds * 1000,
      revoked: false,
    });
    return { kind: 'ok', sessionId: newId, user: this.clone(user) };
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session && session.userId === userId) {
      session.revoked = true;
    }
  }

  async revokeAllSessions(userId: string): Promise<number> {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.userId === userId && !session.revoked) {
        session.revoked = true;
        count += 1;
      }
    }
    return count;
  }

  async findActiveSessionWithUser(
    sessionId: string,
  ): Promise<{ sessionId: string; user: UserRecord } | null> {
    const session = this.sessions.get(sessionId);
    if (!session || session.revoked || session.expiresAt <= Date.now()) {
      return null;
    }
    const user = this.users.get(session.userId);
    if (!user || user.status !== 'active') {
      return null;
    }
    return { sessionId, user: this.clone(user) };
  }

  async updateAccount(
    userId: string,
    patch: Parameters<AuthRepository['updateAccount']>[1],
  ): Promise<UserRecord> {
    const user = this.users.get(userId);
    if (!user) {
      throw new Error('User not found');
    }
    this.assertUnique(
      user.username,
      patch.email ?? user.email,
      patch.phone ?? user.phone,
      userId,
    );
    if (patch.email !== undefined) {
      user.email = patch.email;
    }
    if (patch.phone !== undefined) {
      user.phone = patch.phone;
    }
    if (patch.displayName !== undefined) {
      user.display_name = patch.displayName;
    }
    if (patch.bio !== undefined) {
      user.bio = patch.bio;
    }
    if (patch.locale !== undefined) {
      user.locale = patch.locale;
    }
    return this.clone(user);
  }
}

const PASSWORD = 'correct horse battery staple';

function yearsAgo(years: number): string {
  const now = new Date();
  const date = new Date(
    Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()),
  );
  return date.toISOString().slice(0, 10);
}

function validRegistration(overrides: Record<string, unknown> = {}) {
  return {
    username: 'abebe_addis',
    email: 'Abebe@Example.com',
    password: PASSWORD,
    dateOfBirth: '2000-05-20',
    displayName: 'Abebe Bikila',
    ...overrides,
  };
}

describe('Authentication HTTP endpoints', () => {
  let app: INestApplication;
  const repository = new FakeAuthRepository();
  const database = { ping: jest.fn() };
  const redis = { ping: jest.fn() };
  const kafka = { ping: jest.fn() };
  const accessSecret = 'test_access_secret_at_least_32_characters';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.INSTANCE_ID = 'test-instance';
    process.env.DB_PASSWORD = 'test-password';
    process.env.CORS_ORIGINS = '*';
    process.env.JWT_ACCESS_SECRET = accessSecret;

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
      .useValue(repository)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    repository.reset();
    database.ping.mockResolvedValue(undefined);
  });

  function register(overrides: Record<string, unknown> = {}) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send(validRegistration(overrides));
  }

  describe('registration', () => {
    it('creates an account and returns a user and tokens', async () => {
      const response = await register();

      expect(response.status).toBe(201);
      expect(response.body.user).toMatchObject({
        username: 'abebe_addis',
        email: 'abebe@example.com',
        phone: null,
        displayName: 'Abebe Bikila',
        locale: 'en',
        role: 'user',
        status: 'active',
        ageBand: '18+',
      });
      expect(response.body.user.password_hash).toBeUndefined();
      expect(response.body.user.passwordHash).toBeUndefined();
      expect(response.body.user.dateOfBirth).toBeUndefined();
      expect(response.body.tokens).toMatchObject({
        tokenType: 'Bearer',
        expiresIn: 900,
      });
      expect(typeof response.body.tokens.accessToken).toBe('string');
      expect(typeof response.body.tokens.refreshToken).toBe('string');

      // Only an Argon2id hash is stored, never the plain password.
      const stored = [...repository.users.values()][0];
      expect(stored.password_hash.startsWith('$argon2id$')).toBe(true);
      expect(stored.password_hash).not.toContain(PASSWORD);
    });

    it('prevents duplicate username, email, or phone accounts', async () => {
      await register().expect(201);

      const duplicateUsername = await register({
        email: 'other@example.com',
      });
      expect(duplicateUsername.status).toBe(409);
      expect(duplicateUsername.body).toMatchObject({
        code: 'ACCOUNT_EXISTS',
        message: 'An account with these details already exists',
      });
      expect(JSON.stringify(duplicateUsername.body)).not.toContain(
        'abebe_addis',
      );

      const duplicateEmail = await register({
        username: 'other_user',
        email: 'ABEBE@example.com',
      });
      expect(duplicateEmail.status).toBe(409);
      expect(duplicateEmail.body.code).toBe('ACCOUNT_EXISTS');

      await register({
        username: 'phone_user',
        email: undefined,
        phone: '+251 911 234 567',
      }).expect(201);
      const duplicatePhone = await register({
        username: 'another_user',
        email: 'third@example.com',
        phone: '+251911234567',
      });
      expect(duplicatePhone.status).toBe(409);
      expect(duplicatePhone.body.code).toBe('ACCOUNT_EXISTS');
    });

    it('rejects users under 13 with AGE_RESTRICTED', async () => {
      const response = await register({ dateOfBirth: yearsAgo(12) });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        code: 'AGE_RESTRICTED',
        message: 'You must be at least 13 years old to use LEMONLINK',
      });
      expect(repository.users.size).toBe(0);
    });

    it('accepts a user exactly 13 today', async () => {
      const response = await register({ dateOfBirth: yearsAgo(13) });
      expect(response.status).toBe(201);
      expect(response.body.user.ageBand).toBe('13-17');
    });

    it('rejects missing contact, invalid date, weak password, and unknown fields', async () => {
      const noContact = await register({ email: undefined });
      expect(noContact.status).toBe(400);
      expect(noContact.body.code).toBe('VALIDATION_ERROR');

      const badDate = await register({ dateOfBirth: '2020-02-30' });
      expect(badDate.status).toBe(400);
      expect(badDate.body.code).toBe('VALIDATION_ERROR');

      const futureDate = await register({ dateOfBirth: '2999-01-01' });
      expect(futureDate.status).toBe(400);
      expect(futureDate.body.code).toBe('VALIDATION_ERROR');

      const weak = await register({ password: 'password123' });
      expect(weak.status).toBe(400);
      expect(weak.body.code).toBe('WEAK_PASSWORD');

      const unknownField = await register({ role: 'moderator' });
      expect(unknownField.status).toBe(400);
      expect(unknownField.body.code).toBe('VALIDATION_ERROR');
      expect(unknownField.body.details).toEqual(
        expect.arrayContaining(['property role should not exist']),
      );

      const badUsername = await register({ username: 'a' });
      expect(badUsername.status).toBe(400);
      expect(badUsername.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('login', () => {
    beforeEach(async () => {
      await register().expect(201);
    });

    it('logs in with username, email, or phone', async () => {
      const byUsername = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'abebe_addis', password: PASSWORD });
      expect(byUsername.status).toBe(200);
      expect(byUsername.body.user.username).toBe('abebe_addis');

      const byEmail = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'ABEBE@example.com', password: PASSWORD });
      expect(byEmail.status).toBe(200);

      await register({
        username: 'phone_user',
        email: undefined,
        phone: '+251911234567',
      }).expect(201);
      const byPhone = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: '+251 911 234 567', password: PASSWORD });
      expect(byPhone.status).toBe(200);
      expect(byPhone.body.user.username).toBe('phone_user');
    });

    it('returns the same 401 response for wrong password and unknown account', async () => {
      const wrongPassword = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'abebe_addis', password: 'wrong password' });
      const unknownUser = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'nobody_here', password: PASSWORD });

      expect(wrongPassword.status).toBe(401);
      expect(unknownUser.status).toBe(401);
      expect(wrongPassword.body.code).toBe('INVALID_CREDENTIALS');
      expect(unknownUser.body.code).toBe('INVALID_CREDENTIALS');
      expect(wrongPassword.body.message).toBe(unknownUser.body.message);
    });

    it('rejects suspended accounts after a correct password', async () => {
      const stored = [...repository.users.values()][0];
      stored.status = 'suspended';

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'abebe_addis', password: PASSWORD });

      expect(response.status).toBe(403);
      expect(response.body.code).toBe('ACCOUNT_INACTIVE');
    });
  });

  describe('protected endpoints and account updates', () => {
    let accessToken: string;

    beforeEach(async () => {
      const response = await register().expect(201);
      accessToken = response.body.tokens.accessToken;
    });

    it('requires a valid Bearer token for /auth/me', async () => {
      const missing = await request(app.getHttpServer()).get('/api/v1/auth/me');
      expect(missing.status).toBe(401);
      expect(missing.body.code).toBe('UNAUTHORIZED');

      const malformed = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not-a-jwt');
      expect(malformed.status).toBe(401);
      expect(malformed.body.code).toBe('INVALID_TOKEN');

      const ok = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({
        username: 'abebe_addis',
        email: 'abebe@example.com',
      });
    });

    it('rejects an expired access token with TOKEN_EXPIRED', async () => {
      const expired = jwt.sign(
        {
          sub: [...repository.users.values()][0].id,
          sid: [...repository.sessions.values()][0].id,
          role: 'user',
        },
        accessSecret,
        { algorithm: 'HS256', expiresIn: -10 },
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expired}`);
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('TOKEN_EXPIRED');
    });

    it('updates display name, bio, locale, email, and phone', async () => {
      const response = await request(app.getHttpServer())
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          displayName: 'Abebe B.',
          bio: '  Sharing culture  ',
          locale: 'am',
          phone: '+251 911 000 000',
        });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        displayName: 'Abebe B.',
        bio: 'Sharing culture',
        locale: 'am',
        phone: '+251911000000',
        email: 'abebe@example.com',
      });
    });

    it('rejects invalid account updates', async () => {
      const badLocale = await request(app.getHttpServer())
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ locale: 'fr' });
      expect(badLocale.status).toBe(400);
      expect(badLocale.body.code).toBe('VALIDATION_ERROR');

      const badEmail = await request(app.getHttpServer())
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ email: 'not-an-email' });
      expect(badEmail.status).toBe(400);

      const unknownField = await request(app.getHttpServer())
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ role: 'moderator' });
      expect(unknownField.status).toBe(400);

      const unauthenticated = await request(app.getHttpServer())
        .patch('/api/v1/auth/me')
        .send({ displayName: 'Nobody' });
      expect(unauthenticated.status).toBe(401);
    });
  });

  describe('refresh tokens and logout', () => {
    it('rotates refresh tokens and detects reuse of an old token', async () => {
      const registered = await register().expect(201);
      const oldRefresh: string = registered.body.tokens.refreshToken;
      const oldAccess: string = registered.body.tokens.accessToken;

      const refreshed = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.tokens.refreshToken).not.toBe(oldRefresh);
      expect(refreshed.body.tokens.accessToken).not.toBe(oldAccess);

      // The old access token belonged to the rotated (revoked) session.
      const oldAccessAfterRotate = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${oldAccess}`);
      expect(oldAccessAfterRotate.status).toBe(401);
      expect(oldAccessAfterRotate.body.code).toBe('SESSION_REVOKED');

      // The new access token works.
      const newAccess = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${refreshed.body.tokens.accessToken}`);
      expect(newAccess.status).toBe(200);

      // Reusing the old refresh token revokes the whole family.
      const reused = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh });
      expect(reused.status).toBe(401);
      expect(reused.body.code).toBe('REFRESH_TOKEN_REUSED');

      const afterFamilyRevoke = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: refreshed.body.tokens.refreshToken });
      expect(afterFamilyRevoke.status).toBe(401);
    });

    it('rejects an unknown refresh token', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: 'unknown-token' });
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('REFRESH_TOKEN_INVALID');
    });

    it('logout revokes the current session and invalidates its tokens', async () => {
      const registered = await register().expect(201);
      const { accessToken, refreshToken } = registered.body.tokens;

      const logout = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(logout.status).toBe(200);
      expect(logout.body).toEqual({ success: true });

      const me = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(me.status).toBe(401);
      expect(me.body.code).toBe('SESSION_REVOKED');

      const refresh = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken });
      expect(refresh.status).toBe(401);
    });

    it('logout-all revokes every session of the user', async () => {
      const registered = await register().expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'abebe_addis', password: PASSWORD })
        .expect(200);

      const firstToken: string = registered.body.tokens.accessToken;
      const secondToken: string = login.body.tokens.accessToken;

      const logoutAll = await request(app.getHttpServer())
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${firstToken}`);
      expect(logoutAll.status).toBe(200);
      expect(logoutAll.body).toEqual({ success: true, revokedSessions: 2 });

      for (const token of [firstToken, secondToken]) {
        const me = await request(app.getHttpServer())
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${token}`);
        expect(me.status).toBe(401);
      }
    });
  });
});
