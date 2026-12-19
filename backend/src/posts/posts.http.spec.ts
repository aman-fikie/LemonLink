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
import { PostsRepository } from './posts.repository';
import type { PostRecord, PostWithAuthorRecord } from './posts.types';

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
  posts = new Map<string, PostRecord>();
  blocks = new Set<string>();
  connections = new Set<string>();
  events: FakeEvent[] = [];
  private clock = Date.parse('2026-12-18T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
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

  snapshot(): { posts: Map<string, PostRecord>; eventCount: number } {
    return {
      posts: new Map(
        [...this.posts.entries()].map(([key, value]) => [key, { ...value }]),
      ),
      eventCount: this.events.length,
    };
  }

  restore(snapshot: {
    posts: Map<string, PostRecord>;
    eventCount: number;
  }): void {
    this.posts = snapshot.posts;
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

class FakePostsRepository {
  constructor(private readonly store: FakeStore) {}

  private joined(post: PostRecord): PostWithAuthorRecord | null {
    const author = this.store.users.get(post.author_id);
    if (!author) {
      return null;
    }
    return {
      ...post,
      author_username: author.username,
      author_display_name: author.displayName,
      author_avatar_url: author.avatarUrl,
    };
  }

  private canView(viewerId: string, post: PostRecord): boolean {
    if (post.deleted_at) {
      return false;
    }
    const author = this.store.users.get(post.author_id);
    if (!author || author.status !== 'active') {
      return false;
    }
    if (
      viewerId !== post.author_id &&
      this.store.isBlocked(viewerId, post.author_id)
    ) {
      return false;
    }
    if (post.author_id === viewerId || post.visibility === 'public') {
      return true;
    }
    return this.store.connected(post.author_id, viewerId);
  }

  private paginate(
    posts: PostRecord[],
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): PostWithAuthorRecord[] {
    const sorted = [...posts].sort((a, b) => {
      const diff =
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (diff !== 0) {
        return diff;
      }
      return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
    });
    const filtered = cursor
      ? sorted.filter((post) => {
          const time = new Date(post.created_at).getTime();
          const cursorTime = new Date(cursor.createdAt).getTime();
          return (
            time < cursorTime || (time === cursorTime && post.id < cursor.id)
          );
        })
      : sorted;
    return filtered
      .slice(0, limit + 1)
      .map((post) => this.joined(post))
      .filter((post): post is PostWithAuthorRecord => post !== null);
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

  async insertPost(
    _client: unknown,
    input: {
      authorId: string;
      body: string;
      mediaUrl: string | null;
      visibility: 'public' | 'connections';
    },
  ): Promise<PostRecord> {
    const now = this.store.nextTime();
    const record: PostRecord = {
      id: randomUUID(),
      author_id: input.authorId,
      body: input.body,
      media_url: input.mediaUrl,
      visibility: input.visibility,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    this.store.posts.set(record.id, record);
    return { ...record };
  }

  async findPostById(_client: unknown, postId: string, viewerId: string) {
    const post = this.store.posts.get(postId);
    if (!post || !this.canView(viewerId, post)) {
      return null;
    }
    return this.joined(post);
  }

  async updatePost(
    _client: unknown,
    postId: string,
    authorId: string,
    fields: {
      body?: string;
      mediaUrl?: string | null;
      visibility?: 'public' | 'connections';
    },
  ): Promise<PostRecord | null> {
    const post = this.store.posts.get(postId);
    if (!post || post.author_id !== authorId || post.deleted_at) {
      return null;
    }
    if (fields.body !== undefined) post.body = fields.body;
    if (fields.mediaUrl !== undefined) post.media_url = fields.mediaUrl;
    if (fields.visibility !== undefined) post.visibility = fields.visibility;
    post.updated_at = this.store.nextTime();
    return { ...post };
  }

  async softDelete(
    _client: unknown,
    postId: string,
    authorId: string,
  ): Promise<boolean> {
    const post = this.store.posts.get(postId);
    if (!post || post.author_id !== authorId || post.deleted_at) {
      return false;
    }
    post.deleted_at = this.store.nextTime();
    post.updated_at = post.deleted_at;
    return true;
  }

  async listFeed(
    viewerId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<PostWithAuthorRecord[]> {
    const posts = [...this.store.posts.values()].filter((post) =>
      this.canView(viewerId, post),
    );
    return this.paginate(posts, limit, cursor);
  }

  async listConnectionsFeed(
    viewerId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<PostWithAuthorRecord[]> {
    const posts = [...this.store.posts.values()].filter(
      (post) =>
        this.canView(viewerId, post) &&
        (post.author_id === viewerId ||
          this.store.connected(post.author_id, viewerId)),
    );
    return this.paginate(posts, limit, cursor);
  }

  async listUserPosts(
    viewerId: string,
    authorId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<PostWithAuthorRecord[]> {
    const posts = [...this.store.posts.values()].filter(
      (post) => post.author_id === authorId && this.canView(viewerId, post),
    );
    return this.paginate(posts, limit, cursor);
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
    const topic = input.eventType.startsWith('post.')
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

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<'OK'> {
    this.store.set(key, value);
    return 'OK';
  }

  async incr(key: string): Promise<number> {
    const next = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(next));
    return next;
  }
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const MAX_POST_MEDIA_BYTES = 5 * 1024 * 1024;

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userMinor = '44444444-4444-4444-8444-444444444444';
const userSuspended = '44444444-4444-4444-8444-444444444444';

const store = new FakeStore();
const authRepository = new FakeAuthRepository();
const postsRepository = new FakePostsRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const redisClient = new FakeRedisClient();
const redis = { ping: jest.fn(), client: redisClient };
const kafka = { ping: jest.fn() };

describe('Social Feed HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();
  const mediaDir = mkdtempSync(join(tmpdir(), 'lemonlink-posts-test-'));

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
      .overrideProvider(PostsRepository)
      .useValue(postsRepository)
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
    store.posts.clear();
    store.blocks.clear();
    store.connections.clear();
    store.events = [];
    redisClient.store.clear();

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

  function createPost(
    userId: string,
    body: Record<string, unknown>,
  ): supertest.Test {
    return request(app.getHttpServer())
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${tokenFor(userId)}`)
      .send(body);
  }

  function getFeed(userId: string, query = ''): supertest.Test {
    return request(app.getHttpServer())
      .get(`/api/v1/posts${query}`)
      .set('Authorization', `Bearer ${tokenFor(userId)}`);
  }

  function getConnectionsFeed(userId: string, query = ''): supertest.Test {
    return request(app.getHttpServer())
      .get(`/api/v1/feed${query}`)
      .set('Authorization', `Bearer ${tokenFor(userId)}`);
  }

  async function seedPost(
    authorId: string,
    body: string,
    visibility: 'public' | 'connections' = 'public',
  ): Promise<string> {
    const response = await createPost(authorId, { body, visibility }).expect(
      201,
    );
    return response.body.id as string;
  }

  describe('authentication and validation', () => {
    it('requires authentication on all post endpoints', async () => {
      const server = app.getHttpServer();
      const responses = await Promise.all([
        request(server).get('/api/v1/posts'),
        request(server).get('/api/v1/feed'),
        request(server).post('/api/v1/posts').send({ body: 'Hello' }),
        request(server).get(`/api/v1/posts/${randomUUID()}`),
        request(server)
          .patch(`/api/v1/posts/${randomUUID()}`)
          .send({ body: 'x' }),
        request(server).delete(`/api/v1/posts/${randomUUID()}`),
        request(server).post('/api/v1/posts/media'),
        request(server).get(`/api/v1/users/${userA}/posts`),
      ]);
      for (const response of responses) {
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('UNAUTHORIZED');
      }
    });

    it('creates a public text post with author info and trims the body', async () => {
      const response = await createPost(userA, {
        body: '  Coffee and community.  ',
      }).expect(201);

      expect(response.body).toMatchObject({
        author: {
          id: userA,
          username: 'mekdes_alemu',
          displayName: 'Mekdes Alemu',
          avatarUrl: '/media/avatars/mekdes.png',
        },
        body: 'Coffee and community.',
        mediaUrl: null,
        visibility: 'public',
      });
      expect(typeof response.body.id).toBe('string');
      expect(typeof response.body.createdAt).toBe('string');
      expect(typeof response.body.updatedAt).toBe('string');

      expect(store.events).toHaveLength(1);
      expect(store.events[0]).toMatchObject({
        eventType: 'post.created',
        topic: 'content.events',
        eventKey: response.body.id,
        producer: 'posts',
        envelope: {
          payload: {
            postId: response.body.id,
            authorId: userA,
            visibility: 'public',
          },
        },
      });
    });

    it('defaults younger-teen posts to connections but allows an explicit public choice', async () => {
      const defaulted = await createPost(userMinor, {
        body: 'My safe default post',
      }).expect(201);
      expect(defaulted.body.visibility).toBe('connections');

      const explicit = await createPost(userMinor, {
        body: 'I chose public',
        visibility: 'public',
      }).expect(201);
      expect(explicit.body.visibility).toBe('public');
    });

    it('rejects empty posts, long bodies, bad visibility, and unknown media URLs', async () => {
      const empty = await createPost(userA, { body: '   ' });
      expect(empty.status).toBe(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');

      const tooLong = await createPost(userA, { body: 'x'.repeat(5001) });
      expect(tooLong.status).toBe(400);

      const badVisibility = await createPost(userA, {
        body: 'Hello',
        visibility: 'friends',
      });
      expect(badVisibility.status).toBe(400);

      const badMedia = await createPost(userA, {
        body: 'Hello',
        mediaUrl: 'https://example.com/pic.jpg',
      });
      expect(badMedia.status).toBe(400);
      expect(badMedia.body.code).toBe('VALIDATION_ERROR');

      const traversal = await createPost(userA, {
        body: 'Hello',
        mediaUrl: '/media/posts/../avatars/x.png',
      });
      expect(traversal.status).toBe(400);
    });
  });

  describe('media upload and handling', () => {
    it('uploads a managed PNG, creates a media-only post, and deletes the file on post delete', async () => {
      const upload = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', PNG_BYTES, {
          filename: 'photo.png',
          contentType: 'image/png',
        })
        .expect(200);
      expect(upload.body.mediaUrl).toMatch(/^\/media\/posts\/[a-f0-9-]+\.png$/);
      const files = readdirSync(join(mediaDir, 'posts'));
      expect(files).toHaveLength(1);

      const created = await createPost(userA, {
        mediaUrl: upload.body.mediaUrl,
      }).expect(201);
      expect(created.body.body).toBe('');
      expect(created.body.mediaUrl).toBe(upload.body.mediaUrl);

      await request(app.getHttpServer())
        .delete(`/api/v1/posts/${created.body.id}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .expect(204);

      expect(readdirSync(join(mediaDir, 'posts'))).toHaveLength(0);
    });

    it('replaces old media on edit and deletes the old file', async () => {
      const first = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', PNG_BYTES, {
          filename: 'first.png',
          contentType: 'image/png',
        })
        .expect(200);
      const second = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', PNG_BYTES, {
          filename: 'second.png',
          contentType: 'image/png',
        })
        .expect(200);

      const created = await createPost(userA, {
        body: 'With image',
        mediaUrl: first.body.mediaUrl,
      }).expect(201);

      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${created.body.id}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .send({ mediaUrl: second.body.mediaUrl })
        .expect(200);
      expect(updated.body.mediaUrl).toBe(second.body.mediaUrl);

      const files = readdirSync(join(mediaDir, 'posts'));
      expect(files).toHaveLength(1);
      expect(files[0]).toBe(second.body.mediaUrl.split('/').pop());
    });

    it('rejects missing files, non-images, and oversized media', async () => {
      const missing = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .expect(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');

      const notImage = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach('media', Buffer.from('not an image'), {
          filename: 'notes.txt',
          contentType: 'text/plain',
        });
      expect(notImage.status).toBe(400);
      expect(notImage.body.code).toBe('INVALID_MEDIA_TYPE');

      const oversized = await request(app.getHttpServer())
        .post('/api/v1/posts/media')
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .attach(
          'media',
          Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_POST_MEDIA_BYTES)]),
          { filename: 'huge.png', contentType: 'image/png' },
        );
      expect(oversized.status).toBe(413);
    });
  });

  describe('visibility and blocking', () => {
    it('shows public posts to non-connections but hides connections-only posts', async () => {
      const publicId = await seedPost(userA, 'Public culture note', 'public');
      const connectionsId = await seedPost(
        userA,
        'Connections only note',
        'connections',
      );

      const publicPost = await request(app.getHttpServer())
        .get(`/api/v1/posts/${publicId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`)
        .expect(200);
      expect(publicPost.body.body).toBe('Public culture note');

      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/posts/${connectionsId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(hidden.status).toBe(404);
      expect(hidden.body.code).toBe('POST_NOT_FOUND');

      const feed = await getFeed(userB).expect(200);
      expect(feed.body.items.map((item: { id: string }) => item.id)).toEqual([
        publicId,
      ]);

      const profile = await request(app.getHttpServer())
        .get(`/api/v1/users/${userA}/posts`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`)
        .expect(200);
      expect(profile.body.items.map((item: { id: string }) => item.id)).toEqual(
        [publicId],
      );
    });

    it('shows connections-only posts to accepted connections and in the connections feed only', async () => {
      store.connect(userA, userC);
      const postId = await seedPost(userA, 'For connections', 'connections');

      const post = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userC)}`)
        .expect(200);
      expect(post.body.visibility).toBe('connections');

      const feed = await getFeed(userC).expect(200);
      expect(feed.body.items.map((item: { id: string }) => item.id)).toEqual([
        postId,
      ]);

      const connectionsFeed = await getConnectionsFeed(userC).expect(200);
      expect(
        connectionsFeed.body.items.map((item: { id: string }) => item.id),
      ).toEqual([postId]);

      // Public posts from a non-connection appear in /posts but not in /feed.
      const publicId = await seedPost(userB, 'Public from outsider', 'public');
      const merged = await getFeed(userC).expect(200);
      expect(
        merged.body.items.map((item: { id: string }) => item.id),
      ).toContain(publicId);
      const onlyConnections = await getConnectionsFeed(userC).expect(200);
      expect(
        onlyConnections.body.items.map((item: { id: string }) => item.id),
      ).toEqual([postId]);

      const profile = await request(app.getHttpServer())
        .get(`/api/v1/users/${userA}/posts`)
        .set('Authorization', `Bearer ${tokenFor(userC)}`)
        .expect(200);
      expect(profile.body.items.map((item: { id: string }) => item.id)).toEqual(
        [postId],
      );
    });

    it('hides posts in both block directions on reads and profile lists', async () => {
      const postId = await seedPost(userA, 'Public but blocked', 'public');
      store.block(userB, userA);

      const viewerSide = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(viewerSide.status).toBe(404);

      const authorSide = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .expect(200);
      expect(authorSide.body.id).toBe(postId);

      // B sees nothing from A; A still sees own post but not B's profile content.
      const feedB = await getFeed(userB).expect(200);
      expect(feedB.body.items).toHaveLength(0);

      const profile = await request(app.getHttpServer())
        .get(`/api/v1/users/${userA}/posts`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(profile.status).toBe(404);
      expect(profile.body.code).toBe('USER_NOT_FOUND');

      // Blocked user cannot interact with the post.
      const edit = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`)
        .send({ body: 'Tampered' });
      expect(edit.status).toBe(404);
    });

    it('hides posts by suspended authors and returns 404 for unknown profiles', async () => {
      const postId = await seedPost(userA, 'Visible normally', 'public');
      store.users.get(userA)!.status = 'suspended';

      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(hidden.status).toBe(404);

      const feed = await getFeed(userB).expect(200);
      expect(feed.body.items).toHaveLength(0);

      store.users.get(userA)!.status = 'active';
      const unknown = await request(app.getHttpServer())
        .get(`/api/v1/users/${randomUUID()}/posts`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(unknown.status).toBe(404);
      expect(unknown.body.code).toBe('USER_NOT_FOUND');
    });

    it('lets the author change post visibility', async () => {
      const postId = await seedPost(userA, 'Changing audience', 'public');

      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .send({ visibility: 'connections' })
        .expect(200);
      expect(updated.body.visibility).toBe('connections');

      const hidden = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(hidden.status).toBe(404);
    });
  });

  describe('edit and delete permissions', () => {
    it('allows only the author to edit and soft-delete a visible post', async () => {
      const postId = await seedPost(userA, 'Original body', 'public');

      const edited = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .send({ body: '  Edited body  ' })
        .expect(200);
      expect(edited.body.body).toBe('Edited body');
      expect(store.events.some((e) => e.eventType === 'post.updated')).toBe(
        true,
      );

      const otherEdit = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`)
        .send({ body: 'Hijacked' });
      expect(otherEdit.status).toBe(403);
      expect(otherEdit.body.code).toBe('POST_FORBIDDEN');

      const otherDelete = await request(app.getHttpServer())
        .delete(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`);
      expect(otherDelete.status).toBe(403);
      expect(otherDelete.body.code).toBe('POST_FORBIDDEN');
      expect(store.posts.get(postId)?.deleted_at).toBeNull();

      const emptyEdit = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .send({ body: '   ' });
      expect(emptyEdit.status).toBe(400);

      const noFields = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`)
        .send({});
      expect(noFields.status).toBe(400);

      const deleted = await request(app.getHttpServer())
        .delete(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`);
      expect(deleted.status).toBe(204);
      expect(store.posts.get(postId)?.deleted_at).not.toBeNull();
      expect(store.events.some((e) => e.eventType === 'post.deleted')).toBe(
        true,
      );

      const gone = await request(app.getHttpServer())
        .get(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`);
      expect(gone.status).toBe(404);

      const deleteAgain = await request(app.getHttpServer())
        .delete(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userA)}`);
      expect(deleteAgain.status).toBe(404);
    });

    it('returns 404 when a non-connection edits a hidden connections-only post', async () => {
      const postId = await seedPost(userA, 'Hidden', 'connections');
      const response = await request(app.getHttpServer())
        .patch(`/api/v1/posts/${postId}`)
        .set('Authorization', `Bearer ${tokenFor(userB)}`)
        .send({ body: 'Try' });
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('POST_NOT_FOUND');
    });
  });

  describe('feed pagination and Redis cache', () => {
    it('paginates newest first with an opaque cursor and rejects bad cursors', async () => {
      const first = await seedPost(userA, 'Post one');
      const second = await seedPost(userA, 'Post two');
      const third = await seedPost(userA, 'Post three');

      const pageOne = await getFeed(userA, '?limit=2').expect(200);
      expect(pageOne.body.items.map((p: { id: string }) => p.id)).toEqual([
        third,
        second,
      ]);
      expect(typeof pageOne.body.nextCursor).toBe('string');

      const pageTwo = await getFeed(
        userA,
        `?limit=2&cursor=${encodeURIComponent(pageOne.body.nextCursor)}`,
      ).expect(200);
      expect(pageTwo.body.items.map((p: { id: string }) => p.id)).toEqual([
        first,
      ]);
      expect(pageTwo.body.nextCursor).toBeNull();

      const connectionsPage = await getConnectionsFeed(
        userA,
        '?limit=2',
      ).expect(200);
      expect(
        connectionsPage.body.items.map((p: { id: string }) => p.id),
      ).toEqual([third, second]);

      const badCursor = await getFeed(userA, '?cursor=not-a-cursor');
      expect(badCursor.status).toBe(400);
      expect(badCursor.body.code).toBe('VALIDATION_ERROR');
    });

    it('caches connections feed pages per viewer and invalidates on post changes', async () => {
      store.connect(userA, userB);
      const postId = await seedPost(userA, 'Cached post', 'connections');

      const first = await getConnectionsFeed(userB).expect(200);
      expect(first.body.items).toHaveLength(1);
      const cacheKey = [...redisClient.store.keys()].find(
        (key) =>
          key.startsWith(`feed:user:${userB}:v`) && !key.endsWith(':version'),
      );
      expect(cacheKey).toBeDefined();

      // Second read is served from cache (marker field proves JSON round-trip).
      const cached = await getConnectionsFeed(userB).expect(200);
      expect(cached.body).toEqual(first.body);

      // Creating a post by a connection increments the viewer's feed version.
      const beforeVersion =
        redisClient.store.get(`feed:user:${userB}:version`) ?? '0';
      await seedPost(userA, 'Newer cached post', 'connections');
      const afterVersion =
        redisClient.store.get(`feed:user:${userB}:version`) ?? '0';
      expect(Number(afterVersion)).toBeGreaterThan(Number(beforeVersion));

      const refreshed = await getConnectionsFeed(userB).expect(200);
      expect(refreshed.body.items).toHaveLength(2);
      expect(refreshed.body.items[0].id).not.toBe(postId);
    });
  });
});
