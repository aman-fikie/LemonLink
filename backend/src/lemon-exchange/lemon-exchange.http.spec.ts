import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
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
import { ConnectionsRepository } from '../connections/connections.repository';
import type {
  ConnectionRecord,
  ConnectionWithUserRecord,
} from '../connections/connections.types';
import { OutboxService } from '../events/outbox.service';
import type { OutboxEnvelope } from '../events/events.constants';
import { MessagingRepository } from '../messaging/messaging.repository';
import {
  FakeMessagingRepository,
  FakeMessagingStore,
} from '../messaging/testing/messaging-fakes';
import { LemonExchangeRepository } from './lemon-exchange.repository';
import { PendingExchangeExistsError } from './lemon-exchange.repository';
import type {
  ActiveUserRecord,
  ExchangeRecord,
  ExchangeStatus,
  ExchangeWithUsersRecord,
} from './lemon-exchange.types';

interface FakeSession {
  id: string;
  userId: string;
}

interface FakeUser {
  id: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  status: string;
}

interface FakeEvent {
  id: string;
  topic: string;
  eventKey: string;
  envelope: OutboxEnvelope;
}

class FakeStore {
  users = new Map<string, FakeUser>();
  blocks = new Set<string>();
  exchanges = new Map<string, ExchangeRecord>();
  connections = new Map<string, ConnectionRecord>();
  events: FakeEvent[] = [];
  private clock = Date.parse('2026-12-17T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  seedUser(user: FakeUser): void {
    this.users.set(user.id, user);
  }

  snapshot() {
    return {
      exchanges: new Map(
        [...this.exchanges.entries()].map(([key, value]) => [
          key,
          { ...value },
        ]),
      ),
      connections: new Map(
        [...this.connections.entries()].map(([key, value]) => [
          key,
          { ...value },
        ]),
      ),
      events: [...this.events],
    };
  }

  restore(snapshot: ReturnType<FakeStore['snapshot']>): void {
    this.exchanges = snapshot.exchanges;
    this.connections = snapshot.connections;
    this.events = snapshot.events;
  }

  block(blockerId: string, blockedId: string): void {
    this.blocks.add(`${blockerId}:${blockedId}`);
  }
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

function normalizePair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

class FakeLemonExchangeRepository {
  constructor(private readonly store: FakeStore) {}

  private joined(exchange: ExchangeRecord): ExchangeWithUsersRecord {
    const sender = this.store.users.get(exchange.sender_id);
    const recipient = this.store.users.get(exchange.recipient_id);
    if (!sender || !recipient) {
      throw new Error('Missing user for exchange');
    }
    return {
      ...exchange,
      sender_username: sender.username,
      sender_display_name: sender.displayName,
      sender_avatar_url: sender.avatarUrl,
      recipient_username: recipient.username,
      recipient_display_name: recipient.displayName,
      recipient_avatar_url: recipient.avatarUrl,
    };
  }

  async findActiveUser(
    _client: unknown,
    userId: string,
  ): Promise<ActiveUserRecord | null> {
    const user = this.store.users.get(userId);
    if (!user || user.status !== 'active') {
      return null;
    }
    return {
      id: user.id,
      username: user.username,
      display_name: user.displayName,
      avatar_url: user.avatarUrl,
    };
  }

  async isBlocked(_client: unknown, a: string, b: string): Promise<boolean> {
    return (
      this.store.blocks.has(`${a}:${b}`) || this.store.blocks.has(`${b}:${a}`)
    );
  }

  async findPendingBetween(
    _client: unknown,
    a: string,
    b: string,
  ): Promise<ExchangeRecord | null> {
    for (const exchange of this.store.exchanges.values()) {
      if (
        exchange.status === 'pending' &&
        ((exchange.sender_id === a && exchange.recipient_id === b) ||
          (exchange.sender_id === b && exchange.recipient_id === a))
      ) {
        return { ...exchange };
      }
    }
    return null;
  }

