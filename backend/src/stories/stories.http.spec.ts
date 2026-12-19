import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type supertest from 'supertest';
import { configureApp } from '../bootstrap';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { setupSwagger } from '../swagger';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import type { UserRecord } from '../auth/auth.types';
import { OutboxService } from '../events/outbox.service';
import type { OutboxEnvelope } from '../events/events.constants';
import { StoriesRepository } from './stories.repository';
import { StoriesCleanupService } from './stories-cleanup.service';
import type { StoryRecord, StoryWithAuthorRecord } from './stories.types';

interface FakeSession {
  id: string;
  userId: string;
}

interface FakeUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: string;
  dateOfBirth?: string;
}

interface FakeEvent {
  eventType: string;
  topic: string;
  eventKey: string;
  producer: string;
  envelope: OutboxEnvelope;
}

class FakeStore {
  users = new Map<string, FakeUser>();
  stories = new Map<string, StoryRecord>();
  blocks = new Set<string>();
  connections = new Set<string>();
  events: FakeEvent[] = [];
  clock = Date.now();

  now(): Date {
    return new Date(this.clock);
  }

  advanceHours(hours: number): void {
    this.clock += hours * 60 * 60 * 1000;
  }

  seedUser(user: FakeUser): void {
    this.users.set(user.id, user);
  }

  connected(a: string, b: string): boolean {
    return this.connections.has(pairKey(a, b));
  }

  connect(a: string, b: string): void {
    this.connections.add(pairKey(a, b));
  }

  block(blockerId: string, blockedId: string): void {
    this.blocks.add(`${blockerId}:${blockedId}`);
  }

