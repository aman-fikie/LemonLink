import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import { configureApp } from '../bootstrap';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { FakeAuthRepository } from '../messaging/testing/messaging-fakes';
import { NotificationsRepository } from './notifications.repository';
import type { NotificationRecord } from './notifications.types';
import {
  FakeNotificationDatabaseService,
  FakeNotificationsRepository,
  FakeNotificationStore,
} from './testing/notifications-fakes';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const missingId = '99999999-9999-4999-8999-999999999999';

const store = new FakeNotificationStore();
const authRepository = new FakeAuthRepository();
const repository = new FakeNotificationsRepository(store);
const database = new FakeNotificationDatabaseService(store);
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

function seed(): void {
  authRepository.addUser({
    id: userA,
    username: 'mekdes_alemu',
    display_name: 'Mekdes Alemu',
  });
  authRepository.addUser({
    id: userB,
    username: 'dawit_kebede',
    display_name: 'Dawit Kebede',
  });
  store.seedUser({
    id: userA,
    username: 'mekdes_alemu',
    displayName: 'Mekdes Alemu',
    avatarUrl: '/media/avatars/mekdes.png',
  });
  store.seedUser({
    id: userB,
    username: 'dawit_kebede',
    displayName: 'Dawit Kebede',
  });
}

function seedNotification(
  userId: string,
  overrides: Partial<{
    type: NotificationRecord['type'];
    actorId: string | null;
    entityType: string | null;
    entityId: string | null;
    payload: Record<string, unknown>;
    title: string;
    body: string;
    readAt: Date | null;
  }> = {},
): NotificationRecord {
  const id = randomUUID();
  const createdAt = store.nextTime();
  const record: NotificationRecord = {
    id,
    user_id: userId,
    type: overrides.type ?? 'message_received',
    actor_id: overrides.actorId === undefined ? userA : overrides.actorId,
    entity_type: overrides.entityType ?? 'conversation',
    entity_id: overrides.entityId ?? randomUUID(),
    payload: overrides.payload ?? { conversationId: 'conv-1' },
    title: overrides.title ?? 'New message',
    body: overrides.body ?? 'You received a new message.',
    read_at: overrides.readAt ?? null,
    push_sent_at: null,
    push_attempts: 0,
    push_last_error: null,
    created_at: createdAt,
  };
  store.notifications.set(id, record);
  return record;
}