  async insertExchange(
    _client: unknown,
    input: { senderId: string; recipientId: string; message: string | null },
  ): Promise<ExchangeRecord> {
    if (
      await this.findPendingBetween(null, input.senderId, input.recipientId)
    ) {
      throw new PendingExchangeExistsError();
    }
    const record: ExchangeRecord = {
      id: randomUUID(),
      sender_id: input.senderId,
      recipient_id: input.recipientId,
      status: 'pending',
      message: input.message,
      created_at: this.store.nextTime(),
      responded_at: null,
    };
    this.store.exchanges.set(record.id, record);
    return { ...record };
  }

  async findById(_client: unknown, id: string): Promise<ExchangeRecord | null> {
    const record = this.store.exchanges.get(id);
    return record ? { ...record } : null;
  }

  async lockById(_client: unknown, id: string): Promise<ExchangeRecord | null> {
    return this.findById(null, id);
  }

  async markTerminal(
    _client: unknown,
    id: string,
    status: Exclude<ExchangeStatus, 'pending'>,
  ): Promise<ExchangeRecord | null> {
    const record = this.store.exchanges.get(id);
    if (!record || record.status !== 'pending') {
      return null;
    }
    record.status = status;
    record.responded_at = this.store.nextTime();
    return { ...record };
  }

  async findWithUsers(
    _client: unknown,
    id: string,
  ): Promise<ExchangeWithUsersRecord | null> {
    const record = this.store.exchanges.get(id);
    return record ? this.joined(record) : null;
  }

  async listForUser(
    userId: string,
    filters: { direction?: 'incoming' | 'outgoing'; status?: ExchangeStatus },
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<ExchangeWithUsersRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows = [...this.store.exchanges.values()]
      .filter(
        (exchange) =>
          exchange.sender_id === userId || exchange.recipient_id === userId,
      )
      .filter((exchange) =>
        filters.direction === 'incoming'
          ? exchange.recipient_id === userId
          : filters.direction === 'outgoing'
            ? exchange.sender_id === userId
            : true,
      )
      .filter(
        (exchange) => !filters.status || exchange.status === filters.status,
      )
      .filter((exchange) => {
        if (cursorTime === null || cursor === null) {
          return true;
        }
        const time = new Date(exchange.created_at).getTime();
        return (
          time < cursorTime || (time === cursorTime && exchange.id < cursor.id)
        );
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      });
    return rows.slice(0, limit + 1).map((row) => this.joined(row));
  }
}

class FakeConnectionsRepository {
  constructor(private readonly store: FakeStore) {}

  async areConnected(a: string, b: string): Promise<boolean> {
    const [low, high] = normalizePair(a, b);
    return [...this.store.connections.values()].some(
      (row) => row.user_low_id === low && row.user_high_id === high,
    );
  }

  async findConnection(
    _client: unknown,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    const [low, high] = normalizePair(a, b);
    for (const row of this.store.connections.values()) {
      if (row.user_low_id === low && row.user_high_id === high) {
        return { ...row };
      }
    }
    return null;
  }

  async insertConnection(
    _client: unknown,
    a: string,
    b: string,
  ): Promise<{ connection: ConnectionRecord; created: boolean }> {
    const [low, high] = normalizePair(a, b);
    const existing = await this.findConnection(null, low, high);
    if (existing) {
      return { connection: existing, created: false };
    }
    const connection: ConnectionRecord = {
      id: randomUUID(),
      user_low_id: low,
      user_high_id: high,
      created_at: this.store.nextTime(),
    };
    this.store.connections.set(connection.id, connection);
    return { connection: { ...connection }, created: true };
  }

  async deleteConnection(
    _client: unknown,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    const [low, high] = normalizePair(a, b);
    for (const [id, row] of this.store.connections.entries()) {
      if (row.user_low_id === low && row.user_high_id === high) {
        this.store.connections.delete(id);
        return { ...row };
      }
    }
    return null;
  }

