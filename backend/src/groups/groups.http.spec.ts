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
import { MessagingRepository } from '../messaging/messaging.repository';
import {
  FakeAuthRepository,
  FakeConnectionsRepository,
  FakeDatabaseService,
  FakeMessagingRepository,
  FakeMessagingStore,
  FakeOutboxService,
  FakePresenceService,
  FakeRealtimeBus,
} from '../messaging/testing/messaging-fakes';
import { PresenceService } from '../realtime/presence.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { setupSwagger } from '../swagger';
import { GroupsRepository } from './groups.repository';
import { FakeGroupsRepository } from './testing/groups-fakes';

const userA = '11111111-1111-4111-8111-111111111111'; // creator / owner
const userB = '22222222-2222-4222-8222-222222222222'; // connected to A and E
const userC = '33333333-3333-4333-8333-333333333333'; // connected to A only
const userE = '55555555-5555-4555-8555-555555555555'; // connected to B only
const userF = '66666666-6666-4666-8666-666666666666'; // outsider, no connections
const userSuspended = '44444444-4444-4444-8444-444444444444';
const missingUser = '99999999-9999-4999-8999-999999999999';

interface GroupMemberBody {
  id: string;
  role: string;
  displayName: string;
}

interface GroupBody {
  id: string;
  type: string;
  title: string;
  avatarUrl: string | null;
  createdBy: string;
  myRole: string;
  memberCount: number;
  members?: GroupMemberBody[];
  lastMessage: {
    body: string | null;
    senderId: string;
    deleted: boolean;
  } | null;
  unreadCount: number;
}

const store = new FakeMessagingStore();
const authRepository = new FakeAuthRepository();
const messagingRepository = new FakeMessagingRepository(store);
const groupsRepository = new FakeGroupsRepository(store);
const connectionsRepository = new FakeConnectionsRepository(store);
const outbox = new FakeOutboxService(store);
const database = new FakeDatabaseService(store);
const presence = new FakePresenceService();
const realtimeBus = new FakeRealtimeBus();
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