describe('Notifications HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const auth = (userId: string) => ({
    Authorization: `Bearer ${tokens.get(userId)}`,
  });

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
      .overrideProvider(NotificationsRepository)
      .useValue(repository)
      .overrideProvider(AuthRepository)
      .useValue(authRepository)
      .overrideProvider(KafkaService)
      .useValue(kafka)
      .overrideProvider(RedisService)
      .useValue(redis)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    tokenService = app.get(TokenService);

    seed();
    for (const userId of [userA, userB]) {
      const sessionId = randomUUID();
      authRepository.sessions.set(sessionId, { id: sessionId, userId });
      tokens.set(
        userId,
        await tokenService.signAccessToken({
          sub: userId,
          sid: sessionId,
          role: 'user',
        }),
      );
    }
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    store.notifications.clear();
    store.devices.clear();
  });

  describe('list and unread state', () => {
    it('requires authentication', async () => {
      await http().get('/api/v1/notifications').expect(401);
      await http().get('/api/v1/notifications/unread-count').expect(401);
      await http().post('/api/v1/devices').send({}).expect(401);
    });

    it('lists only my notifications newest first with actor and unread count', async () => {
      const older = seedNotification(userA, {
        type: 'exchange_requested',
        actorId: userB,
        entityType: 'exchange',
        entityId: randomUUID(),
        payload: { exchangeId: 'exchange-1' },
      });
      const newer = seedNotification(userA, {
        type: 'message_received',
        actorId: userB,
        entityType: 'conversation',
        entityId: randomUUID(),
        payload: { conversationId: 'conversation-1', messageId: 'message-1' },
      });
      seedNotification(userB, { type: 'missed_call', actorId: userA });

      const response = await http()
        .get('/api/v1/notifications')
        .set(auth(userA))
        .expect(200);
      expect(
        response.body.items.map((item: { id: string }) => item.id),
      ).toEqual([newer.id, older.id]);
      expect(response.body.unreadCount).toBe(2);
      expect(response.body.nextCursor).toBeNull();
      expect(response.body.items[0]).toMatchObject({
        id: newer.id,
        type: 'message_received',
        readAt: null,
        actor: {
          id: userB,
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
          avatarUrl: null,
        },
        payload: { conversationId: 'conversation-1', messageId: 'message-1' },
      });
    });

    it('paginates with an opaque cursor', async () => {
      const first = seedNotification(userA);
      const second = seedNotification(userA);
      const third = seedNotification(userA);

      const page1 = await http()
        .get('/api/v1/notifications?limit=2')
        .set(auth(userA))
        .expect(200);
      expect(page1.body.items.map((i: { id: string }) => i.id)).toEqual([
        third.id,
        second.id,
      ]);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(`/api/v1/notifications?limit=2&cursor=${page1.body.nextCursor}`)
        .set(auth(userA))
        .expect(200);
      expect(page2.body.items.map((i: { id: string }) => i.id)).toEqual([
        first.id,
      ]);
      expect(page2.body.nextCursor).toBeNull();
    });

    it('rejects invalid list limits and cursors', async () => {
      await http()
        .get('/api/v1/notifications?limit=100')
        .set(auth(userA))
        .expect(400);
      await http()
        .get('/api/v1/notifications?cursor=not-a-cursor')
        .set(auth(userA))
        .expect(400);
    });

    it('marks one notification read idempotently and hides other users rows', async () => {
      const mine = seedNotification(userA);
      const theirs = seedNotification(userB);

      const otherAttempt = await http()
        .patch(`/api/v1/notifications/${theirs.id}/read`)
        .set(auth(userA))
        .expect(404);
      expect(otherAttempt.body.code).toBe('NOTIFICATION_NOT_FOUND');
      expect(store.notifications.get(theirs.id)?.read_at).toBeNull();

      const first = await http()
        .patch(`/api/v1/notifications/${mine.id}/read`)
        .set(auth(userA))
        .expect(200);
      expect(first.body.readAt).toEqual(expect.any(String));
      const firstReadAt = first.body.readAt;

      const second = await http()
        .patch(`/api/v1/notifications/${mine.id}/read`)
        .set(auth(userA))
        .expect(200);
      expect(second.body.readAt).toBe(firstReadAt);

      const count = await http()
        .get('/api/v1/notifications/unread-count')
        .set(auth(userA))
        .expect(200);
      expect(count.body.unreadCount).toBe(0);
    });

    it('marks all my notifications read without touching another user', async () => {
      seedNotification(userA);
      seedNotification(userA);
      const theirs = seedNotification(userB);

      const response = await http()
        .post('/api/v1/notifications/read-all')
        .set(auth(userA))
        .expect(200);
      expect(response.body).toEqual({ updated: 2, unreadCount: 0 });
      expect(store.notifications.get(theirs.id)?.read_at).toBeNull();
      const count = await http()
        .get('/api/v1/notifications/unread-count')
        .set(auth(userA))
        .expect(200);
      expect(count.body.unreadCount).toBe(0);
    });
  });

  describe('push device registration', () => {
    it('registers a UnifiedPush endpoint and an APNs token', async () => {
      const unified = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({
          provider: 'unifiedpush',
          endpoint: 'https://push.example.test/lemonlink/topic-abc123',
        })
        .expect(201);
      expect(unified.body).toMatchObject({
        provider: 'unifiedpush',
        endpoint: 'https://push.example.test/lemonlink/topic-abc123',
      });
      expect(unified.body.id).toEqual(expect.any(String));

      const apns = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({
          provider: 'apns',
          endpoint: 'a'.repeat(64),
        })
        .expect(201);
      expect(apns.body.provider).toBe('apns');
      expect(store.devices.size).toBe(2);
    });

    it('rejects unsupported providers and invalid endpoints', async () => {
      const badProvider = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({ provider: 'fcm', endpoint: 'https://push.example.test/a' })
        .expect(400);
      expect(badProvider.body.code).toBe('VALIDATION_ERROR');

      const badUrl = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({ provider: 'unifiedpush', endpoint: 'not-a-url' })
        .expect(400);
      expect(badUrl.body.code).toBe('VALIDATION_ERROR');

      const badScheme = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({
          provider: 'unifiedpush',
          endpoint: 'ftp://push.example.test/a',
        })
        .expect(400);
      expect(badScheme.body.code).toBe('VALIDATION_ERROR');

      const badToken = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({ provider: 'apns', endpoint: 'short' })
        .expect(400);
      expect(badToken.body.code).toBe('VALIDATION_ERROR');
      expect(store.devices.size).toBe(0);
    });

    it('reassigns an existing endpoint to the new owner and refreshes it', async () => {
      const created = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({
          provider: 'unifiedpush',
          endpoint: 'https://push.example.test/lemonlink/shared-device',
        })
        .expect(201);

      const reassigned = await http()
        .post('/api/v1/devices')
        .set(auth(userB))
        .send({
          provider: 'unifiedpush',
          endpoint: 'https://push.example.test/lemonlink/shared-device',
        })
        .expect(201);
      expect(reassigned.body.id).toBe(created.body.id);
      expect(store.devices.get(created.body.id)?.user_id).toBe(userB);
      expect(store.devices.size).toBe(1);
    });

    it('removes only my device', async () => {
      const created = await http()
        .post('/api/v1/devices')
        .set(auth(userA))
        .send({
          provider: 'unifiedpush',
          endpoint: 'https://push.example.test/lemonlink/topic-remove',
        })
        .expect(201);

      const forbidden = await http()
        .delete(`/api/v1/devices/${created.body.id}`)
        .set(auth(userB))
        .expect(404);
      expect(forbidden.body.code).toBe('DEVICE_NOT_FOUND');
      expect(store.devices.size).toBe(1);

      await http()
        .delete(`/api/v1/devices/${created.body.id}`)
        .set(auth(userA))
        .expect(204);
      expect(store.devices.size).toBe(0);

      const missing = await http()
        .delete(`/api/v1/devices/${missingId}`)
        .set(auth(userA))
        .expect(404);
      expect(missing.body.code).toBe('DEVICE_NOT_FOUND');
    });
  });
});
