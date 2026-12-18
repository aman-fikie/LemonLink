import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type supertest from 'supertest';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import { configureApp } from '../bootstrap';
import { ConnectionsRepository } from '../connections/connections.repository';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { PresenceService } from '../realtime/presence.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { setupSwagger } from '../swagger';
import { MessagingRepository } from './messaging.repository';
import {
  FakeAuthRepository,
  FakeConnectionsRepository,
  FakeDatabaseService,
  FakeMessagingRepository,
  FakeMessagingStore,
  FakeOutboxService,
  FakePresenceService,
  FakeRealtimeBus,
} from './testing/messaging-fakes';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userE = '55555555-5555-4555-8555-555555555555';
const userSuspended = '44444444-4444-4444-8444-444444444444';
const missingUser = '99999999-9999-4999-8999-999999999999';
const missingMessage = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const store = new FakeMessagingStore();
const authRepository = new FakeAuthRepository();
const messagingRepository = new FakeMessagingRepository(store);
const connectionsRepository = new FakeConnectionsRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const presence = new FakePresenceService();
const realtimeBus = new FakeRealtimeBus();
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

function seedUsers(): void {
  const users: Array<{
    id: string;
    username: string;
    displayName: string;
    status?: 'active' | 'suspended';
  }> = [
    { id: userA, username: 'mekdes_alemu', displayName: 'Mekdes Alemu' },
    { id: userB, username: 'dawit_kebede', displayName: 'Dawit Kebede' },
    { id: userC, username: 'selam_tadesse', displayName: 'Selam Tadesse' },
    { id: userE, username: 'outsider_user', displayName: 'Outsider User' },
    {
      id: userSuspended,
      username: 'suspended_user',
      displayName: 'Suspended User',
      status: 'suspended',
    },
  ];
  for (const user of users) {
    authRepository.addUser({
      id: user.id,
      username: user.username,
      status: user.status ?? 'active',
    });
    store.seedUser({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.id === userA ? '/media/avatars/mekdes.png' : null,
      status: user.status ?? 'active',
    });
  }
}