  isBlocked(a: string, b: string): boolean {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  snapshot(): { stories: Map<string, StoryRecord>; eventCount: number } {
    return {
      stories: new Map(
        [...this.stories.entries()].map(([key, value]) => [key, { ...value }]),
      ),
      eventCount: this.events.length,
    };
  }

  restore(snapshot: {
    stories: Map<string, StoryRecord>;
    eventCount: number;
  }): void {
    this.stories = snapshot.stories;
    this.events = this.events.slice(0, snapshot.eventCount);
  }
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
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

class FakeStoriesRepository {
  constructor(private readonly store: FakeStore) {}

  private joined(story: StoryRecord): StoryWithAuthorRecord | null {
    const author = this.store.users.get(story.author_id);
    if (!author) {
      return null;
    }
    return {
      ...story,
      author_username: author.username,
      author_display_name: author.displayName,
      author_avatar_url: author.avatarUrl,
    };
  }

  private isExpired(story: StoryRecord): boolean {
    return new Date(story.expires_at).getTime() <= this.store.clock;
  }

  private canView(viewerId: string, story: StoryRecord): boolean {
    if (story.deleted_at || this.isExpired(story)) {
      return false;
    }
    const author = this.store.users.get(story.author_id);
    if (!author || author.status !== 'active') {
      return false;
    }
    if (
      viewerId !== story.author_id &&
      this.store.isBlocked(viewerId, story.author_id)
    ) {
      return false;
    }
    if (story.author_id === viewerId || story.visibility === 'public') {
      return true;
    }
    return this.store.connected(story.author_id, viewerId);
  }

  async findActiveUser(_client: unknown, userId: string) {
    const user = this.store.users.get(userId);
    if (!user || user.status !== 'active') {
      return null;
    }
    return {
      id: user.id,
      username: user.username,
      display_name: user.displayName,
      avatar_url: user.avatarUrl,
      date_of_birth: user.dateOfBirth ?? '2000-01-01',
    };
  }

  async isBlocked(_client: unknown, a: string, b: string): Promise<boolean> {
    return this.store.isBlocked(a, b);
  }

  async insertStory(
    _client: unknown,
    input: {
      authorId: string;
      caption: string | null;
      mediaUrl: string | null;
      visibility: 'public' | 'connections';
    },
  ): Promise<StoryRecord> {
    const createdAt = this.store.now();
    // Advance the fake clock so stories created in sequence have distinct times.
    this.store.clock += 1000;
    const record: StoryRecord = {
      id: randomUUID(),
      author_id: input.authorId,
      caption: input.caption,
      media_url: input.mediaUrl,
      visibility: input.visibility,
      created_at: createdAt,
      expires_at: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000),
      deleted_at: null,
    };
    this.store.stories.set(record.id, record);
    return { ...record };
  }

  async findVisibleStoryById(
    _client: unknown,
    storyId: string,
    viewerId: string,
  ): Promise<StoryWithAuthorRecord | null> {
    const story = this.store.stories.get(storyId);
    if (!story || !this.canView(viewerId, story)) {
      return null;
    }
    return this.joined(story);
  }

  async listVisibleStories(viewerId: string): Promise<StoryWithAuthorRecord[]> {
    return [...this.store.stories.values()]
      .filter((story) => this.canView(viewerId, story))
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        if (diff !== 0) {
          return diff;
        }
        return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
      })
      .map((story) => this.joined(story))
      .filter((story): story is StoryWithAuthorRecord => story !== null);
  }

  async softDeleteStory(
    _client: unknown,
    storyId: string,
    authorId: string,
  ): Promise<boolean> {
    const story = this.store.stories.get(storyId);
    if (
      !story ||
      story.author_id !== authorId ||
      story.deleted_at ||
      this.isExpired(story)
    ) {
      return false;
    }
    story.deleted_at = this.store.now();
    return true;
  }

  async listExpiredStories(limit: number): Promise<StoryRecord[]> {
    return [...this.store.stories.values()]
      .filter((story) => !story.deleted_at && this.isExpired(story))
      .sort((a, b) => {
        const diff =
          new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime();
        if (diff !== 0) {
          return diff;
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, limit)
      .map((story) => ({ ...story }));
  }

  async lockExpiredStory(
    _client: unknown,
    storyId: string,
  ): Promise<StoryRecord | null> {
    const story = this.store.stories.get(storyId);
    if (!story || story.deleted_at || !this.isExpired(story)) {
      return null;
    }
    return { ...story };
  }

  async markStoryExpired(_client: unknown, storyId: string): Promise<boolean> {
    const story = this.store.stories.get(storyId);
    if (!story || story.deleted_at) {
      return false;
    }
    story.deleted_at = this.store.now();
    return true;
  }

  async listConnectedUserIds(userId: string): Promise<string[]> {
    const ids: string[] = [];
    for (const key of this.store.connections) {
      const [low, high] = key.split(':');
      if (low === userId) ids.push(high);
      else if (high === userId) ids.push(low);
    }
    return ids;
  }
}

class FakeOutboxService {
  constructor(private readonly store: FakeStore) {}

  async record(
    _client: unknown,
    input: {
      eventType: OutboxEnvelope['eventType'];
      key: string;
      producer: OutboxEnvelope['producer'];
      payload: Record<string, unknown>;
    },
  ): Promise<string> {
    const eventId = randomUUID();
    const envelope: OutboxEnvelope = {
      eventId,
      eventType: input.eventType,
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      producer: input.producer,
      key: input.key,
      payload: input.payload,
    };
    const topic = input.eventType.startsWith('story.')
      ? 'content.events'
      : 'other.events';
    this.store.events.push({
      eventType: input.eventType,
      topic,
      eventKey: input.key,
      producer: input.producer,
      envelope,
    });
    return eventId;
  }
}

class FakeDatabaseService {
  ping = jest.fn().mockResolvedValue(undefined);
  getPool = jest.fn().mockReturnValue({});

  constructor(private readonly store: FakeStore) {}

  async withTransaction<T>(work: (client: never) => Promise<T>): Promise<T> {
    const snapshot = this.store.snapshot();
    try {
      return await work({} as never);
    } catch (error) {
      this.store.restore(snapshot);
      throw error;
    }
  }
}

class FakeRedisClient {
  store = new Map<string, string>();
  expiryMs = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    ...args: Array<string | number>
  ): Promise<'OK' | null> {
    let nx = false;
    let px: number | null = null;
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];
      if (arg === 'NX') {
        nx = true;
      } else if (arg === 'PX' || arg === 'EX') {
        const amount = Number(args[index + 1]);
        px = arg === 'EX' ? amount * 1000 : amount;
        index += 1;
      }
    }
    if (nx && this.store.has(key)) {
      return null;
    }
    this.store.set(key, value);
    if (px !== null) {
      this.expiryMs.set(key, px);
    } else {
      this.expiryMs.delete(key);
    }
    return 'OK';
  }

  async incr(key: string): Promise<number> {
    const next = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(next));
    return next;
  }

  async eval(
    _script: string,
    _numKeys: number,
    key: string,
    token: string,
  ): Promise<number> {
    if (this.store.get(key) === token) {
      this.store.delete(key);
      this.expiryMs.delete(key);
      return 1;
    }
    return 0;
  }
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const MAX_STORY_MEDIA_BYTES = 5 * 1024 * 1024;
const CLEANUP_LOCK_KEY = 'stories:cleanup:lock';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userMinor = '44444444-4444-4444-8444-444444444444';
const userSuspended = '44444444-4444-4444-8444-444444444444';