  async listForUser(
    userId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<ConnectionWithUserRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows = [...this.store.connections.values()]
      .filter(
        (row) => row.user_low_id === userId || row.user_high_id === userId,
      )
      .filter((row) => {
        if (cursorTime === null || cursor === null) {
          return true;
        }
        const time = new Date(row.created_at).getTime();
        return time < cursorTime || (time === cursorTime && row.id < cursor.id);
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1);

    return rows.map((row) => {
      const otherId =
        row.user_low_id === userId ? row.user_high_id : row.user_low_id;
      const other = this.store.users.get(otherId);
      if (!other) {
        throw new Error('Missing connection user');
      }
      return {
        ...row,
        user_id: other.id,
        username: other.username,
        display_name: other.displayName,
        bio: other.bio,
        avatar_url: other.avatarUrl,
      };
    });
  }
}

class FakeOutboxService {
  failNext = false;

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
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Outbox unavailable');
    }
    const id = randomUUID();
    this.store.events.push({
      id,
      topic: 'connection.events',
      eventKey: input.key,
      envelope: {
        eventId: id,
        eventType: input.eventType,
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        producer: input.producer,
        key: input.key,
        payload: input.payload,
      },
    });
    return id;
  }
}

class FakeDatabaseService {
  private queue: Promise<void> = Promise.resolve();
  private readonly client = {};
  ping = jest.fn().mockResolvedValue(undefined);
  getPool = jest.fn().mockReturnValue({});

  constructor(private readonly store: FakeStore) {}

  /**
   * Serialize fake transactions like concurrent SELECT ... FOR UPDATE locks
   * do in PostgreSQL, and roll back to the snapshot on error.
   */
  async withTransaction<T>(work: (client: never) => Promise<T>): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.queue;
    this.queue = previous.then(() => gate);
    await previous;
    const snapshot = this.store.snapshot();
    try {
      return await work(this.client as never);
    } catch (error) {
      this.store.restore(snapshot);
      throw error;
    } finally {
      release();
    }
  }
}

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userSuspended = '44444444-4444-4444-8444-444444444444';
const userE = '55555555-5555-4555-8555-555555555555';
const missingUser = '99999999-9999-4999-8999-999999999999';

const store = new FakeStore();
const authRepository = new FakeAuthRepository();
const exchangeRepository = new FakeLemonExchangeRepository(store);
const connectionsRepository = new FakeConnectionsRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const messagingStore = new FakeMessagingStore();
const messagingRepository = new FakeMessagingRepository(messagingStore);
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