describe('Private Messaging HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const auth = (userId: string) => ({
    Authorization: `Bearer ${tokens.get(userId)}`,
  });

  function openConversation(from: string, to: string): supertest.Test {
    return http()
      .post('/api/v1/conversations/direct')
      .set(auth(from))
      .send({ userId: to });
  }

  async function directConversationId(): Promise<string> {
    const response = await openConversation(userA, userB).expect(200);
    return response.body.id as string;
  }

  function send(
    from: string,
    conversationId: string,
    body: string,
    clientEventId?: string,
  ): supertest.Test {
    return http()
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(auth(from))
      .send(clientEventId ? { body, clientEventId } : { body });
  }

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
      .overrideProvider(ConnectionsRepository)
      .useValue(connectionsRepository)
      .overrideProvider(OutboxService)
      .useValue(outbox)
      .overrideProvider(MessagingRepository)
      .useValue(messagingRepository)
      .overrideProvider(PresenceService)
      .useValue(presence)
      .overrideProvider(RealtimeBus)
      .useValue(realtimeBus)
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
    store.reset();
    presence.reset();
    realtimeBus.events = [];

    seedUsers();
    store.connect(userA, userB);
    store.connect(userC, userE);

    for (const userId of [userA, userB, userC, userE]) {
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

  describe('conversation creation', () => {
    it('creates a direct conversation between connected users and reuses it', async () => {
      const first = await openConversation(userA, userB).expect(200);
      expect(first.body).toMatchObject({
        type: 'direct',
        otherUser: {
          id: userB,
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
          online: false,
        },
        lastMessage: null,
        unreadCount: 0,
      });
      expect(typeof first.body.id).toBe('string');

      const second = await openConversation(userB, userA).expect(200);
      expect(second.body.id).toBe(first.body.id);
      expect(store.conversations.size).toBe(1);
      expect(store.members.size).toBe(2);
    });

    it('rejects unconnected users with CONNECTION_REQUIRED', async () => {
      const response = await openConversation(userA, userC).expect(403);
      expect(response.body.code).toBe('CONNECTION_REQUIRED');
      expect(store.conversations.size).toBe(0);
    });

    it('rejects starting a conversation with yourself', async () => {
      const response = await openConversation(userA, userA).expect(400);
      expect(response.body.code).toBe('SELF_CONVERSATION_NOT_ALLOWED');
    });

    it('rejects an unknown or inactive user', async () => {
      store.connect(userA, missingUser);
      const unknown = await openConversation(userA, missingUser).expect(404);
      expect(unknown.body.code).toBe('USER_NOT_FOUND');

      store.connect(userA, userSuspended);
      const suspended = await openConversation(userA, userSuspended).expect(
        404,
      );
      expect(suspended.body.code).toBe('USER_NOT_FOUND');
    });

    it('rejects blocked pairs in both directions', async () => {
      store.block(userA, userB);
      const forward = await openConversation(userA, userB).expect(403);
      expect(forward.body.code).toBe('MESSAGING_BLOCKED');

      store.block(userA, userB);
      store.blocks.delete(`${userA}:${userB}`);
      store.block(userB, userA);
      const reverse = await openConversation(userA, userB).expect(403);
      expect(reverse.body.code).toBe('MESSAGING_BLOCKED');
    });

    it('requires authentication', async () => {
      await http()
        .post('/api/v1/conversations/direct')
        .send({ userId: userB })
        .expect(401);
    });
  });

  describe('sending messages', () => {
    it('sends a text message and records a messaging outbox event with ids only', async () => {
      const conversationId = await directConversationId();
      const response = await send(userA, conversationId, 'Selam Dawit!').expect(
        201,
      );
      expect(response.body).toMatchObject({
        conversationId,
        sender: { id: userA, username: 'mekdes_alemu' },
        type: 'text',
        body: 'Selam Dawit!',
        deleted: false,
        deliveredAt: null,
        readAt: null,
        status: 'sent',
      });
      expect(store.messages.size).toBe(1);
      expect(store.events).toHaveLength(1);
      expect(store.events[0]).toMatchObject({
        topic: 'messaging.events',
        eventKey: conversationId,
        envelope: {
          eventType: 'message.created',
          producer: 'messaging',
          payload: {
            messageId: response.body.id,
            conversationId,
            senderId: userA,
            recipientId: userB,
          },
        },
      });
      expect(JSON.stringify(store.events[0].envelope)).not.toContain(
        'Selam Dawit!',
      );
      expect(realtimeBus.events).toHaveLength(1);
      expect(realtimeBus.events[0].type).toBe('message.created');
    });

    it('marks the message delivered when the recipient is online', async () => {
      const conversationId = await directConversationId();
      presence.online.add(userB);
      const response = await send(
        userA,
        conversationId,
        'Are you there?',
      ).expect(201);
      expect(response.body.status).toBe('delivered');
      expect(response.body.deliveredAt).toEqual(expect.any(String));
      expect(response.body.readAt).toBeNull();
    });

    it('is idempotent for a repeated clientEventId', async () => {
      const conversationId = await directConversationId();
      const first = await send(
        userA,
        conversationId,
        'Once only',
        'evt-1',
      ).expect(201);
      const second = await send(
        userA,
        conversationId,
        'Once only',
        'evt-1',
      ).expect(201);
      expect(second.body.id).toBe(first.body.id);
      expect(store.messages.size).toBe(1);
      expect(store.events).toHaveLength(1);
      expect(realtimeBus.events).toHaveLength(1);

      // A different sender can use the same clientEventId without conflict.
      const fromB = await send(userB, conversationId, 'Reply', 'evt-1').expect(
        201,
      );
      expect(fromB.body.id).not.toBe(first.body.id);
      expect(store.messages.size).toBe(2);
    });

    it('trims the body and accepts Unicode Amharic text', async () => {
      const conversationId = await directConversationId();
      const trimmed = await send(userA, conversationId, '  Selam  ').expect(
        201,
      );
      expect(trimmed.body.body).toBe('Selam');

      const amharic = 'ሰላም ዳዊት! እንዴት ነህ?';
      const response = await send(userA, conversationId, amharic).expect(201);
      expect(response.body.body).toBe(amharic);
    });

    it('rejects empty and overlong bodies', async () => {
      const conversationId = await directConversationId();
      const empty = await send(userA, conversationId, '   ').expect(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');

      const long = await send(userA, conversationId, 'a'.repeat(4001)).expect(
        400,
      );
      expect(long.body.code).toBe('VALIDATION_ERROR');
      expect(store.messages.size).toBe(0);
    });

    it('rejects sending after the connection is removed', async () => {
      const conversationId = await directConversationId();
      store.disconnect(userA, userB);

      const fromA = await send(userA, conversationId, 'Still there?').expect(
        403,
      );
      expect(fromA.body.code).toBe('CONNECTION_REQUIRED');

      const fromB = await send(userB, conversationId, 'Hello?').expect(403);
      expect(fromB.body.code).toBe('CONNECTION_REQUIRED');
      expect(store.messages.size).toBe(0);

      // History stays readable for the members.
      await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userA))
        .expect(200);
    });

    it('rejects sending and reading when either user blocked the other', async () => {
      const conversationId = await directConversationId();
      await send(userA, conversationId, 'Before block').expect(201);
      store.block(userB, userA);

      const sendResponse = await send(
        userA,
        conversationId,
        'After block',
      ).expect(403);
      expect(sendResponse.body.code).toBe('MESSAGING_BLOCKED');

      const history = await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userA))
        .expect(403);
      expect(history.body.code).toBe('MESSAGING_BLOCKED');

      const detail = await http()
        .get(`/api/v1/conversations/${conversationId}`)
        .set(auth(userA))
        .expect(403);
      expect(detail.body.code).toBe('MESSAGING_BLOCKED');

      const list = await http()
        .get('/api/v1/conversations')
        .set(auth(userA))
        .expect(200);
      expect(list.body.items).toHaveLength(0);
    });

    it('rejects sending by a user who is not a participant', async () => {
      const conversationId = await directConversationId();
      const response = await send(userC, conversationId, 'Intruder').expect(
        404,
      );
      expect(response.body.code).toBe('CONVERSATION_NOT_FOUND');
      expect(store.messages.size).toBe(0);
    });
  });

  describe('history and delivery/read indicators', () => {
    it('paginates history newest first and includes tombstones', async () => {
      const conversationId = await directConversationId();
      const sentIds: string[] = [];
      for (let index = 1; index <= 5; index += 1) {
        const response = await send(
          userA,
          conversationId,
          `Message ${index}`,
        ).expect(201);
        sentIds.push(response.body.id as string);
      }
      // Delete the third message so it becomes a tombstone.
      await http()
        .delete(`/api/v1/messages/${sentIds[2]}`)
        .set(auth(userA))
        .expect(200);

      const page1 = await http()
        .get(`/api/v1/conversations/${conversationId}/messages?limit=2`)
        .set(auth(userB))
        .expect(200);
      expect(
        page1.body.items.map((m: { body: string | null }) => m.body),
      ).toEqual(['Message 5', 'Message 4']);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(
          `/api/v1/conversations/${conversationId}/messages?limit=2&cursor=${encodeURIComponent(
            page1.body.nextCursor,
          )}`,
        )
        .set(auth(userB))
        .expect(200);
      expect(page2.body.items[0]).toMatchObject({
        body: null,
        deleted: true,
      });
      expect(page2.body.items[0].deletedAt).toEqual(expect.any(String));
      expect(page2.body.items[1]).toMatchObject({
        body: 'Message 2',
        status: 'delivered',
      });

      const page3 = await http()
        .get(
          `/api/v1/conversations/${conversationId}/messages?limit=2&cursor=${encodeURIComponent(
            page2.body.nextCursor,
          )}`,
        )
        .set(auth(userB))
        .expect(200);
      expect(page3.body.items).toHaveLength(1);
      expect(page3.body.items[0].body).toBe('Message 1');
      expect(page3.body.nextCursor).toBeNull();
    });

    it('marks incoming messages delivered when history is loaded', async () => {
      const conversationId = await directConversationId();
      const message = await send(userA, conversationId, 'Deliver me').expect(
        201,
      );
      expect(message.body.status).toBe('sent');

      await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userB))
        .expect(200);

      const stored = store.messages.get(message.body.id);
      expect(stored?.delivered_at).not.toBeNull();
      const deliveredEvent = realtimeBus.events.find(
        (event) => event.type === 'messages.delivered',
      );
      expect(deliveredEvent).toBeDefined();
      expect(store.events).toHaveLength(1);
    });

    it('marks incoming messages read and publishes a read receipt', async () => {
      const conversationId = await directConversationId();
      const first = await send(userA, conversationId, 'One').expect(201);
      const second = await send(userA, conversationId, 'Two').expect(201);
      const reply = await send(userB, conversationId, 'My reply').expect(201);

      const receipt = await http()
        .patch(`/api/v1/conversations/${conversationId}/read`)
        .set(auth(userB))
        .send({ lastReadMessageId: first.body.id })
        .expect(200);
      expect(receipt.body).toMatchObject({
        conversationId,
        readerId: userB,
        messageIds: [first.body.id],
      });
      expect(receipt.body.readAt).toEqual(expect.any(String));

      expect(store.messages.get(first.body.id)?.read_at).not.toBeNull();
      expect(store.messages.get(second.body.id)?.read_at).toBeNull();
      // The reader's own message is never marked read by the reader.
      expect(store.messages.get(reply.body.id)?.read_at).toBeNull();

      const readEvent = realtimeBus.events.find(
        (event) => event.type === 'messages.read',
      );
      expect(readEvent).toMatchObject({
        conversationId,
        readerId: userB,
        messageIds: [first.body.id],
      });

      // Omitting lastReadMessageId marks every remaining incoming message.
      const rest = await http()
        .patch(`/api/v1/conversations/${conversationId}/read`)
        .set(auth(userB))
        .send({})
        .expect(200);
      expect(rest.body.messageIds).toEqual([second.body.id]);
      expect(store.messages.get(second.body.id)?.read_at).not.toBeNull();

      // History then shows the sender's messages as read.
      const history = await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userA))
        .expect(200);
      const statuses = new Map<string, string>(
        history.body.items.map((item: { id: string; status: string }) => [
          item.id,
          item.status,
        ]),
      );
      expect(statuses.get(first.body.id)).toBe('read');
      expect(statuses.get(second.body.id)).toBe('read');
    });

    it('rejects an anchor message from another conversation', async () => {
      const conversationId = await directConversationId();
      const otherConversationId = (
        await openConversation(userC, userE).expect(200)
      ).body.id as string;
      const foreign = await send(
        userC,
        otherConversationId,
        'Other chat',
      ).expect(201);
      const response = await http()
        .patch(`/api/v1/conversations/${conversationId}/read`)
        .set(auth(userB))
        .send({ lastReadMessageId: foreign.body.id })
        .expect(404);
      expect(response.body.code).toBe('MESSAGE_NOT_FOUND');
    });

    it('rejects unauthorized history access and bad cursors', async () => {
      const conversationId = await directConversationId();
      const forbidden = await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userC))
        .expect(404);
      expect(forbidden.body.code).toBe('CONVERSATION_NOT_FOUND');

      const detail = await http()
        .get(`/api/v1/conversations/${conversationId}`)
        .set(auth(userC))
        .expect(404);
      expect(detail.body.code).toBe('CONVERSATION_NOT_FOUND');

      const badCursor = await http()
        .get(
          `/api/v1/conversations/${conversationId}/messages?cursor=not-a-cursor`,
        )
        .set(auth(userA))
        .expect(400);
      expect(badCursor.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('message deletion', () => {
    it('lets the sender delete their own message as a tombstone', async () => {
      const conversationId = await directConversationId();
      const sent = await send(userA, conversationId, 'Oops').expect(201);

      const deleted = await http()
        .delete(`/api/v1/messages/${sent.body.id}`)
        .set(auth(userA))
        .expect(200);
      expect(deleted.body).toMatchObject({
        id: sent.body.id,
        body: null,
        mediaUrl: null,
        deleted: true,
        status: 'sent',
      });
      expect(deleted.body.deletedAt).toEqual(expect.any(String));
      expect(store.messages.get(sent.body.id)?.body).toBeNull();

      const outboxEvents = store.events.filter(
        (event) => event.envelope.eventType === 'message.deleted',
      );
      expect(outboxEvents).toHaveLength(1);
      expect(outboxEvents[0].envelope.payload).toEqual({
        messageId: sent.body.id,
        conversationId,
        senderId: userA,
        recipientId: userB,
      });
      expect(
        realtimeBus.events.filter((event) => event.type === 'message.deleted'),
      ).toHaveLength(1);

      // Repeat is idempotent and writes no new event.
      const repeated = await http()
        .delete(`/api/v1/messages/${sent.body.id}`)
        .set(auth(userA))
        .expect(200);
      expect(repeated.body.deleted).toBe(true);
      expect(store.events).toHaveLength(2); // message.created + one message.deleted

      // The other participant sees the tombstone in history.
      const history = await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set(auth(userB))
        .expect(200);
      expect(history.body.items[0]).toMatchObject({
        id: sent.body.id,
        body: null,
        deleted: true,
      });
    });

    it('rejects deleting someone else’s message', async () => {
      const conversationId = await directConversationId();
      const sent = await send(userA, conversationId, 'Mine').expect(201);

      const fromParticipant = await http()
        .delete(`/api/v1/messages/${sent.body.id}`)
        .set(auth(userB))
        .expect(403);
      expect(fromParticipant.body.code).toBe('MESSAGE_FORBIDDEN');

      const fromOutsider = await http()
        .delete(`/api/v1/messages/${sent.body.id}`)
        .set(auth(userC))
        .expect(403);
      expect(fromOutsider.body.code).toBe('MESSAGE_FORBIDDEN');

      expect(store.messages.get(sent.body.id)?.deleted_at).toBeNull();
      expect(store.messages.get(sent.body.id)?.body).toBe('Mine');
    });

    it('returns 404 for an unknown message', async () => {
      const response = await http()
        .delete(`/api/v1/messages/${missingMessage}`)
        .set(auth(userA))
        .expect(404);
      expect(response.body.code).toBe('MESSAGE_NOT_FOUND');
    });

    it('still lets the sender delete their own message after disconnect', async () => {
      const conversationId = await directConversationId();
      const sent = await send(userA, conversationId, 'Remove me').expect(201);
      store.disconnect(userA, userB);

      await http()
        .delete(`/api/v1/messages/${sent.body.id}`)
        .set(auth(userA))
        .expect(200);
      expect(store.messages.get(sent.body.id)?.deleted_at).not.toBeNull();
    });
  });

  describe('conversation list', () => {
    it('lists conversations with last message, unread count, and presence', async () => {
      const conversationId = await directConversationId();
      await send(userA, conversationId, 'First').expect(201);
      await send(userB, conversationId, 'Second').expect(201);
      await send(userB, conversationId, 'Third').expect(201);
      presence.online.add(userB);
      presence.lastSeen.set(userB, '2026-12-17T09:00:00.000Z');

      const fromA = await http()
        .get('/api/v1/conversations')
        .set(auth(userA))
        .expect(200);
      expect(fromA.body.items).toHaveLength(1);
      expect(fromA.body.items[0]).toMatchObject({
        id: conversationId,
        otherUser: {
          id: userB,
          online: true,
          lastSeen: '2026-12-17T09:00:00.000Z',
        },
        lastMessage: { body: 'Third', senderId: userB, deleted: false },
        unreadCount: 2,
      });
      expect(fromA.body.nextCursor).toBeNull();

      const fromB = await http()
        .get('/api/v1/conversations')
        .set(auth(userB))
        .expect(200);
      expect(fromB.body.items[0].unreadCount).toBe(1);

      // Reading marks the conversation read for A.
      await http()
        .patch(`/api/v1/conversations/${conversationId}/read`)
        .set(auth(userA))
        .send({})
        .expect(200);
      const afterRead = await http()
        .get('/api/v1/conversations')
        .set(auth(userA))
        .expect(200);
      expect(afterRead.body.items[0].unreadCount).toBe(0);
    });

    it('paginates conversations', async () => {
      await openConversation(userA, userB).expect(200);
      store.connect(userA, userC);
      await openConversation(userA, userC).expect(200);
      store.connect(userA, userE);
      await openConversation(userA, userE).expect(200);

      const page1 = await http()
        .get('/api/v1/conversations?limit=2')
        .set(auth(userA))
        .expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(
          `/api/v1/conversations?limit=2&cursor=${encodeURIComponent(
            page1.body.nextCursor,
          )}`,
        )
        .set(auth(userA))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.nextCursor).toBeNull();
    });
  });
});