const store = new FakeStore();
const authRepository = new FakeAuthRepository();
const storiesRepository = new FakeStoriesRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const redisClient = new FakeRedisClient();
const redis = { ping: jest.fn(), client: redisClient };
const kafka = { ping: jest.fn() };

describe('Stories HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();
  const mediaDir = mkdtempSync(join(tmpdir(), 'lemonlink-stories-test-'));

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
      .overrideProvider(StoriesRepository)
      .useValue(storiesRepository)
      .overrideProvider(OutboxService)
      .useValue(outbox)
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

  beforeEach(async () => {
    authRepository.users.clear();
    authRepository.sessions.clear();
    tokens.clear();
    store.users.clear();
    store.stories.clear();
    store.blocks.clear();
    store.connections.clear();
    store.events = [];
    store.clock = Date.now();
    redisClient.store.clear();
    redisClient.expiryMs.clear();

    authRepository.addUser({ id: userA, username: 'mekdes_alemu' });
    authRepository.addUser({ id: userB, username: 'dawit_kebede' });
    authRepository.addUser({ id: userC, username: 'selam_tadesse' });
    authRepository.addUser({ id: userMinor, username: 'hana_minor' });

    store.seedUser({
      id: userA,
      username: 'mekdes_alemu',
      displayName: 'Mekdes Alemu',
      avatarUrl: '/media/avatars/mekdes.png',
      status: 'active',
    });
    store.seedUser({
      id: userB,
      username: 'dawit_kebede',
      displayName: 'Dawit Kebede',
      avatarUrl: null,
      status: 'active',
    });
    store.seedUser({
      id: userC,
      username: 'selam_tadesse',
      displayName: 'Selam Tadesse',
      avatarUrl: null,
      status: 'active',
    });
    store.seedUser({
      id: userSuspended,
      username: 'suspended_user',
      displayName: 'Suspended User',
      avatarUrl: null,
      status: 'suspended',
    });
    store.seedUser({
      id: userMinor,
      username: 'hana_minor',
      displayName: 'Hana Minor',
      avatarUrl: null,
      status: 'active',
      dateOfBirth: `${new Date().getUTCFullYear() - 15}-01-01`,
    });

    for (const userId of [userA, userB, userC, userSuspended, userMinor]) {
      const sessionId = randomUUID();
      authRepository.sessions.set(sessionId, { id: sessionId, userId });
      const token = await tokenService.signAccessToken({
        sub: userId,
        sid: sessionId,
        role: 'user',
      });
      tokens.set(userId, token);
    }
  });

  function tokenFor(userId: string): string {
    const token = tokens.get(userId);
    if (!token) {
      throw new Error(`No test session for ${userId}`);
    }
    return token;
  }

  function createStory(
    userId: string,
    body: Record<string, unknown>,
  ): supertest.Test {
    return request(app.getHttpServer())
      .post('/api/v1/stories')
      .set('Authorization', `Bearer ${tokenFor(userId)}`)
      .send(body);
  }

  function getStories(userId: string): supertest.Test {
    return request(app.getHttpServer())
      .get('/api/v1/stories')
      .set('Authorization', `Bearer ${tokenFor(userId)}`);
  }

  function deleteStory(userId: string, storyId: string): supertest.Test {
    return request(app.getHttpServer())
      .delete(`/api/v1/stories/${storyId}`)
      .set('Authorization', `Bearer ${tokenFor(userId)}`);
  }

  async function seedStory(
    authorId: string,
    input: {
      caption?: string;
      mediaUrl?: string;
      visibility?: 'public' | 'connections';
    },
  ): Promise<{ id: string; createdAt: string; expiresAt: string }> {
    const response = await createStory(authorId, {
      caption: input.caption ?? 'Story caption',
      mediaUrl: input.mediaUrl,
      visibility: input.visibility ?? 'public',
    }).expect(201);
    return {
      id: response.body.id as string,
      createdAt: response.body.createdAt as string,
      expiresAt: response.body.expiresAt as string,
    };
  }

  describe('authentication and validation', () => {
    it('requires authentication on all story endpoints', async () => {
      const server = app.getHttpServer();
      const responses = await Promise.all([
        request(server).get('/api/v1/stories'),
        request(server).post('/api/v1/stories').send({ caption: 'Hi' }),
        request(server).post('/api/v1/stories/media'),
        request(server).delete(`/api/v1/stories/${randomUUID()}`),
      ]);
      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('UNAUTHORIZED');
      }
    });

    it('creates a public story with author info and 24-hour expiry', async () => {
      const response = await createStory(userA, {
        caption: '  Coffee ceremony today.  ',
      }).expect(201);

      expect(response.body).toMatchObject({
        author: {
          id: userA,
          username: 'mekdes_alemu',
          displayName: 'Mekdes Alemu',
          avatarUrl: '/media/avatars/mekdes.png',
        },
        caption: 'Coffee ceremony today.',
        mediaUrl: null,
        visibility: 'public',
      });
      expect(typeof response.body.id).toBe('string');

      const createdAt = Date.parse(response.body.createdAt);
      const expiresAt = Date.parse(response.body.expiresAt);
      expect(expiresAt - createdAt).toBe(24 * 60 * 60 * 1000);

      expect(store.events).toHaveLength(1);
      expect(store.events[0]).toMatchObject({
        eventType: 'story.created',
        topic: 'content.events',
        eventKey: response.body.id,
        producer: 'stories',
        envelope: {
          payload: {
            storyId: response.body.id,
            authorId: userA,
            visibility: 'public',
          },
        },
      });
    });

    it('defaults younger-teen stories to connections but allows an explicit public choice', async () => {
      const defaulted = await createStory(userMinor, {
        caption: 'My safe default story',
      }).expect(201);
      expect(defaulted.body.visibility).toBe('connections');

      const explicit = await createStory(userMinor, {
        caption: 'I chose public',
        visibility: 'public',
      }).expect(201);
      expect(explicit.body.visibility).toBe('public');
    });

    it('rejects a client-supplied expiry and rejects empty, long, or invalid stories', async () => {
      const withClientExpiry = await createStory(userA, {
        caption: 'Normal story',
        expiresAt: '2099-01-01T00:00:00.000Z',
      });
      expect(withClientExpiry.status).toBe(400);
      expect(withClientExpiry.body.code).toBe('VALIDATION_ERROR');

      const empty = await createStory(userA, { caption: '   ' });
      expect(empty.status).toBe(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');

      const tooLong = await createStory(userA, { caption: 'x'.repeat(301) });
      expect(tooLong.status).toBe(400);

      const badVisibility = await createStory(userA, {
        caption: 'Hello',
        visibility: 'friends',
      });
      expect(badVisibility.status).toBe(400);

      const badMedia = await createStory(userA, {
        caption: 'Hello',
        mediaUrl: 'https://example.com/pic.jpg',
      });
      expect(badMedia.status).toBe(400);
      expect(badMedia.body.code).toBe('VALIDATION_ERROR');

      const wrongFolder = await createStory(userA, {
        caption: 'Hello',
        mediaUrl: '/media/posts/11111111-1111-4111-8111-111111111111.png',
      });
      expect(wrongFolder.status).toBe(400);

      const traversal = await createStory(userA, {
        caption: 'Hello',
        mediaUrl: '/media/stories/../avatars/x.png',
      });
      expect(traversal.status).toBe(400);
    });
  });

  describe('media upload and handling', () => {
    it('uploads a managed PNG, creates a media-only story, and deletes the file on story delete', async () => {
      const upload = await request(app.getHttpServer())
        .post('/api/v1/stories/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', PNG_BYTES, {
          filename: 'photo.png',
          contentType: 'image/png',
        })
        .expect(200);
      expect(upload.body.mediaUrl).toMatch(
        /^\/media\/stories\/[a-f0-9-]+\.png$/,
      );
      expect(readdirSync(join(mediaDir, 'stories'))).toHaveLength(1);

      const created = await createStory(userA, {
        mediaUrl: upload.body.mediaUrl,
      }).expect(201);
      expect(created.body.caption).toBeNull();
      expect(created.body.mediaUrl).toBe(upload.body.mediaUrl);

      await deleteStory(userA, created.body.id).expect(204);
      expect(readdirSync(join(mediaDir, 'stories'))).toHaveLength(0);
    });

    it('rejects missing files, non-images, and oversized media', async () => {
      const missing = await request(app.getHttpServer())
        .post('/api/v1/stories/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .expect(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');

      const notImage = await request(app.getHttpServer())
        .post('/api/v1/stories/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', Buffer.from('not an image'), {
          filename: 'notes.txt',
          contentType: 'text/plain',
        });
      expect(notImage.status).toBe(400);
      expect(notImage.body.code).toBe('INVALID_MEDIA_TYPE');

      const oversized = await request(app.getHttpServer())
        .post('/api/v1/stories/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach(
          'media',
          Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_STORY_MEDIA_BYTES)]),
          { filename: 'huge.png', contentType: 'image/png' },
        );
      expect(oversized.status).toBe(413);
    });
  });

  describe('visibility and blocking', () => {
    it('shows public stories to everyone and connections-only stories only to connections', async () => {
      store.connect(userA, userB);
      const publicStory = await seedStory(userA, {
        caption: 'Public story',
        visibility: 'public',
      });
      const connectionsStory = await seedStory(userA, {
        caption: 'Connections story',
        visibility: 'connections',
      });

      const feedB = await getStories(userB).expect(200);
      expect(feedB.body.groups).toHaveLength(1);
      expect(feedB.body.groups[0].author.id).toBe(userA);
      expect(
        feedB.body.groups[0].stories.map((s: { id: string }) => s.id),
      ).toEqual([connectionsStory.id, publicStory.id]);

      const feedC = await getStories(userC).expect(200);
      expect(feedC.body.groups).toHaveLength(1);
      expect(
        feedC.body.groups[0].stories.map((s: { id: string }) => s.id),
      ).toEqual([publicStory.id]);

      const feedA = await getStories(userA).expect(200);
      expect(feedA.body.groups[0].author.id).toBe(userA);
      expect(feedA.body.groups[0].stories).toHaveLength(2);
    });

    it('groups stories by author, newest first, with the viewer own group first', async () => {
      const aStory = await seedStory(userA, { caption: 'A story' });
      store.advanceHours(1);
      const bStory = await seedStory(userB, { caption: 'B story' });
      store.advanceHours(1);
      const ownStory = await seedStory(userC, { caption: 'C story' });

      const feed = await getStories(userC).expect(200);
      expect(
        feed.body.groups.map((g: { author: { id: string } }) => g.author.id),
      ).toEqual([userC, userB, userA]);
      expect(feed.body.groups[0].stories[0].id).toBe(ownStory.id);
      expect(feed.body.groups[1].stories[0].id).toBe(bStory.id);
      expect(feed.body.groups[2].stories[0].id).toBe(aStory.id);
    });

    it('hides stories in both directions when either user blocks the other', async () => {
      store.connect(userA, userB);
      await seedStory(userA, { caption: 'Public story', visibility: 'public' });
      await seedStory(userA, {
        caption: 'Connections story',
        visibility: 'connections',
      });
      store.block(userB, userA);

      const feedB = await getStories(userB).expect(200);
      expect(feedB.body.groups).toHaveLength(0);

      // A still sees own stories, but not B's.
      await seedStory(userB, { caption: 'B public story' });
      const feedA = await getStories(userA).expect(200);
      expect(feedA.body.groups).toHaveLength(1);
      expect(feedA.body.groups[0].author.id).toBe(userA);
    });

    it('hides stories from suspended authors and excludes deleted stories', async () => {
      const story = await seedStory(userA, { caption: 'Temporary' });
      store.users.get(userA)!.status = 'suspended';

      const feedB = await getStories(userB).expect(200);
      expect(feedB.body.groups).toHaveLength(0);

      store.users.get(userA)!.status = 'active';
      await deleteStory(userA, story.id).expect(204);
      const feedAfterDelete = await getStories(userB).expect(200);
      expect(feedAfterDelete.body.groups).toHaveLength(0);
    });
  });

  describe('expiration and cleanup', () => {
    it('keeps a story visible for 23 hours 59 minutes and hides it at 24 hours even before cleanup', async () => {
      const story = await seedStory(userA, { caption: '24 hour story' });

      store.advanceHours(23);
      store.advanceHours(0.98);
      let feed = await getStories(userB).expect(200);
      expect(feed.body.groups).toHaveLength(1);
      expect(feed.body.groups[0].stories[0].id).toBe(story.id);

      store.advanceHours(0.03);
      redisClient.store.clear();
      feed = await getStories(userB).expect(200);
      expect(feed.body.groups).toHaveLength(0);

      const deleteExpired = await deleteStory(userA, story.id);
      expect(deleteExpired.status).toBe(404);
      expect(deleteExpired.body.code).toBe('STORY_NOT_FOUND');
    });

    it('cleanup marks expired stories deleted, removes media, emits story.expired, and is idempotent', async () => {
      const upload = await request(app.getHttpServer())
        .post('/api/v1/stories/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', PNG_BYTES, {
          filename: 'expiring.png',
          contentType: 'image/png',
        })
        .expect(200);
      const expiring = await seedStory(userA, {
        caption: 'Media story',
        mediaUrl: upload.body.mediaUrl,
      });
      store.advanceHours(12);
      const active = await seedStory(userA, { caption: 'Still active' });

      store.advanceHours(12);
      const cleanup = app.get(StoriesCleanupService);
      const first = await cleanup.runWithLock();
      expect(first).toEqual({ expired: 1, failed: 0 });

      const record = store.stories.get(expiring.id);
      expect(record?.deleted_at).not.toBeNull();
      expect(store.stories.get(active.id)?.deleted_at).toBeNull();
      expect(readdirSync(join(mediaDir, 'stories'))).toHaveLength(0);
      expect(
        store.events.some(
          (event) =>
            event.eventType === 'story.expired' &&
            event.eventKey === expiring.id,
        ),
      ).toBe(true);

      const second = await cleanup.runWithLock();
      expect(second).toEqual({ expired: 0, failed: 0 });
    });

    it('lets only one backend instance run cleanup through the shared Redis lock', async () => {
      const story = await seedStory(userA, { caption: 'Expired story' });
      store.advanceHours(25);
      const cleanup = app.get(StoriesCleanupService);

      // Simulate another instance holding the shared lock.
      redisClient.store.set(CLEANUP_LOCK_KEY, 'other-instance-token');
      const blocked = await cleanup.runWithLock();
      expect(blocked).toBeNull();
      expect(store.stories.get(story.id)?.deleted_at).toBeNull();

      // Once the lock is released, this instance can clean up.
      redisClient.store.delete(CLEANUP_LOCK_KEY);
      const result = await cleanup.runWithLock();
      expect(result).toEqual({ expired: 1, failed: 0 });
      expect(store.stories.get(story.id)?.deleted_at).not.toBeNull();
      expect(redisClient.store.has(CLEANUP_LOCK_KEY)).toBe(false);
    });

    it('caches the story feed per viewer and invalidates it after story changes', async () => {
      const story = await seedStory(userA, { caption: 'Cached story' });
      const first = await getStories(userB).expect(200);
      expect(first.body.groups).toHaveLength(1);
      expect(
        [...redisClient.store.keys()].some((key) =>
          key.startsWith(`stories:user:${userB}:`),
        ),
      ).toBe(true);

      await deleteStory(userA, story.id).expect(204);
      const second = await getStories(userB).expect(200);
      expect(second.body.groups).toHaveLength(0);
    });
  });

  describe('delete permissions', () => {
    it('lets the author delete an own story and removes it from feeds', async () => {
      const story = await seedStory(userA, { caption: 'Delete me' });
      await deleteStory(userA, story.id).expect(204);

      expect(store.stories.get(story.id)?.deleted_at).not.toBeNull();
      expect(
        store.events.some(
          (event) =>
            event.eventType === 'story.deleted' && event.eventKey === story.id,
        ),
      ).toBe(true);

      const again = await deleteStory(userA, story.id);
      expect(again.status).toBe(404);
      expect(again.body.code).toBe('STORY_NOT_FOUND');
    });

    it('forbids deleting another user public story and hides connections-only stories', async () => {
      const publicStory = await seedStory(userA, {
        caption: 'Public story',
        visibility: 'public',
      });
      const connectionsStory = await seedStory(userA, {
        caption: 'Connections story',
        visibility: 'connections',
      });

      const forbidden = await deleteStory(userB, publicStory.id);
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.code).toBe('STORY_FORBIDDEN');

      const hidden = await deleteStory(userB, connectionsStory.id);
      expect(hidden.status).toBe(404);
      expect(hidden.body.code).toBe('STORY_NOT_FOUND');

      const unknown = await deleteStory(userB, randomUUID());
      expect(unknown.status).toBe(404);
    });
  });
});