describe('Lemon Exchange and Connections HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();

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
      .overrideProvider(LemonExchangeRepository)
      .useValue(exchangeRepository)
      .overrideProvider(ConnectionsRepository)
      .useValue(connectionsRepository)
      .overrideProvider(MessagingRepository)
      .useValue(messagingRepository)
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
  });

  beforeEach(async () => {
    authRepository.users.clear();
    authRepository.sessions.clear();
    tokens.clear();
    store.users.clear();
    store.blocks.clear();
    store.exchanges.clear();
    store.connections.clear();
    store.events = [];
    messagingStore.reset();
    outbox.failNext = false;

    authRepository.addUser({ id: userA, username: 'mekdes_alemu' });
    authRepository.addUser({ id: userB, username: 'dawit_kebede' });
    authRepository.addUser({ id: userC, username: 'selam_tadesse' });
    authRepository.addUser({ id: userE, username: 'outsider_user' });

    store.seedUser({
      id: userA,
      username: 'mekdes_alemu',
      displayName: 'Mekdes Alemu',
      bio: 'Mekdes bio',
      avatarUrl: '/media/avatars/mekdes.png',
      status: 'active',
    });
    store.seedUser({
      id: userB,
      username: 'dawit_kebede',
      displayName: 'Dawit Kebede',
      bio: 'Dawit bio',
      avatarUrl: null,
      status: 'active',
    });
    store.seedUser({
      id: userC,
      username: 'selam_tadesse',
      displayName: 'Selam Tadesse',
      bio: null,
      avatarUrl: null,
      status: 'active',
    });
    store.seedUser({
      id: userSuspended,
      username: 'suspended_user',
      displayName: 'Suspended User',
      bio: null,
      avatarUrl: null,
      status: 'suspended',
    });
    store.seedUser({
      id: userE,
      username: 'outsider_user',
      displayName: 'Outsider User',
      bio: null,
      avatarUrl: null,
      status: 'active',
    });

    for (const userId of [userA, userB, userC, userE]) {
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

  function sendLemon(
    fromId: string,
    toId: string,
    message?: string,
  ): supertest.Test {
    return request(app.getHttpServer())
      .post('/api/v1/lemon-exchanges')
      .set('Authorization', `Bearer ${tokenFor(fromId)}`)
      .send({ recipientId: toId, ...(message ? { message } : {}) });
  }

  function acceptExchange(userId: string, exchangeId: string): supertest.Test {
    return request(app.getHttpServer())
      .post(`/api/v1/lemon-exchanges/${exchangeId}/accept`)
      .set('Authorization', `Bearer ${tokenFor(userId)}`);
  }

  async function connect(a: string, b: string): Promise<string> {
    const sent = await sendLemon(a, b).expect(201);
    await acceptExchange(b, sent.body.id).expect(200);
    return sent.body.id as string;
  }

  describe('send a lemon', () => {
    it('requires authentication', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/lemon-exchanges')
        .send({ recipientId: userB });
      expect(response.status).toBe(401);
    });

    it('creates a pending exchange without creating a connection', async () => {
      const response = await sendLemon(
        userA,
        userB,
        '  Sharing a lemon with you.  ',
      ).expect(201);

      expect(response.body).toMatchObject({
        status: 'pending',
        message: 'Sharing a lemon with you.',
        direction: 'outgoing',
        respondedAt: null,
        sender: {
          id: userA,
          username: 'mekdes_alemu',
          displayName: 'Mekdes Alemu',
        },
        recipient: {
          id: userB,
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
        },
      });
      expect(typeof response.body.id).toBe('string');
      expect(typeof response.body.createdAt).toBe('string');

      // Sending does not create a connection.
      expect(store.connections.size).toBe(0);
      const tokenA = await tokenFor(userA);
      const connections = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(connections.body).toEqual({ items: [], nextCursor: null });

      // Notification event is written to the outbox with ids only.
      expect(store.events).toHaveLength(1);
      expect(store.events[0].topic).toBe('connection.events');
      expect(store.events[0].eventKey).toBe(response.body.id);
      expect(store.events[0].envelope).toMatchObject({
        eventType: 'exchange.requested',
        eventVersion: 1,
        producer: 'lemon-exchange',
        key: response.body.id,
        payload: {
          exchangeId: response.body.id,
          senderId: userA,
          recipientId: userB,
        },
      });
      expect(JSON.stringify(store.events[0].envelope.payload)).not.toContain(
        'Sharing a lemon',
      );
    });

    it('rejects self exchanges', async () => {
      const response = await sendLemon(userA, userA).expect(400);
      expect(response.body.code).toBe('SELF_EXCHANGE_NOT_ALLOWED');
      expect(store.exchanges.size).toBe(0);
    });

    it('rejects unknown and inactive recipients', async () => {
      const unknown = await sendLemon(userA, missingUser).expect(404);
      expect(unknown.body.code).toBe('RECIPIENT_NOT_FOUND');

      const suspended = await sendLemon(userA, userSuspended).expect(404);
      expect(suspended.body.code).toBe('RECIPIENT_NOT_FOUND');
      expect(store.exchanges.size).toBe(0);
    });

    it('rejects invalid payloads', async () => {
      const missing = await sendLemon(userA, 'not-a-uuid').expect(400);
      expect(missing.body.code).toBe('VALIDATION_ERROR');

      const longMessage = await sendLemon(userA, userB, 'x'.repeat(301)).expect(
        400,
      );
      expect(longMessage.body.code).toBe('VALIDATION_ERROR');
    });

    it('blocks exchanges between users who blocked each other in either direction', async () => {
      store.block(userA, userB);
      const forward = await sendLemon(userA, userB).expect(403);
      expect(forward.body.code).toBe('EXCHANGE_BLOCKED');

      const reverse = await sendLemon(userB, userA).expect(403);
      expect(reverse.body.code).toBe('EXCHANGE_BLOCKED');
      expect(store.exchanges.size).toBe(0);
    });

    it('rejects duplicate pending requests in the same or opposite direction', async () => {
      await sendLemon(userA, userB).expect(201);

      const duplicate = await sendLemon(userA, userB).expect(409);
      expect(duplicate.body.code).toBe('EXCHANGE_ALREADY_PENDING');

      const opposite = await sendLemon(userB, userA).expect(409);
      expect(opposite.body.code).toBe('EXCHANGE_ALREADY_PENDING');
      expect(store.exchanges.size).toBe(1);
    });

    it('rejects a request between users who are already connected', async () => {
      await connect(userA, userB);

      const response = await sendLemon(userA, userB).expect(409);
      expect(response.body.code).toBe('ALREADY_CONNECTED');
    });
  });

  describe('view incoming, outgoing, history, and status', () => {
    it('lists incoming, outgoing, both, and filters by status', async () => {
      const first = await sendLemon(userA, userB).expect(201);
      const second = await sendLemon(userC, userA).expect(201);

      const tokenA = await tokenFor(userA);

      const incoming = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?direction=incoming')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(
        incoming.body.items.map((item: { id: string }) => item.id),
      ).toEqual([second.body.id]);
      expect(incoming.body.items[0].direction).toBe('incoming');
      expect(incoming.body.items[0].sender.id).toBe(userC);
      expect(incoming.body.items[0].recipient.id).toBe(userA);
      expect(incoming.body.nextCursor).toBeNull();

      const outgoing = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?direction=outgoing')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(
        outgoing.body.items.map((item: { id: string }) => item.id),
      ).toEqual([first.body.id]);
      expect(outgoing.body.items[0].direction).toBe('outgoing');

      const all = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(all.body.items).toHaveLength(2);

      await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${second.body.id}/accept`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      const pendingOnly = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?status=pending')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(
        pendingOnly.body.items.map((item: { id: string }) => item.id),
      ).toEqual([first.body.id]);

      const acceptedOnly = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?status=accepted')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(
        acceptedOnly.body.items.map((item: { id: string }) => item.id),
      ).toEqual([second.body.id]);
      expect(acceptedOnly.body.items[0].status).toBe('accepted');

      // An outsider sees none of these exchanges.
      const tokenE = await tokenFor(userE);
      const outsider = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges')
        .set('Authorization', `Bearer ${tokenE}`)
        .expect(200);
      expect(outsider.body.items).toEqual([]);
    });

    it('paginates with nextCursor', async () => {
      await sendLemon(userA, userB).expect(201);
      await sendLemon(userA, userC).expect(201);
      await sendLemon(userA, userE).expect(201);

      const tokenA = await tokenFor(userA);
      const firstPage = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?direction=outgoing&limit=2')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(firstPage.body.items).toHaveLength(2);
      expect(typeof firstPage.body.nextCursor).toBe('string');

      const secondPage = await request(app.getHttpServer())
        .get(
          `/api/v1/lemon-exchanges?direction=outgoing&limit=2&cursor=${encodeURIComponent(
            firstPage.body.nextCursor,
          )}`,
        )
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(secondPage.body.items).toHaveLength(1);
      expect(secondPage.body.nextCursor).toBeNull();

      const ids = [
        ...firstPage.body.items.map((item: { id: string }) => item.id),
        ...secondPage.body.items.map((item: { id: string }) => item.id),
      ];
      expect(new Set(ids).size).toBe(3);

      const badCursor = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges?cursor=not-a-cursor')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(400);
      expect(badCursor.body.code).toBe('VALIDATION_ERROR');
    });

    it('allows only participants to read one exchange', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      const tokenA = await tokenFor(userA);
      const tokenB = await tokenFor(userB);
      const tokenE = await tokenFor(userE);

      const asSender = await request(app.getHttpServer())
        .get(`/api/v1/lemon-exchanges/${sent.body.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(asSender.body.direction).toBe('outgoing');
      expect(asSender.body.status).toBe('pending');

      const asRecipient = await request(app.getHttpServer())
        .get(`/api/v1/lemon-exchanges/${sent.body.id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(asRecipient.body.direction).toBe('incoming');

      const asOutsider = await request(app.getHttpServer())
        .get(`/api/v1/lemon-exchanges/${sent.body.id}`)
        .set('Authorization', `Bearer ${tokenE}`)
        .expect(403);
      expect(asOutsider.body.code).toBe('EXCHANGE_FORBIDDEN');

      const missing = await request(app.getHttpServer())
        .get(`/api/v1/lemon-exchanges/${missingUser}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
      expect(missing.body.code).toBe('EXCHANGE_NOT_FOUND');
    });
  });

  describe('accept a lemon', () => {
    it('creates the connection only after recipient acceptance', async () => {
      const sent = await sendLemon(userA, userB).expect(201);
      expect(store.connections.size).toBe(0);

      const accepted = await acceptExchange(userB, sent.body.id).expect(200);
      expect(accepted.body).toMatchObject({
        id: sent.body.id,
        status: 'accepted',
        direction: 'incoming',
      });
      expect(typeof accepted.body.respondedAt).toBe('string');
      // Acceptance also creates the private conversation for the pair.
      expect(typeof accepted.body.conversationId).toBe('string');
      expect(messagingStore.conversations.size).toBe(1);
      expect(messagingStore.members.size).toBe(2);

      // Exactly one connection row exists for the normalized pair.
      expect(store.connections.size).toBe(1);
      const [connection] = [...store.connections.values()];
      const [low, high] = normalizePair(userA, userB);
      expect(connection.user_low_id).toBe(low);
      expect(connection.user_high_id).toBe(high);

      const tokenA = await tokenFor(userA);
      const tokenB = await tokenFor(userB);
      const listA = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(listA.body.items).toHaveLength(1);
      expect(listA.body.items[0]).toMatchObject({
        user: {
          id: userB,
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
          bio: 'Dawit bio',
          avatarUrl: null,
        },
      });

      const listB = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(listB.body.items).toHaveLength(1);
      expect(listB.body.items[0].user.id).toBe(userA);

      // Notification events for the acceptance and the new connection.
      const eventTypes = store.events.map((event) => event.envelope.eventType);
      expect(eventTypes).toEqual([
        'exchange.requested',
        'exchange.accepted',
        'connection.created',
      ]);
      const connectionEvent = store.events[2];
      expect(connectionEvent.envelope.payload).toMatchObject({
        connectionId: connection.id,
        userLowId: low,
        userHighId: high,
        exchangeId: sent.body.id,
      });
    });

    it('rejects acceptance by the sender or any other user', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      const bySender = await acceptExchange(userA, sent.body.id).expect(403);
      expect(bySender.body.code).toBe('EXCHANGE_FORBIDDEN');

      const byOutsider = await acceptExchange(userE, sent.body.id).expect(403);
      expect(byOutsider.body.code).toBe('EXCHANGE_FORBIDDEN');

      // State is unchanged.
      expect(store.connections.size).toBe(0);
      expect(store.exchanges.get(sent.body.id)?.status).toBe('pending');
      expect(store.events).toHaveLength(1);
    });

    it('rejects acceptance by the sender on an already accepted exchange', async () => {
      const sent = await sendLemon(userA, userB).expect(201);
      await acceptExchange(userB, sent.body.id).expect(200);

      const bySender = await acceptExchange(userA, sent.body.id).expect(403);
      expect(bySender.body.code).toBe('EXCHANGE_FORBIDDEN');
    });

    it('is idempotent for repeated and concurrent accepts', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      const results = await Promise.all([
        acceptExchange(userB, sent.body.id),
        acceptExchange(userB, sent.body.id),
      ]);
      expect(results.map((response) => response.status)).toEqual([200, 200]);
      expect(results[0].body.status).toBe('accepted');
      expect(results[1].body.status).toBe('accepted');
      expect(store.connections.size).toBe(1);
      expect(
        store.events.filter(
          (event) => event.envelope.eventType === 'connection.created',
        ),
      ).toHaveLength(1);

      const again = await acceptExchange(userB, sent.body.id).expect(200);
      expect(again.body.status).toBe('accepted');
      expect(again.body.conversationId).toBe(results[0].body.conversationId);
      expect(store.connections.size).toBe(1);
      expect(messagingStore.conversations.size).toBe(1);

      const tokenB = await tokenFor(userB);
      const connections = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(connections.body.items).toHaveLength(1);
    });

    it('refuses acceptance after a block is created', async () => {
      const sent = await sendLemon(userA, userB).expect(201);
      store.block(userB, userA);

      const blocked = await acceptExchange(userB, sent.body.id).expect(403);
      expect(blocked.body.code).toBe('EXCHANGE_BLOCKED');
      expect(store.connections.size).toBe(0);
      expect(store.exchanges.get(sent.body.id)?.status).toBe('pending');
    });

    it('does not create a connection when the outbox write fails', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      // Fail the connection.created outbox insert after the connection insert.
      const originalRecord = outbox.record.bind(outbox);
      let calls = 0;
      const spy = jest
        .spyOn(outbox, 'record')
        .mockImplementation((client, input) => {
          calls += 1;
          if (calls === 2) {
            return Promise.reject(new Error('Outbox unavailable'));
          }
          return originalRecord(client, input);
        });

      try {
        await acceptExchange(userB, sent.body.id).expect(500);
      } finally {
        spy.mockRestore();
      }

      expect(store.connections.size).toBe(0);
      expect(store.exchanges.get(sent.body.id)?.status).toBe('pending');
      expect(store.events).toHaveLength(1);
    });
  });

  describe('decline and cancel', () => {
    it('lets the recipient decline without creating a connection', async () => {
      const sent = await sendLemon(userA, userB).expect(201);
      const tokenB = await tokenFor(userB);

      const declined = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/decline`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(declined.body.status).toBe('declined');
      expect(declined.body.direction).toBe('incoming');
      expect(typeof declined.body.respondedAt).toBe('string');
      expect(store.connections.size).toBe(0);

      expect(store.events.map((event) => event.envelope.eventType)).toEqual([
        'exchange.requested',
        'exchange.declined',
      ]);

      // Declining again is idempotent.
      const again = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/decline`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(again.body.status).toBe('declined');
      expect(store.events).toHaveLength(2);

      // Accepting after decline is a conflict.
      const acceptAfter = await acceptExchange(userB, sent.body.id).expect(409);
      expect(acceptAfter.body.code).toBe('EXCHANGE_NOT_PENDING');

      // The sender can send a new lemon and the history keeps both rows.
      const second = await sendLemon(userA, userB).expect(201);
      expect(second.body.id).not.toBe(sent.body.id);
      const tokenA = await tokenFor(userA);
      const history = await request(app.getHttpServer())
        .get('/api/v1/lemon-exchanges')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(history.body.items).toHaveLength(2);
    });

    it('rejects decline by the sender or an outsider', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      const tokenA = await tokenFor(userA);
      const bySender = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/decline`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(403);
      expect(bySender.body.code).toBe('EXCHANGE_FORBIDDEN');

      const tokenE = await tokenFor(userE);
      const byOutsider = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/decline`)
        .set('Authorization', `Bearer ${tokenE}`)
        .expect(403);
      expect(byOutsider.body.code).toBe('EXCHANGE_FORBIDDEN');

      expect(store.exchanges.get(sent.body.id)?.status).toBe('pending');
    });

    it('rejects decline after acceptance', async () => {
      const sent = await sendLemon(userA, userB).expect(201);
      await acceptExchange(userB, sent.body.id).expect(200);

      const tokenB = await tokenFor(userB);
      const response = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/decline`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(409);
      expect(response.body.code).toBe('EXCHANGE_NOT_PENDING');
    });

    it('lets only the sender cancel a pending exchange', async () => {
      const sent = await sendLemon(userA, userB).expect(201);

      const tokenB = await tokenFor(userB);
      const byRecipient = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/cancel`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);
      expect(byRecipient.body.code).toBe('EXCHANGE_FORBIDDEN');

      const tokenA = await tokenFor(userA);
      const cancelled = await request(app.getHttpServer())
        .post(`/api/v1/lemon-exchanges/${sent.body.id}/cancel`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect(store.events.map((event) => event.envelope.eventType)).toContain(
        'exchange.cancelled',
      );

      const acceptAfter = await acceptExchange(userB, sent.body.id).expect(409);
      expect(acceptAfter.body.code).toBe('EXCHANGE_NOT_PENDING');

      // A new request is allowed once the old pending one is cancelled.
      await sendLemon(userB, userA).expect(201);
    });
  });

  describe('manage connections', () => {
    it('requires authentication for connection endpoints', async () => {
      await request(app.getHttpServer()).get('/api/v1/connections').expect(401);
      await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userB}`)
        .expect(401);
    });

    it('removes a connection for both users and keeps exchange history', async () => {
      const exchangeId = await connect(userA, userB);

      const tokenA = await tokenFor(userA);
      const remove = await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userB}`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect(remove.status).toBe(204);
      expect(store.connections.size).toBe(0);

      expect(store.events[store.events.length - 1].envelope).toMatchObject({
        eventType: 'connection.removed',
        producer: 'connections',
        payload: { actorId: userA },
      });

      const tokenB = await tokenFor(userB);
      const listB = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(listB.body.items).toEqual([]);

      const history = await request(app.getHttpServer())
        .get(`/api/v1/lemon-exchanges/${exchangeId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(history.body.status).toBe('accepted');

      const secondRemove = await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userB}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
      expect(secondRemove.body.code).toBe('CONNECTION_NOT_FOUND');

      // After removal, the pair can exchange lemons again and reconnect.
      const again = await sendLemon(userA, userB).expect(201);
      await acceptExchange(userB, again.body.id).expect(200);
      expect(store.connections.size).toBe(1);
    });

    it('lets either side remove a connection', async () => {
      await connect(userA, userB);
      const tokenB = await tokenFor(userB);
      await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userA}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(204);
      expect(store.connections.size).toBe(0);
    });

    it('returns 404 when removing a connection that does not exist', async () => {
      const tokenA = await tokenFor(userA);
      const notConnected = await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userC}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
      expect(notConnected.body.code).toBe('CONNECTION_NOT_FOUND');

      const self = await request(app.getHttpServer())
        .delete(`/api/v1/connections/${userA}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);
      expect(self.body.code).toBe('CONNECTION_NOT_FOUND');

      const invalid = await request(app.getHttpServer())
        .delete('/api/v1/connections/not-a-uuid')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(400);
      expect(invalid.body.code).toBe('VALIDATION_ERROR');
    });
  });
});
