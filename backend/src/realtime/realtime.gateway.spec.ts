import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import { configureApp } from '../bootstrap';
import { ConnectionsRepository } from '../connections/connections.repository';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { GroupsRepository } from '../groups/groups.repository';
import { FakeGroupsRepository } from '../groups/testing/groups-fakes';
import { MessagingRepository } from '../messaging/messaging.repository';
import {
  FakeAuthRepository,
  FakeConnectionsRepository,
  FakeDatabaseService,
  FakeMessagingRepository,
  FakeMessagingStore,
  FakeOutboxService,
  FakePresenceService,
} from '../messaging/testing/messaging-fakes';
import { PresenceService } from './presence.service';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userE = '55555555-5555-4555-8555-555555555555';

const store = new FakeMessagingStore();
const authRepository = new FakeAuthRepository();
const messagingRepository = new FakeMessagingRepository(store);
const groupsRepository = new FakeGroupsRepository(store);
const connectionsRepository = new FakeConnectionsRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const presence = new FakePresenceService();
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

interface MessageEventPayload {
  conversationId: string;
  message: {
    id: string;
    body: string | null;
    deleted: boolean;
    status: string;
    sender: { id: string };
  };
}

interface AckResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

describe('Realtime messaging gateway (Socket.IO)', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  let port: number;
  const tokens = new Map<string, string>();
  const sockets: ClientSocket[] = [];

  const http = () => request(app.getHttpServer());
  const baseUrl = () => `http://127.0.0.1:${port}`;

  function connect(token: string): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
      const socket = ioClient(baseUrl(), {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        timeout: 3000,
      });
      socket.once('connect', () => {
        sockets.push(socket);
        resolve(socket);
      });
      socket.once('connect_error', (error) => {
        socket.close();
        reject(error);
      });
    });
  }

  async function connectError(token: string): Promise<string> {
    try {
      const socket = await connect(token);
      socket.close();
      throw new Error('Expected the connection to be rejected');
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  function emitWithAck<T = unknown>(
    socket: ClientSocket,
    event: string,
    payload: unknown,
  ): Promise<AckResponse<T>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Ack timeout for ${event}`)),
        3000,
      );
      socket.emit(event, payload, (response: AckResponse<T>) => {
        clearTimeout(timer);
        resolve(response);
      });
    });
  }

  function waitForEvent<T>(
    socket: ClientSocket,
    event: string,
    predicate?: (payload: T) => boolean,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, handler);
        reject(new Error(`Timeout waiting for ${event}`));
      }, 3000);
      const handler = (payload: T) => {
        if (predicate && !predicate(payload)) {
          return;
        }
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      socket.on(event, handler);
    });
  }

  async function createConversation(): Promise<string> {
    const response = await http()
      .post('/api/v1/conversations/direct')
      .set('Authorization', `Bearer ${tokens.get(userA)}`)
      .send({ userId: userB })
      .expect(200);
    return response.body.id as string;
  }

  async function sendViaRest(
    from: string,
    conversationId: string,
    body: string,
  ): Promise<MessageEventPayload['message']> {
    const response = await http()
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${tokens.get(from)}`)
      .send({ body })
      .expect(201);
    return response.body as MessageEventPayload['message'];
  }

  async function createGroup(
    creator: string,
    memberIds: string[],
    title = 'Weekend Coffee Crew',
  ): Promise<string> {
    const response = await http()
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${tokens.get(creator)}`)
      .send({ title, memberIds })
      .expect(201);
    return response.body.id as string;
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
      .overrideProvider(GroupsRepository)
      .useValue(groupsRepository)
      .overrideProvider(PresenceService)
      .useValue(presence)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    port = typeof address === 'object' && address ? address.port : 0;
    tokenService = moduleRef.get(TokenService, { strict: false });
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

  beforeEach(async () => {
    authRepository.users.clear();
    authRepository.sessions.clear();
    tokens.clear();
    store.reset();
    presence.reset();

    const users = [
      { id: userA, username: 'mekdes_alemu', displayName: 'Mekdes Alemu' },
      { id: userB, username: 'dawit_kebede', displayName: 'Dawit Kebede' },
      { id: userC, username: 'selam_tadesse', displayName: 'Selam Tadesse' },
      { id: userE, username: 'outsider_user', displayName: 'Outsider User' },
    ];
    for (const user of users) {
      authRepository.addUser({ id: user.id, username: user.username });
      store.seedUser({
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: null,
        status: 'active',
      });
    }
    store.connect(userA, userB);
    store.connect(userA, userC);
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

  describe('authentication', () => {
    it('rejects sockets without a token or with an invalid token', async () => {
      expect(await connectError('')).toBe('UNAUTHORIZED');
      expect(await connectError('not-a-jwt')).toBe('INVALID_TOKEN');
      expect(await connectError('   ')).toBe('UNAUTHORIZED');
    });

    it('rejects a valid JWT whose session was revoked', async () => {
      authRepository.sessions.clear();
      expect(await connectError(tokens.get(userA) as string)).toBe(
        'SESSION_REVOKED',
      );
    });
  });

  describe('real-time delivery', () => {
    it('delivers a REST message to both participants and marks it delivered', async () => {
      const conversationId = await createConversation();
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);

      const forB = waitForEvent<MessageEventPayload>(
        socketB,
        'message:new',
        (payload) => payload.conversationId === conversationId,
      );
      const forA = waitForEvent<MessageEventPayload>(
        socketA,
        'message:new',
        (payload) => payload.conversationId === conversationId,
      );
      const listUpdateB = waitForEvent<{ conversationId: string }>(
        socketB,
        'conversation:updated',
      );

      const sent = await sendViaRest(userA, conversationId, 'Selam Dawit!');
      const [receivedB, receivedA, updated] = await Promise.all([
        forB,
        forA,
        listUpdateB,
      ]);

      expect(receivedB.message).toMatchObject({
        id: sent.id,
        body: 'Selam Dawit!',
        status: 'delivered',
      });
      expect(receivedA.message.id).toBe(sent.id);
      expect(updated.conversationId).toBe(conversationId);
    });

    it('accepts message:send over Socket.IO and returns the message in the ack', async () => {
      const conversationId = await createConversation();
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);

      const forB = waitForEvent<MessageEventPayload>(socketB, 'message:new');
      const ack = await emitWithAck<MessageEventPayload['message']>(
        socketA,
        'message:send',
        {
          conversationId,
          body: 'From the socket',
          clientEventId: 'socket-evt-1',
        },
      );
      expect(ack.ok).toBe(true);
      expect(ack.data).toMatchObject({
        conversationId,
        body: 'From the socket',
        sender: { id: userA },
      });
      const received = await forB;
      expect(received.message.id).toBe(ack.data?.id);
      expect(store.messages.size).toBe(1);

      // A retry with the same clientEventId does not duplicate the message.
      const retry = await emitWithAck<MessageEventPayload['message']>(
        socketA,
        'message:send',
        {
          conversationId,
          body: 'From the socket',
          clientEventId: 'socket-evt-1',
        },
      );
      expect(retry.ok).toBe(true);
      expect(retry.data?.id).toBe(ack.data?.id);
      expect(store.messages.size).toBe(1);
    });

    it('returns validation and permission errors in the ack', async () => {
      const conversationId = await createConversation();
      const socketA = await connect(tokens.get(userA) as string);
      const socketC = await connect(tokens.get(userC) as string);

      const invalid = await emitWithAck(socketA, 'message:send', {
        conversationId,
        body: '   ',
      });
      expect(invalid.ok).toBe(false);
      expect(invalid.error?.code).toBe('VALIDATION_ERROR');

      const outsider = await emitWithAck(socketC, 'message:send', {
        conversationId,
        body: 'Hello?',
      });
      expect(outsider.ok).toBe(false);
      expect(outsider.error?.code).toBe('CONVERSATION_NOT_FOUND');

      store.disconnect(userA, userB);
      const noConnection = await emitWithAck(socketA, 'message:send', {
        conversationId,
        body: 'Still connected?',
      });
      expect(noConnection.ok).toBe(false);
      expect(noConnection.error?.code).toBe('CONNECTION_REQUIRED');

      store.connect(userA, userB);
      store.block(userB, userA);
      const blocked = await emitWithAck(socketA, 'message:send', {
        conversationId,
        body: 'Blocked?',
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.error?.code).toBe('MESSAGING_BLOCKED');
      expect(store.messages.size).toBe(0);
    });

    it('broadcasts read receipts over Socket.IO', async () => {
      const conversationId = await createConversation();
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);
      const message = await sendViaRest(userA, conversationId, 'Read me');

      const readEvent = waitForEvent<{
        conversationId: string;
        readerId: string;
        messageIds: string[];
        readAt: string;
      }>(
        socketA,
        'message:read',
        (payload) => payload.conversationId === conversationId,
      );

      const ack = await emitWithAck<{ messageIds: string[] }>(
        socketB,
        'conversation:read',
        { conversationId },
      );
      expect(ack.ok).toBe(true);
      expect(ack.data?.messageIds).toEqual([message.id]);

      const receipt = await readEvent;
      expect(receipt.readerId).toBe(userB);
      expect(receipt.messageIds).toEqual([message.id]);
      expect(receipt.readAt).toEqual(expect.any(String));
    });

    it('broadcasts message:deleted and message:delivered events', async () => {
      const conversationId = await createConversation();
      const socketA = await connect(tokens.get(userA) as string);
      await connect(tokens.get(userB) as string);

      // B is online, so send a message while B is offline instead: close B first.
      sockets.pop()?.close();
      await new Promise((resolve) => setTimeout(resolve, 80));
      const offlineMessage = await sendViaRest(
        userA,
        conversationId,
        'Deliver later',
      );

      const deliveredEvent = waitForEvent<{
        messageIds: string[];
        deliveredAt: string;
      }>(socketA, 'message:delivered', (payload) =>
        payload.messageIds.includes(offlineMessage.id),
      );
      // B loads history over REST, which marks the message delivered.
      await http()
        .get(`/api/v1/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${tokens.get(userB)}`)
        .expect(200);
      const delivered = await deliveredEvent;
      expect(delivered.messageIds).toContain(offlineMessage.id);
      expect(delivered.deliveredAt).toEqual(expect.any(String));

      const deletedEvent = waitForEvent<{
        conversationId: string;
        messageId: string;
      }>(
        socketA,
        'message:deleted',
        (payload) => payload.messageId === offlineMessage.id,
      );
      await http()
        .delete(`/api/v1/messages/${offlineMessage.id}`)
        .set('Authorization', `Bearer ${tokens.get(userA)}`)
        .expect(200);
      const deleted = await deletedEvent;
      expect(deleted).toEqual({
        conversationId,
        messageId: offlineMessage.id,
      });
    });

    it('rejects conversation:join for non-participants and accepts it for members', async () => {
      const conversationId = await createConversation();
      const socketC = await connect(tokens.get(userC) as string);
      const socketB = await connect(tokens.get(userB) as string);

      const denied = await emitWithAck(socketC, 'conversation:join', {
        conversationId,
      });
      expect(denied.ok).toBe(false);
      expect(denied.error?.code).toBe('CONVERSATION_NOT_FOUND');

      const allowed = await emitWithAck(socketB, 'conversation:join', {
        conversationId,
      });
      expect(allowed.ok).toBe(true);
    });
  });

  describe('presence', () => {
    it('sends presence:update to connections, stays online with a second socket, and goes offline on the last disconnect', async () => {
      const socketA = await connect(tokens.get(userA) as string);
      const socketC = await connect(tokens.get(userC) as string);

      const onlineEvent = waitForEvent<{
        userId: string;
        status: string;
        lastSeen: string | null;
      }>(
        socketA,
        'presence:update',
        (payload) => payload.userId === userB && payload.status === 'online',
      );
      const socketB1 = await connect(tokens.get(userB) as string);
      await onlineEvent;
      expect(await presence.isOnline(userB)).toBe(true);

      // Outsider C is not connected to B and gets no presence update about B.
      let cReceivedPresence = false;
      socketC.on('presence:update', (payload: { userId: string }) => {
        if (payload.userId === userB) {
          cReceivedPresence = true;
        }
      });

      const socketB2 = await connect(tokens.get(userB) as string);
      socketB1.close();
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(await presence.isOnline(userB)).toBe(true);

      const offlineEvent = waitForEvent<{
        userId: string;
        status: string;
        lastSeen: string | null;
      }>(
        socketA,
        'presence:update',
        (payload) => payload.userId === userB && payload.status === 'offline',
      );
      socketB2.close();
      const offline = await offlineEvent;
      expect(offline.lastSeen).toEqual(expect.any(String));
      expect(await presence.isOnline(userB)).toBe(false);
      expect(cReceivedPresence).toBe(false);
    });

    it('reports online users in conversation responses', async () => {
      await createConversation();
      await connect(tokens.get(userB) as string);

      const response = await http()
        .get('/api/v1/conversations')
        .set('Authorization', `Bearer ${tokens.get(userA)}`)
        .expect(200);
      expect(response.body.items[0].otherUser.online).toBe(true);
    });
  });

  describe('group messaging realtime', () => {
    it('delivers group messages over REST to all online members', async () => {
      const groupId = await createGroup(userA, [userB, userC]);
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);
      const socketC = await connect(tokens.get(userC) as string);

      const forA = waitForEvent<MessageEventPayload>(
        socketA,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      const forB = waitForEvent<MessageEventPayload>(
        socketB,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      const forC = waitForEvent<MessageEventPayload>(
        socketC,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      const updatedC = waitForEvent<{ conversationId: string }>(
        socketC,
        'conversation:updated',
        (payload) => payload.conversationId === groupId,
      );

      const sent = await sendViaRest(userA, groupId, 'Selam group!');
      const [receivedA, receivedB, receivedC, updated] = await Promise.all([
        forA,
        forB,
        forC,
        updatedC,
      ]);
      expect(receivedB.message).toMatchObject({
        id: sent.id,
        body: 'Selam group!',
        status: 'sent',
      });
      expect(receivedA.message.id).toBe(sent.id);
      expect(receivedC.message.id).toBe(sent.id);
      expect(updated.conversationId).toBe(groupId);
    });

    it('accepts message:send and conversation:join for members and rejects non-members', async () => {
      const groupId = await createGroup(userA, [userB, userC]);
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);
      const socketE = await connect(tokens.get(userE) as string);

      const forA = waitForEvent<MessageEventPayload>(
        socketA,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      const ack = await emitWithAck<MessageEventPayload['message']>(
        socketB,
        'message:send',
        { conversationId: groupId, body: 'From B' },
      );
      expect(ack.ok).toBe(true);
      expect(ack.data).toMatchObject({
        conversationId: groupId,
        body: 'From B',
        sender: { id: userB },
      });
      const received = await forA;
      expect(received.message.id).toBe(ack.data?.id);

      const denied = await emitWithAck(socketE, 'message:send', {
        conversationId: groupId,
        body: 'Intruder',
      });
      expect(denied.ok).toBe(false);
      expect(denied.error?.code).toBe('CONVERSATION_NOT_FOUND');

      const joinDenied = await emitWithAck(socketE, 'conversation:join', {
        conversationId: groupId,
      });
      expect(joinDenied.ok).toBe(false);
      expect(joinDenied.error?.code).toBe('CONVERSATION_NOT_FOUND');

      const joinAllowed = await emitWithAck(socketB, 'conversation:join', {
        conversationId: groupId,
      });
      expect(joinAllowed.ok).toBe(true);
    });

    it('joins added members and removes former members from live group events', async () => {
      const groupId = await createGroup(userA, [userB]);
      const socketB = await connect(tokens.get(userB) as string);
      const socketC = await connect(tokens.get(userC) as string);

      const addedForC = waitForEvent<{
        conversationId: string;
        member: { id: string };
      }>(
        socketC,
        'group:member_added',
        (payload) => payload.conversationId === groupId,
      );
      const updatedForC = waitForEvent<{ conversationId: string }>(
        socketC,
        'conversation:updated',
        (payload) => payload.conversationId === groupId,
      );
      await http()
        .post(`/api/v1/groups/${groupId}/members`)
        .set('Authorization', `Bearer ${tokens.get(userA)}`)
        .send({ userIds: [userC] })
        .expect(200);
      const added = await addedForC;
      expect(added.member.id).toBe(userC);
      await updatedForC;

      // The added member gets live group messages without reconnecting.
      const messageForC = waitForEvent<MessageEventPayload>(
        socketC,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      const sent = await sendViaRest(userB, groupId, 'Welcome C');
      expect((await messageForC).message.id).toBe(sent.id);

      const removedForC = waitForEvent<{
        conversationId: string;
        userId: string;
      }>(
        socketC,
        'group:member_removed',
        (payload) =>
          payload.conversationId === groupId && payload.userId === userC,
      );
      await http()
        .delete(`/api/v1/groups/${groupId}/members/${userC}`)
        .set('Authorization', `Bearer ${tokens.get(userA)}`)
        .expect(200);
      await removedForC;

      let cReceivedAfterRemoval = false;
      socketC.on('message:new', (payload: MessageEventPayload) => {
        if (payload.conversationId === groupId) {
          cReceivedAfterRemoval = true;
        }
      });
      const forB = waitForEvent<MessageEventPayload>(
        socketB,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      await sendViaRest(userA, groupId, 'After removal');
      await forB;
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(cReceivedAfterRemoval).toBe(false);

      const denied = await emitWithAck(socketC, 'message:send', {
        conversationId: groupId,
        body: 'Still here?',
      });
      expect(denied.ok).toBe(false);
      expect(denied.error?.code).toBe('CONVERSATION_NOT_FOUND');
    });

    it('hides a blocked member’s group messages from the blocker in real time', async () => {
      const groupId = await createGroup(userA, [userB, userC]);
      const socketA = await connect(tokens.get(userA) as string);
      const socketB = await connect(tokens.get(userB) as string);
      const socketC = await connect(tokens.get(userC) as string);
      store.block(userB, userA);

      let bReceivedFromA = false;
      socketB.on('message:new', (payload: MessageEventPayload) => {
        if (payload.conversationId === groupId) {
          bReceivedFromA = true;
        }
      });
      const cReceivesFromA = waitForEvent<MessageEventPayload>(
        socketC,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      await sendViaRest(userA, groupId, 'From A');
      await cReceivesFromA;
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(bReceivedFromA).toBe(false);

      let aReceivedFromB = false;
      socketA.on('message:new', (payload: MessageEventPayload) => {
        if (payload.conversationId === groupId) {
          aReceivedFromB = true;
        }
      });
      const cReceivesFromB = waitForEvent<MessageEventPayload>(
        socketC,
        'message:new',
        (payload) => payload.conversationId === groupId,
      );
      await sendViaRest(userB, groupId, 'From B');
      await cReceivesFromB;
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(aReceivedFromB).toBe(false);
    });
  });
});