function seedUsers(): void {
  const users = [
    { id: userA, username: 'mekdes_alemu', displayName: 'Mekdes Alemu' },
    { id: userB, username: 'dawit_kebede', displayName: 'Dawit Kebede' },
    { id: userC, username: 'selam_tadesse', displayName: 'Selam Tadesse' },
    { id: userE, username: 'hana_girma', displayName: 'Hana Girma' },
    { id: userF, username: 'outsider_user', displayName: 'Outsider User' },
    {
      id: userSuspended,
      username: 'suspended_user',
      displayName: 'Suspended User',
      status: 'suspended' as const,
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

describe('Group messaging HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const auth = (userId: string) => ({
    Authorization: `Bearer ${tokens.get(userId)}`,
  });

  function createGroup(
    from: string,
    body: Record<string, unknown>,
  ): supertest.Test {
    return http().post('/api/v1/groups').set(auth(from)).send(body);
  }

  async function defaultGroup(
    from = userA,
    memberIds: string[] = [userB, userC],
    title = 'Weekend Coffee Crew',
  ): Promise<GroupBody> {
    const response = await createGroup(from, { title, memberIds }).expect(201);
    return response.body as GroupBody;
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

  function markRead(from: string, conversationId: string): supertest.Test {
    return http()
      .patch(`/api/v1/conversations/${conversationId}/read`)
      .set(auth(from))
      .send({});
  }

  function addMembers(from: string, groupId: string, userIds: string[]) {
    return http()
      .post(`/api/v1/groups/${groupId}/members`)
      .set(auth(from))
      .send({ userIds });
  }

  function removeMember(from: string, groupId: string, userId: string) {
    return http()
      .delete(`/api/v1/groups/${groupId}/members/${userId}`)
      .set(auth(from));
  }

  function changeRole(
    from: string,
    groupId: string,
    userId: string,
    role: string,
  ) {
    return http()
      .patch(`/api/v1/groups/${groupId}/members/${userId}/role`)
      .set(auth(from))
      .send({ role });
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
    // A is connected to B and C. B is connected to E. C is not connected to E.
    store.connect(userA, userB);
    store.connect(userA, userC);
    store.connect(userB, userE);

    for (const userId of [userA, userB, userC, userE, userF]) {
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

  describe('group creation', () => {
    it('creates a group with the creator as owner and connected members', async () => {
      const response = await createGroup(userA, {
        title: '  Weekend Coffee Crew  ',
        memberIds: [userB, userC],
      }).expect(201);

      const group = response.body as GroupBody;
      expect(group).toMatchObject({
        type: 'group',
        title: 'Weekend Coffee Crew',
        avatarUrl: null,
        createdBy: userA,
        myRole: 'owner',
        memberCount: 3,
        lastMessage: null,
        unreadCount: 0,
      });
      expect(group.members).toHaveLength(3);
      const roles = Object.fromEntries(
        (group.members ?? []).map((member) => [member.id, member.role]),
      );
      expect(roles).toEqual({
        [userA]: 'owner',
        [userB]: 'member',
        [userC]: 'member',
      });

      expect(store.events).toHaveLength(1);
      expect(store.events[0]).toMatchObject({
        topic: 'messaging.events',
        eventKey: group.id,
        envelope: {
          eventType: 'group.created',
          producer: 'groups',
          payload: {
            groupId: group.id,
            conversationId: group.id,
            creatorId: userA,
            memberIds: [userA, userB, userC],
          },
        },
      });
      expect(realtimeBus.events).toEqual([
        {
          type: 'group.created',
          conversationId: group.id,
          memberIds: [userA, userB, userC],
        },
      ]);
    });

    it('keeps the creator as owner when the creator id is also in memberIds', async () => {
      const group = (
        await createGroup(userA, {
          title: 'With Myself',
          memberIds: [userA, userB],
        }).expect(201)
      ).body as GroupBody;
      expect(group.memberCount).toBe(2);
      expect(
        group.members?.filter((member) => member.id === userA),
      ).toHaveLength(1);
      expect(group.members?.find((member) => member.id === userA)?.role).toBe(
        'owner',
      );
    });

    it('rejects a user who is not a connection of the creator', async () => {
      const response = await createGroup(userA, {
        title: 'Too Big',
        memberIds: [userB, userE],
      }).expect(403);
      expect(response.body.code).toBe('CONNECTION_REQUIRED');
      expect(store.conversations.size).toBe(0);
      expect(store.events).toHaveLength(0);
    });

    it('rejects an unknown or suspended user', async () => {
      store.connect(userA, missingUser);
      const unknown = await createGroup(userA, {
        title: 'Ghost',
        memberIds: [missingUser],
      }).expect(404);
      expect(unknown.body.code).toBe('USER_NOT_FOUND');

      store.connect(userA, userSuspended);
      const suspended = await createGroup(userA, {
        title: 'Suspended',
        memberIds: [userSuspended],
      }).expect(404);
      expect(suspended.body.code).toBe('USER_NOT_FOUND');
    });

    it('validates title and memberIds', async () => {
      const noTitle = await createGroup(userA, {
        memberIds: [userB],
      }).expect(400);
      expect(noTitle.body.code).toBe('VALIDATION_ERROR');

      const blankTitle = await createGroup(userA, {
        title: '   ',
        memberIds: [userB],
      }).expect(400);
      expect(blankTitle.body.code).toBe('VALIDATION_ERROR');

      const longTitle = await createGroup(userA, {
        title: 'a'.repeat(101),
        memberIds: [userB],
      }).expect(400);
      expect(longTitle.body.code).toBe('VALIDATION_ERROR');

      const noMembers = await createGroup(userA, {
        title: 'Empty',
        memberIds: [],
      }).expect(400);
      expect(noMembers.body.code).toBe('VALIDATION_ERROR');

      const onlySelf = await createGroup(userA, {
        title: 'Only Me',
        memberIds: [userA],
      }).expect(400);
      expect(onlySelf.body.code).toBe('VALIDATION_ERROR');

      const badMember = await createGroup(userA, {
        title: 'Bad Member',
        memberIds: ['not-a-uuid'],
      }).expect(400);
      expect(badMember.body.code).toBe('VALIDATION_ERROR');
      expect(store.conversations.size).toBe(0);
    });

    it('requires authentication', async () => {
      await http()
        .post('/api/v1/groups')
        .send({ title: 'No Auth', memberIds: [userB] })
        .expect(401);
    });

    it('does not create connections or private messaging access between members', async () => {
      const group = await defaultGroup();

      // B and C are in the same group but are not connections.
      const direct = await http()
        .post('/api/v1/conversations/direct')
        .set(auth(userB))
        .send({ userId: userC })
        .expect(403);
      expect(direct.body.code).toBe('CONNECTION_REQUIRED');

      // Group membership adds no connection rows for the group pair.
      expect(
        [...store.connections.values()].some((row) => {
          const ids = [row.user_low_id, row.user_high_id];
          return ids.includes(userB) && ids.includes(userC);
        }),
      ).toBe(false);

      // Existing connections still work for direct chat.
      await http()
        .post('/api/v1/conversations/direct')
        .set(auth(userB))
        .send({ userId: userA })
        .expect(200);
      expect(group.id).toEqual(expect.any(String));
    });
  });

  describe('group details and list', () => {
    it('lists groups for members only, newest activity first', async () => {
      const first = await defaultGroup(userA, [userB], 'First Group');
      const second = await defaultGroup(userA, [userC], 'Second Group');

      const forA = await http()
        .get('/api/v1/groups')
        .set(auth(userA))
        .expect(200);
      expect(forA.body.items.map((g: GroupBody) => g.title)).toEqual([
        'Second Group',
        'First Group',
      ]);
      expect(forA.body.items[0]).toMatchObject({
        id: second.id,
        type: 'group',
        myRole: 'owner',
        memberCount: 2,
        unreadCount: 0,
      });
      expect(forA.body.items[0].members).toBeUndefined();

      const forB = await http()
        .get('/api/v1/groups')
        .set(auth(userB))
        .expect(200);
      expect(forB.body.items.map((g: GroupBody) => g.id)).toEqual([first.id]);
      expect(forB.body.items[0].myRole).toBe('member');

      const forF = await http()
        .get('/api/v1/groups')
        .set(auth(userF))
        .expect(200);
      expect(forF.body.items).toHaveLength(0);
    });

    it('returns group details with active members and hides them from non-members', async () => {
      const group = await defaultGroup();

      const detail = await http()
        .get(`/api/v1/groups/${group.id}`)
        .set(auth(userB))
        .expect(200);
      expect(detail.body).toMatchObject({
        id: group.id,
        type: 'group',
        title: 'Weekend Coffee Crew',
        myRole: 'member',
        memberCount: 3,
      });
      expect(
        detail.body.members.map((m: GroupMemberBody) => m.role).sort(),
      ).toEqual(['member', 'member', 'owner']);

      const outsider = await http()
        .get(`/api/v1/groups/${group.id}`)
        .set(auth(userF))
        .expect(404);
      expect(outsider.body.code).toBe('GROUP_NOT_FOUND');

      const missing = await http()
        .get(`/api/v1/groups/${missingUser}`)
        .set(auth(userA))
        .expect(404);
      expect(missing.body.code).toBe('GROUP_NOT_FOUND');
    });

    it('paginates groups with a cursor', async () => {
      await defaultGroup(userA, [userB], 'One');
      await defaultGroup(userA, [userB], 'Two');
      await defaultGroup(userA, [userB], 'Three');

      const page1 = await http()
        .get('/api/v1/groups?limit=2')
        .set(auth(userA))
        .expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(
          `/api/v1/groups?limit=2&cursor=${encodeURIComponent(
            page1.body.nextCursor,
          )}`,
        )
        .set(auth(userA))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.nextCursor).toBeNull();

      const badCursor = await http()
        .get('/api/v1/groups?cursor=not-a-cursor')
        .set(auth(userA))
        .expect(400);
      expect(badCursor.body.code).toBe('VALIDATION_ERROR');
    });

    it('lists unread counts and last message for the viewer and clears them on read', async () => {
      const group = await defaultGroup();
      const sent = await send(userA, group.id, 'Selam everyone!').expect(201);

      const forB = await http()
        .get('/api/v1/groups')
        .set(auth(userB))
        .expect(200);
      expect(forB.body.items[0]).toMatchObject({
        lastMessage: {
          id: sent.body.id,
          body: 'Selam everyone!',
          senderId: userA,
          deleted: false,
        },
        unreadCount: 1,
      });

      const receipt = await markRead(userB, group.id).expect(200);
      expect(receipt.body).toMatchObject({
        conversationId: group.id,
        readerId: userB,
        messageIds: [],
      });
      expect(receipt.body.readAt).toEqual(expect.any(String));

      const afterRead = await http()
        .get('/api/v1/groups')
        .set(auth(userB))
        .expect(200);
      expect(afterRead.body.items[0].unreadCount).toBe(0);

      // A's own message is not unread for A.
      const forA = await http()
        .get('/api/v1/groups')
        .set(auth(userA))
        .expect(200);
      expect(forA.body.items[0].unreadCount).toBe(0);
    });
  });

  describe('group messages', () => {
    it('lets active members send and read group history', async () => {
      const group = await defaultGroup();
      const sent = await send(userB, group.id, 'Hello group').expect(201);
      expect(sent.body).toMatchObject({
        conversationId: group.id,
        sender: { id: userB, username: 'dawit_kebede' },
        body: 'Hello group',
        status: 'sent',
        deliveredAt: null,
      });

      const history = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userC))
        .expect(200);
      expect(history.body.items[0]).toMatchObject({
        id: sent.body.id,
        body: 'Hello group',
      });

      const outboxEvent = store.events.find(
        (event) => event.envelope.eventType === 'message.created',
      );
      expect(outboxEvent).toMatchObject({
        topic: 'messaging.events',
        envelope: {
          producer: 'messaging',
          payload: {
            messageId: sent.body.id,
            conversationId: group.id,
            senderId: userB,
            recipientId: null,
            conversationType: 'group',
          },
        },
      });
      expect(JSON.stringify(outboxEvent?.envelope)).not.toContain(
        'Hello group',
      );

      const busEvent = realtimeBus.events.find(
        (event) => event.type === 'message.created',
      );
      expect(busEvent).toMatchObject({
        type: 'message.created',
        conversationId: group.id,
        senderId: userB,
        recipientId: null,
        memberIds: [userA, userB, userC],
        excludeUserIds: [],
      });
    });

    it('keeps group messages idempotent and trims / accepts Unicode', async () => {
      const group = await defaultGroup();
      const first = await send(
        userA,
        group.id,
        '  ሰላም  ',
        'group-evt-1',
      ).expect(201);
      expect(first.body.body).toBe('ሰላም');
      const retry = await send(
        userA,
        group.id,
        '  ሰላም  ',
        'group-evt-1',
      ).expect(201);
      expect(retry.body.id).toBe(first.body.id);
      expect(store.messages.size).toBe(1);
      expect(store.events).toHaveLength(2); // group.created + message.created

      const empty = await send(userA, group.id, '   ').expect(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects non-members and former members with CONVERSATION_NOT_FOUND', async () => {
      const group = await defaultGroup();

      const outsiderSend = await send(userF, group.id, 'Intruder').expect(404);
      expect(outsiderSend.body.code).toBe('CONVERSATION_NOT_FOUND');

      const outsiderHistory = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userF))
        .expect(404);
      expect(outsiderHistory.body.code).toBe('CONVERSATION_NOT_FOUND');

      const outsiderRead = await markRead(userF, group.id).expect(404);
      expect(outsiderRead.body.code).toBe('CONVERSATION_NOT_FOUND');

      await removeMember(userB, group.id, userB).expect(200);

      const formerSend = await send(userB, group.id, 'Still here?').expect(404);
      expect(formerSend.body.code).toBe('CONVERSATION_NOT_FOUND');

      const formerHistory = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userB))
        .expect(404);
      expect(formerHistory.body.code).toBe('CONVERSATION_NOT_FOUND');
      expect(store.messages.size).toBe(0);
    });

    it('paginates group history newest first and deletes only own messages', async () => {
      const group = await defaultGroup();
      const ids: string[] = [];
      for (let index = 1; index <= 3; index += 1) {
        const message = await send(userA, group.id, `Group ${index}`).expect(
          201,
        );
        ids.push(message.body.id as string);
      }

      const page1 = await http()
        .get(`/api/v1/conversations/${group.id}/messages?limit=2`)
        .set(auth(userB))
        .expect(200);
      expect(
        page1.body.items.map((m: { body: string | null }) => m.body),
      ).toEqual(['Group 3', 'Group 2']);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(
          `/api/v1/conversations/${group.id}/messages?limit=2&cursor=${encodeURIComponent(
            page1.body.nextCursor,
          )}`,
        )
        .set(auth(userB))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.items[0].body).toBe('Group 1');
      expect(page2.body.nextCursor).toBeNull();

      const forbidden = await http()
        .delete(`/api/v1/messages/${ids[0]}`)
        .set(auth(userB))
        .expect(403);
      expect(forbidden.body.code).toBe('MESSAGE_FORBIDDEN');

      const deleted = await http()
        .delete(`/api/v1/messages/${ids[0]}`)
        .set(auth(userA))
        .expect(200);
      expect(deleted.body).toMatchObject({
        id: ids[0],
        body: null,
        deleted: true,
      });
      const history = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userB))
        .expect(200);
      expect(history.body.items[2]).toMatchObject({
        id: ids[0],
        body: null,
        deleted: true,
      });
    });

    it('keeps blocked members in the group but hides their messages from the blocker', async () => {
      const group = await defaultGroup();
      await send(userA, group.id, 'Owner message').expect(201);
      store.block(userB, userA); // B blocks A (group membership is unchanged)

      // Group messages are still allowed for both sides.
      await send(userB, group.id, 'Message from B').expect(201);
      const fromA = await send(userA, group.id, 'Message from A').expect(201);
      expect(fromA.body.status).toBe('sent');

      // B no longer sees A's messages in history.
      const historyForB = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userB))
        .expect(200);
      expect(
        historyForB.body.items.map((m: { body: string | null }) => m.body),
      ).toEqual(['Message from B']);

      // A also cannot see B's messages (blocking is full in both directions),
      // but keeps their own messages.
      const historyForA = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userA))
        .expect(200);
      expect(
        historyForA.body.items.map((m: { body: string | null }) => m.body),
      ).toEqual(['Message from A', 'Owner message']);

      // Group list last message and unread count also skip blocked senders.
      const listForB = await http()
        .get('/api/v1/groups')
        .set(auth(userB))
        .expect(200);
      expect(listForB.body.items[0]).toMatchObject({
        memberCount: 3,
        lastMessage: { body: 'Message from B', senderId: userB },
        unreadCount: 0,
      });

      // The blocked pair still cannot open a direct conversation.
      const direct = await http()
        .post('/api/v1/conversations/direct')
        .set(auth(userA))
        .send({ userId: userB })
        .expect(403);
      expect(direct.body.code).toBe('MESSAGING_BLOCKED');

      // Blocked B's member row stays active.
      const detail = await http()
        .get(`/api/v1/groups/${group.id}`)
        .set(auth(userA))
        .expect(200);
      expect(detail.body.memberCount).toBe(3);
    });

    it('marks the group read marker without per-message receipts and rejects bad anchors', async () => {
      const group = await defaultGroup();
      await send(userA, group.id, 'One').expect(201);
      await send(userA, group.id, 'Two').expect(201);

      const outsider = await markRead(userF, group.id).expect(404);
      expect(outsider.body.code).toBe('CONVERSATION_NOT_FOUND');

      const receipt = await markRead(userB, group.id).expect(200);
      expect(receipt.body.messageIds).toEqual([]);
      const member = store.members.get(`${group.id}:${userB}`);
      expect(member?.last_read_at).not.toBeNull();
      // Group messages never set the direct delivery/read columns.
      for (const message of store.messages.values()) {
        expect(message.delivered_at).toBeNull();
        expect(message.read_at).toBeNull();
      }
      const updated = realtimeBus.events.find(
        (event) => event.type === 'conversation.updated',
      );
      expect(updated).toEqual({
        type: 'conversation.updated',
        conversationId: group.id,
        userIds: [userB],
      });
    });
  });

  describe('membership management', () => {
    it('lets the owner add a connection and skips existing active members', async () => {
      const group = await defaultGroup(userA, [userB]);
      const added = await addMembers(userA, group.id, [userC, userC]).expect(
        200,
      );
      expect(added.body.memberCount).toBe(3);
      expect(
        (added.body.members as GroupMemberBody[]).map((m) => m.id).sort(),
      ).toEqual([userA, userB, userC].sort());

      const memberAddedEvent = store.events.find(
        (event) => event.envelope.eventType === 'group.member_added',
      );
      expect(memberAddedEvent).toMatchObject({
        topic: 'messaging.events',
        eventKey: group.id,
        envelope: {
          producer: 'groups',
          payload: {
            groupId: group.id,
            conversationId: group.id,
            actorId: userA,
            memberIds: [userC],
          },
        },
      });
      expect(
        realtimeBus.events.filter(
          (event) => event.type === 'group.member_added',
        ),
      ).toHaveLength(1);

      const again = await addMembers(userA, group.id, [userC]).expect(200);
      expect(again.body.memberCount).toBe(3);
      expect(
        store.events.filter(
          (event) => event.envelope.eventType === 'group.member_added',
        ),
      ).toHaveLength(1);
    });

    it('rejects adding non-connections and lets an admin add only their own connections', async () => {
      const group = await defaultGroup(userA, [userB, userC]);
      // Owner cannot add E (E is B's connection, not A's).
      const ownerAddFail = await addMembers(userA, group.id, [userE]).expect(
        403,
      );
      expect(ownerAddFail.body.code).toBe('CONNECTION_REQUIRED');

      // Promote B to admin.
      await changeRole(userA, group.id, userB, 'admin').expect(200);
      // Admin B can add their own connection E.
      const adminAdd = await addMembers(userB, group.id, [userE]).expect(200);
      expect(adminAdd.body.memberCount).toBe(4);
      expect(
        (adminAdd.body.members as GroupMemberBody[]).find(
          (member) => member.id === userE,
        )?.role,
      ).toBe('member');

      // Admin B cannot add F (F is not a connection of B; C is already a member,
      // so it would be skipped as an existing active member).
      const adminAddFail = await addMembers(userB, group.id, [userF]).expect(
        403,
      );
      expect(adminAddFail.body.code).toBe('CONNECTION_REQUIRED');

      // Regular member C cannot add anyone.
      store.connect(userC, userE);
      const memberAddFail = await addMembers(userC, group.id, [userE]).expect(
        403,
      );
      expect(memberAddFail.body.code).toBe('GROUP_FORBIDDEN');
      // The rejected request rolled back: no duplicate/extra members.
      const detail = await http()
        .get(`/api/v1/groups/${group.id}`)
        .set(auth(userA))
        .expect(200);
      expect(detail.body.memberCount).toBe(4);

      // Outsider is rejected with GROUP_NOT_FOUND.
      store.connect(userF, userB);
      const outsider = await addMembers(userF, group.id, [userB]).expect(404);
      expect(outsider.body.code).toBe('GROUP_NOT_FOUND');
    });

    it('rejects adding unknown or suspended users', async () => {
      const group = await defaultGroup(userA, [userB]);
      store.connect(userA, missingUser);
      const unknown = await addMembers(userA, group.id, [missingUser]).expect(
        404,
      );
      expect(unknown.body.code).toBe('USER_NOT_FOUND');

      store.connect(userA, userSuspended);
      const suspended = await addMembers(userA, group.id, [
        userSuspended,
      ]).expect(404);
      expect(suspended.body.code).toBe('USER_NOT_FOUND');
    });

    it('lets the owner remove members and protects the owner role', async () => {
      const group = await defaultGroup(userA, [userB, userC]);
      await changeRole(userA, group.id, userB, 'admin').expect(200);

      // Owner can remove an admin and a regular member.
      const removeAdmin = await removeMember(userA, group.id, userB).expect(
        200,
      );
      expect(removeAdmin.body).toEqual({
        conversationId: group.id,
        userId: userB,
        left: false,
      });
      const removeMemberResult = await removeMember(
        userA,
        group.id,
        userC,
      ).expect(200);
      expect(removeMemberResult.body.left).toBe(false);

      const removedEvent = store.events.find(
        (event) => event.envelope.eventType === 'group.member_removed',
      );
      expect(removedEvent).toMatchObject({
        envelope: {
          producer: 'groups',
          payload: {
            actorId: userA,
            userId: userB,
            reason: 'removed',
          },
        },
      });
      expect(
        realtimeBus.events.find(
          (event) => event.type === 'group.member_removed',
        ),
      ).toEqual({
        type: 'group.member_removed',
        conversationId: group.id,
        userId: userB,
        memberIds: [userA, userC],
      });

      // Owner cannot remove themselves (leave is blocked).
      const ownerLeave = await removeMember(userA, group.id, userA).expect(403);
      expect(ownerLeave.body.code).toBe('GROUP_OWNER_CANNOT_LEAVE');

      // Removing a former member again returns GROUP_MEMBER_NOT_FOUND.
      const missing = await removeMember(userA, group.id, userB).expect(404);
      expect(missing.body.code).toBe('GROUP_MEMBER_NOT_FOUND');
    });

    it('lets admins remove regular members but not admins or the owner', async () => {
      const group = await defaultGroup(userA, [userB, userC]);
      await changeRole(userA, group.id, userB, 'admin').expect(200);

      // Admin cannot remove the owner.
      const removeOwner = await removeMember(userB, group.id, userA).expect(
        403,
      );
      expect(removeOwner.body.code).toBe('GROUP_FORBIDDEN');

      // Admin cannot remove another admin.
      await changeRole(userA, group.id, userC, 'admin').expect(200);
      const removeAdmin = await removeMember(userB, group.id, userC).expect(
        403,
      );
      expect(removeAdmin.body.code).toBe('GROUP_FORBIDDEN');

      // Admin can remove a regular member.
      await changeRole(userA, group.id, userC, 'member').expect(200);
      const removed = await removeMember(userB, group.id, userC).expect(200);
      expect(removed.body.left).toBe(false);

      // Regular members cannot remove others.
      const memberRemove = await removeMember(userC, group.id, userB).expect(
        404,
      );
      expect(memberRemove.body.code).toBe('GROUP_NOT_FOUND');
    });

    it('lets a non-owner member leave, removes access, and allows re-adding', async () => {
      const group = await defaultGroup(userA, [userB]);
      await send(userA, group.id, 'Before leaving').expect(201);

      const left = await removeMember(userB, group.id, userB).expect(200);
      expect(left.body).toEqual({
        conversationId: group.id,
        userId: userB,
        left: true,
      });
      const leftEvent = store.events.find(
        (event) => event.envelope.eventType === 'group.member_removed',
      );
      expect(leftEvent).toMatchObject({
        envelope: {
          payload: { actorId: userB, userId: userB, reason: 'left' },
        },
      });

      const detail = await http()
        .get(`/api/v1/groups/${group.id}`)
        .set(auth(userB))
        .expect(404);
      expect(detail.body.code).toBe('GROUP_NOT_FOUND');
      const history = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userB))
        .expect(404);
      expect(history.body.code).toBe('CONVERSATION_NOT_FOUND');

      // Re-adding a former member reactivates the row as a regular member.
      await send(userA, group.id, 'While you were away').expect(201);
      const readded = await addMembers(userA, group.id, [userB]).expect(200);
      expect(readded.body.memberCount).toBe(2);
      expect(
        (readded.body.members as GroupMemberBody[]).find(
          (member) => member.id === userB,
        )?.role,
      ).toBe('member');
      const newHistory = await http()
        .get(`/api/v1/conversations/${group.id}/messages`)
        .set(auth(userB))
        .expect(200);
      expect(newHistory.body.items).toHaveLength(2);
    });

    it('promotes and demotes admins only as the owner and blocks ownership change', async () => {
      const group = await defaultGroup(userA, [userB, userC]);

      const promote = await changeRole(userA, group.id, userB, 'admin').expect(
        200,
      );
      expect(
        (promote.body.members as GroupMemberBody[]).find(
          (member) => member.id === userB,
        )?.role,
      ).toBe('admin');

      // An admin cannot change roles.
      const adminChange = await changeRole(
        userB,
        group.id,
        userC,
        'admin',
      ).expect(403);
      expect(adminChange.body.code).toBe('GROUP_FORBIDDEN');

      // Role changes are owner-only; a regular member is rejected too.
      const memberChange = await changeRole(
        userC,
        group.id,
        userB,
        'member',
      ).expect(403);
      expect(memberChange.body.code).toBe('GROUP_FORBIDDEN');

      // The owner role cannot be assigned or removed (no ownership transfer).
      const toOwner = await changeRole(userA, group.id, userB, 'owner').expect(
        400,
      );
      expect(toOwner.body.code).toBe('VALIDATION_ERROR');
      const fromOwner = await changeRole(
        userA,
        group.id,
        userA,
        'member',
      ).expect(403);
      expect(fromOwner.body.code).toBe('GROUP_FORBIDDEN');

      const demote = await changeRole(userA, group.id, userB, 'member').expect(
        200,
      );
      expect(
        (demote.body.members as GroupMemberBody[]).find(
          (member) => member.id === userB,
        )?.role,
      ).toBe('member');

      const missing = await changeRole(
        userA,
        group.id,
        missingUser,
        'admin',
      ).expect(404);
      expect(missing.body.code).toBe('GROUP_MEMBER_NOT_FOUND');

      const outsider = await changeRole(userF, group.id, userB, 'admin').expect(
        404,
      );
      expect(outsider.body.code).toBe('GROUP_NOT_FOUND');
    });
  });

  describe('group updates', () => {
    it('lets the owner and admins update the title and avatar', async () => {
      const group = await defaultGroup();
      const byOwner = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userA))
        .send({
          title: '  Addis Coffee Crew  ',
          avatarUrl: '/media/groups/x.png',
        })
        .expect(200);
      expect(byOwner.body).toMatchObject({
        title: 'Addis Coffee Crew',
        avatarUrl: '/media/groups/x.png',
      });
      expect(
        realtimeBus.events.find(
          (event) => event.type === 'conversation.updated',
        ),
      ).toEqual({
        type: 'conversation.updated',
        conversationId: group.id,
        userIds: [userA, userB, userC],
      });

      await changeRole(userA, group.id, userB, 'admin').expect(200);
      const byAdmin = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userB))
        .send({ title: 'New Name', avatarUrl: null })
        .expect(200);
      expect(byAdmin.body).toMatchObject({
        title: 'New Name',
        avatarUrl: null,
      });

      const byMember = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userC))
        .send({ title: 'Nope' })
        .expect(403);
      expect(byMember.body.code).toBe('GROUP_FORBIDDEN');

      const byOutsider = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userF))
        .send({ title: 'Nope' })
        .expect(404);
      expect(byOutsider.body.code).toBe('GROUP_NOT_FOUND');

      const empty = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userA))
        .send({})
        .expect(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');

      const longTitle = await http()
        .patch(`/api/v1/groups/${group.id}`)
        .set(auth(userA))
        .send({ title: 'a'.repeat(101) })
        .expect(400);
      expect(longTitle.body.code).toBe('VALIDATION_ERROR');
    });
  });
});
