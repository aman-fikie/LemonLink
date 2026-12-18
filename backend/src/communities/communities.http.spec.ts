import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type supertest from 'supertest';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import { configureApp } from '../bootstrap';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { FakeAuthRepository } from '../messaging/testing/messaging-fakes';
import { setupSwagger } from '../swagger';
import { CommunitiesRepository } from './communities.repository';
import {
  FakeCommunitiesRepository,
  FakeCommunityDatabaseService,
  FakeCommunityOutboxService,
  FakeCommunityStore,
} from './testing/communities-fakes';

const userA = '11111111-1111-4111-8111-111111111111'; // creator / owner
const userB = '22222222-2222-4222-8222-222222222222'; // member / admin
const userC = '33333333-3333-4333-8333-333333333333'; // member
const userF = '66666666-6666-4666-8666-666666666666'; // outsider
const userSuspended = '44444444-4444-4444-8444-444444444444';
const missingId = '99999999-9999-4999-8999-999999999999';

interface CommunityBody {
  id: string;
  name: string;
  description: string;
  category: string;
  avatarUrl: string | null;
  ownerId: string;
  memberCount: number;
  myRole: string | null;
  myRequestStatus: string | null;
  members?: Array<{ id: string; role: string; displayName: string }>;
  pendingRequestCount?: number | null;
}

interface RequestBody {
  id: string;
  communityId: string;
  user: { id: string; username: string; displayName: string };
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

const store = new FakeCommunityStore();
const authRepository = new FakeAuthRepository();
const communitiesRepository = new FakeCommunitiesRepository(store);
const outbox = new FakeCommunityOutboxService(store);
const database = new FakeCommunityDatabaseService(store);
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

function seedUsers(): void {
  const users = [
    { id: userA, username: 'mekdes_alemu', displayName: 'Mekdes Alemu' },
    { id: userB, username: 'dawit_kebede', displayName: 'Dawit Kebede' },
    { id: userC, username: 'selam_tadesse', displayName: 'Selam Tadesse' },
    { id: userF, username: 'outsider_user', displayName: 'Outsider User' },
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
      status: (user.status ?? 'active') as 'active' | 'suspended' | 'deleted',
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

describe('Communities HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  const tokens = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const auth = (userId: string) => ({
    Authorization: `Bearer ${tokens.get(userId)}`,
  });

  function createCommunity(
    from: string,
    body: Record<string, unknown>,
  ): supertest.Test {
    return http().post('/api/v1/communities').set(auth(from)).send(body);
  }

  async function defaultCommunity(
    from = userA,
    overrides: Record<string, unknown> = {},
  ): Promise<CommunityBody> {
    const response = await createCommunity(from, {
      name: 'Addis Coffee Lovers',
      description: 'A community for people who love Ethiopian coffee.',
      category: 'Culture',
      ...overrides,
    }).expect(201);
    return response.body as CommunityBody;
  }

  function requestJoin(from: string, communityId: string) {
    return http()
      .post(`/api/v1/communities/${communityId}/join-requests`)
      .set(auth(from))
      .send({});
  }

  function approve(from: string, requestId: string) {
    return http()
      .post(`/api/v1/communities/join-requests/${requestId}/approve`)
      .set(auth(from))
      .send({});
  }

  function reject(from: string, requestId: string) {
    return http()
      .post(`/api/v1/communities/join-requests/${requestId}/reject`)
      .set(auth(from))
      .send({});
  }

  function listRequests(from: string, communityId: string, status?: string) {
    return http()
      .get(
        `/api/v1/communities/${communityId}/join-requests${status ? `?status=${status}` : ''}`,
      )
      .set(auth(from));
  }

  function removeMember(from: string, communityId: string, userId: string) {
    return http()
      .delete(`/api/v1/communities/${communityId}/members/${userId}`)
      .set(auth(from));
  }

  function changeRole(
    from: string,
    communityId: string,
    userId: string,
    role: string,
  ) {
    return http()
      .patch(`/api/v1/communities/${communityId}/members/${userId}/role`)
      .set(auth(from))
      .send({ role });
  }

  async function addMember(
    communityId: string,
    userId: string,
    approvedBy = userA,
  ): Promise<void> {
    const requested = await requestJoin(userId, communityId).expect(201);
    await approve(approvedBy, requested.body.id as string).expect(200);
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
      .overrideProvider(OutboxService)
      .useValue(outbox)
      .overrideProvider(CommunitiesRepository)
      .useValue(communitiesRepository)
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
    seedUsers();

    for (const userId of [userA, userB, userC, userF]) {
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

  describe('community creation', () => {
    it('creates a community with the creator as owner and first member', async () => {
      const response = await createCommunity(userA, {
        name: '  Addis Coffee Lovers  ',
        description: '  A community for coffee lovers.  ',
        category: '  Culture  ',
        avatarUrl: ' /media/communities/coffee.png ',
      }).expect(201);

      const community = response.body as CommunityBody;
      expect(community).toMatchObject({
        name: 'Addis Coffee Lovers',
        description: 'A community for coffee lovers.',
        category: 'Culture',
        avatarUrl: '/media/communities/coffee.png',
        ownerId: userA,
        memberCount: 1,
        myRole: 'owner',
        myRequestStatus: null,
        pendingRequestCount: 0,
      });
      expect(community.members).toEqual([
        expect.objectContaining({ id: userA, role: 'owner' }),
      ]);
      expect(store.events).toHaveLength(0);
    });

    it('rejects a duplicate name case-insensitively', async () => {
      await defaultCommunity();
      const duplicate = await createCommunity(userA, {
        name: 'addis coffee lovers',
        description: 'Another one',
        category: 'Culture',
      }).expect(409);
      expect(duplicate.body.code).toBe('COMMUNITY_NAME_TAKEN');
      expect(store.communities.size).toBe(1);
    });

    it('validates name, description, category, and avatar', async () => {
      const shortName = await createCommunity(userA, {
        name: 'ab',
        description: 'Valid',
        category: 'Culture',
      }).expect(400);
      expect(shortName.body.code).toBe('VALIDATION_ERROR');

      const longName = await createCommunity(userA, {
        name: 'a'.repeat(81),
        description: 'Valid',
        category: 'Culture',
      }).expect(400);

      const noDescription = await createCommunity(userA, {
        name: 'Valid Name',
        category: 'Culture',
      }).expect(400);

      const blankDescription = await createCommunity(userA, {
        name: 'Valid Name',
        description: '   ',
        category: 'Culture',
      }).expect(400);

      const noCategory = await createCommunity(userA, {
        name: 'Valid Name',
        description: 'Valid',
      }).expect(400);

      const longAvatar = await createCommunity(userA, {
        name: 'Valid Name',
        description: 'Valid',
        category: 'Culture',
        avatarUrl: `/${'a'.repeat(500)}`,
      }).expect(400);

      expect(longName.body.code).toBe('VALIDATION_ERROR');
      expect(noDescription.body.code).toBe('VALIDATION_ERROR');
      expect(blankDescription.body.code).toBe('VALIDATION_ERROR');
      expect(noCategory.body.code).toBe('VALIDATION_ERROR');
      expect(longAvatar.body.code).toBe('VALIDATION_ERROR');
      expect(store.communities.size).toBe(0);
    });

    it('requires authentication', async () => {
      await http()
        .post('/api/v1/communities')
        .send({
          name: 'No Auth',
          description: 'No auth',
          category: 'Culture',
        })
        .expect(401);
    });
  });

  describe('discovery, details, and member-only access', () => {
    it('lists and searches communities with viewer membership state', async () => {
      const first = await defaultCommunity(userA, {
        name: 'Coffee Circle',
        description: 'Buna culture',
        category: 'Culture',
      });
      const second = await defaultCommunity(userA, {
        name: 'Tech Addis',
        description: 'Software meetups',
        category: 'Technology',
      });
      await addMember(first.id, userB);

      const list = await http().get('/api/v1/communities').set(auth(userF));
      expect(list.status).toBe(200);
      expect(list.body.items.map((c: CommunityBody) => c.id)).toEqual([
        second.id,
        first.id,
      ]);
      expect(list.body.items[0]).toMatchObject({
        myRole: null,
        myRequestStatus: null,
        memberCount: 1,
      });
      expect(list.body.items[0].members).toBeUndefined();

      const asMember = await http()
        .get('/api/v1/communities')
        .set(auth(userB))
        .expect(200);
      const coffee = asMember.body.items.find(
        (c: CommunityBody) => c.id === first.id,
      ) as CommunityBody;
      expect(coffee).toMatchObject({
        myRole: 'member',
        myRequestStatus: null,
        memberCount: 2,
      });

      const byName = await http()
        .get('/api/v1/communities?q=coffee')
        .set(auth(userF))
        .expect(200);
      expect(byName.body.items.map((c: CommunityBody) => c.id)).toEqual([
        first.id,
      ]);

      const byDescription = await http()
        .get('/api/v1/communities?q=meetups')
        .set(auth(userF))
        .expect(200);
      expect(byDescription.body.items.map((c: CommunityBody) => c.id)).toEqual([
        second.id,
      ]);

      const byCategory = await http()
        .get('/api/v1/communities?category=technology')
        .set(auth(userF))
        .expect(200);
      expect(byCategory.body.items.map((c: CommunityBody) => c.id)).toEqual([
        second.id,
      ]);

      const noMatch = await http()
        .get('/api/v1/communities?q=zzzz')
        .set(auth(userF))
        .expect(200);
      expect(noMatch.body.items).toHaveLength(0);
    });

    it('paginates communities with an opaque cursor', async () => {
      await defaultCommunity(userA, { name: 'First Community' });
      await defaultCommunity(userA, { name: 'Second Community' });
      await defaultCommunity(userA, { name: 'Third Community' });

      const page1 = await http()
        .get('/api/v1/communities?limit=2')
        .set(auth(userA))
        .expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(typeof page1.body.nextCursor).toBe('string');

      const page2 = await http()
        .get(
          `/api/v1/communities?limit=2&cursor=${encodeURIComponent(
            page1.body.nextCursor,
          )}`,
        )
        .set(auth(userA))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.nextCursor).toBeNull();

      const badCursor = await http()
        .get('/api/v1/communities?cursor=bad')
        .set(auth(userA))
        .expect(400);
      expect(badCursor.body.code).toBe('VALIDATION_ERROR');
    });

    it('shows public details, hides members from non-members, and protects member list', async () => {
      const community = await defaultCommunity();

      const outsider = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userF))
        .expect(200);
      expect(outsider.body).toMatchObject({
        id: community.id,
        name: 'Addis Coffee Lovers',
        myRole: null,
        memberCount: 1,
        pendingRequestCount: null,
      });
      expect(outsider.body.members).toBeUndefined();

      const memberList = await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userF))
        .expect(403);
      expect(memberList.body.code).toBe('COMMUNITY_MEMBERSHIP_REQUIRED');

      const owner = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .expect(200);
      expect(owner.body.members).toEqual([
        expect.objectContaining({ id: userA, role: 'owner' }),
      ]);
      expect(owner.body.pendingRequestCount).toBe(0);

      const members = await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userA))
        .expect(200);
      expect(members.body.items).toEqual([
        expect.objectContaining({ id: userA, role: 'owner' }),
      ]);

      const missing = await http()
        .get(`/api/v1/communities/${missingId}`)
        .set(auth(userA))
        .expect(404);
      expect(missing.body.code).toBe('COMMUNITY_NOT_FOUND');
    });

    it('requires authentication for all read endpoints', async () => {
      const community = await defaultCommunity();
      await http().get('/api/v1/communities').expect(401);
      await http().get(`/api/v1/communities/${community.id}`).expect(401);
      await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .expect(401);
      await http()
        .get(`/api/v1/communities/${community.id}/join-requests`)
        .expect(401);
    });
  });

  describe('join requests and approval', () => {
    it('lets a non-member request to join and records the event', async () => {
      const community = await defaultCommunity();
      const response = await requestJoin(userB, community.id).expect(201);
      const request = response.body as RequestBody;
      expect(request).toMatchObject({
        communityId: community.id,
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        user: {
          id: userB,
          username: 'dawit_kebede',
          displayName: 'Dawit Kebede',
        },
      });

      const event = store.events.find(
        (e) => e.envelope.eventType === 'community.membership_requested',
      );
      expect(event).toMatchObject({
        topic: 'community.events',
        eventKey: community.id,
        envelope: {
          eventType: 'community.membership_requested',
          producer: 'communities',
          payload: {
            communityId: community.id,
            requestId: request.id,
            userId: userB,
            ownerId: userA,
          },
        },
      });

      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userB))
        .expect(200);
      expect(detail.body).toMatchObject({
        myRole: null,
        myRequestStatus: 'pending',
        memberCount: 1,
      });
      expect(detail.body.members).toBeUndefined();

      // A member list still requires approved membership while pending.
      await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userB))
        .expect(403);
    });

    it('allows only one pending request per user per community', async () => {
      const community = await defaultCommunity();
      const results = await Promise.all([
        requestJoin(userB, community.id),
        requestJoin(userB, community.id),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409]);
      const conflict = results.find((r) => r.status === 409)!;
      expect(conflict.body.code).toBe('COMMUNITY_REQUEST_PENDING');
      expect(store.events).toHaveLength(1);

      const again = await requestJoin(userB, community.id).expect(409);
      expect(again.body.code).toBe('COMMUNITY_REQUEST_PENDING');
    });

    it('rejects a request from an existing member', async () => {
      const community = await defaultCommunity();
      const existing = await requestJoin(userA, community.id).expect(409);
      expect(existing.body.code).toBe('COMMUNITY_ALREADY_MEMBER');

      await addMember(community.id, userB);
      const memberRetry = await requestJoin(userB, community.id).expect(409);
      expect(memberRetry.body.code).toBe('COMMUNITY_ALREADY_MEMBER');
    });

    it('rejects requests to a missing community or from a suspended user', async () => {
      const missing = await requestJoin(userB, missingId).expect(404);
      expect(missing.body.code).toBe('COMMUNITY_NOT_FOUND');

      const community = await defaultCommunity();
      const sessionId = randomUUID();
      authRepository.sessions.set(sessionId, {
        id: sessionId,
        userId: userSuspended,
      });
      tokens.set(
        userSuspended,
        await tokenService.signAccessToken({
          sub: userSuspended,
          sid: sessionId,
          role: 'user',
        }),
      );
      await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userSuspended))
        .expect(401);
    });

    it('lets an owner approve a pending request atomically and records the event', async () => {
      const community = await defaultCommunity();
      const requested = await requestJoin(userB, community.id).expect(201);
      const requestId = requested.body.id as string;

      const approved = await approve(userA, requestId).expect(200);
      expect(approved.body).toMatchObject({
        id: requestId,
        communityId: community.id,
        status: 'approved',
        reviewedBy: userA,
        user: { id: userB },
      });
      expect(approved.body.reviewedAt).toEqual(expect.any(String));

      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userB))
        .expect(200);
      expect(detail.body).toMatchObject({
        myRole: 'member',
        myRequestStatus: null,
        memberCount: 2,
      });
      expect(
        (detail.body.members as Array<{ id: string }>).map((m) => m.id).sort(),
      ).toEqual([userA, userB].sort());

      const event = store.events.find(
        (e) => e.envelope.eventType === 'community.membership_approved',
      );
      expect(event).toMatchObject({
        topic: 'community.events',
        eventKey: community.id,
        envelope: {
          producer: 'communities',
          payload: {
            communityId: community.id,
            requestId,
            userId: userB,
            reviewedBy: userA,
          },
        },
      });

      const approvedAgain = await approve(userA, requestId).expect(409);
      expect(approvedAgain.body.code).toBe('COMMUNITY_REQUEST_NOT_PENDING');
    });

    it('rejects a pending request and lets the user request again later', async () => {
      const community = await defaultCommunity();
      const requested = await requestJoin(userB, community.id).expect(201);
      const requestId = requested.body.id as string;

      const rejected = await reject(userA, requestId).expect(200);
      expect(rejected.body).toMatchObject({
        id: requestId,
        status: 'rejected',
        reviewedBy: userA,
      });

      const event = store.events.find(
        (e) => e.envelope.eventType === 'community.membership_rejected',
      );
      expect(event).toMatchObject({
        topic: 'community.events',
        envelope: {
          payload: {
            communityId: community.id,
            requestId,
            userId: userB,
            reviewedBy: userA,
          },
        },
      });

      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userB))
        .expect(200);
      expect(detail.body).toMatchObject({
        myRole: null,
        myRequestStatus: 'rejected',
        memberCount: 1,
      });

      // Rejected status is not a pending request, so a new request is allowed.
      const retry = await requestJoin(userB, community.id).expect(201);
      expect(retry.body.status).toBe('pending');

      // The rejected request cannot be approved later.
      await approve(userA, requestId).expect(409);
    });

    it('allows admins but not regular members or outsiders to review requests', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await changeRole(userA, community.id, userB, 'admin').expect(200);
      const requested = await requestJoin(userC, community.id).expect(201);
      const requestId = requested.body.id as string;

      // The admin sees the pending request and can approve it.
      const adminList = await listRequests(userB, community.id).expect(200);
      expect(adminList.body.items).toHaveLength(1);
      expect(adminList.body.items[0]).toMatchObject({
        id: requestId,
        status: 'pending',
        user: { id: userC },
      });
      await approve(userB, requestId).expect(200);

      const second = await requestJoin(userC, community.id).expect(409);
      expect(second.body.code).toBe('COMMUNITY_ALREADY_MEMBER');

      // Owner can reject a new request from another user.
      const other = await requestJoin(userF, community.id).expect(201);
      await reject(userB, other.body.id as string).expect(200);

      // A member who is not an admin cannot view requests or review.
      // Remove C and use C as a regular member viewer.
      await removeMember(userA, community.id, userC).expect(200);
      await addMember(community.id, userC);
      const asRegularMember = await listRequests(userC, community.id).expect(
        403,
      );
      expect(asRegularMember.body.code).toBe('COMMUNITY_FORBIDDEN');

      const outsiderList = await listRequests(userF, community.id).expect(403);
      expect(outsiderList.body.code).toBe('COMMUNITY_FORBIDDEN');

      const pending = await requestJoin(userF, community.id).expect(201);
      const outsiderApprove = await approve(
        userF,
        pending.body.id as string,
      ).expect(404);
      expect(outsiderApprove.body.code).toBe('COMMUNITY_NOT_FOUND');
    });

    it('lists requests by status and rejects unknown status values', async () => {
      const community = await defaultCommunity();
      const first = await requestJoin(userB, community.id).expect(201);
      await approve(userA, first.body.id as string).expect(200);
      const second = await requestJoin(userC, community.id).expect(201);
      await reject(userA, second.body.id as string).expect(200);

      const approved = await listRequests(
        userA,
        community.id,
        'approved',
      ).expect(200);
      expect(approved.body.items.map((r: RequestBody) => r.id)).toEqual([
        first.body.id,
      ]);
      const rejected = await listRequests(
        userA,
        community.id,
        'rejected',
      ).expect(200);
      expect(rejected.body.items.map((r: RequestBody) => r.id)).toEqual([
        second.body.id,
      ]);
      const pending = await listRequests(userA, community.id).expect(200);
      expect(pending.body.items).toHaveLength(0);

      const bad = await listRequests(userA, community.id, 'bogus').expect(400);
      expect(bad.body.code).toBe('VALIDATION_ERROR');

      const missing = await approve(userA, missingId).expect(404);
      expect(missing.body.code).toBe('COMMUNITY_REQUEST_NOT_FOUND');
    });

    it('keeps concurrent approvals and conflicting decisions single-winner', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await changeRole(userA, community.id, userB, 'admin').expect(200);
      const requested = await requestJoin(userC, community.id).expect(201);
      const requestId = requested.body.id as string;

      const decisions = await Promise.all([
        approve(userA, requestId),
        reject(userB, requestId),
        approve(userA, requestId),
      ]);
      const ok = decisions.filter((r) => r.status === 200);
      const conflicts = decisions.filter((r) => r.status === 409);
      expect(ok).toHaveLength(1);
      expect(conflicts).toHaveLength(2);
      for (const conflict of conflicts) {
        expect(conflict.body.code).toBe('COMMUNITY_REQUEST_NOT_PENDING');
      }
      const reviewEvents = store.events.filter(
        (e) =>
          (e.envelope.eventType === 'community.membership_approved' ||
            e.envelope.eventType === 'community.membership_rejected') &&
          e.envelope.payload.requestId === requestId,
      );
      expect(reviewEvents).toHaveLength(1);
      const memberRow = store.members.get(store.memberKey(community.id, userC));
      expect(Boolean(memberRow)).toBe(ok[0].body.status === 'approved');
    });
  });

  describe('membership management and roles', () => {
    it('lets members leave, removes access, and allows a new request', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);

      const left = await removeMember(userB, community.id, userB).expect(200);
      expect(left.body).toEqual({
        communityId: community.id,
        userId: userB,
        left: true,
      });

      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userB))
        .expect(200);
      expect(detail.body).toMatchObject({
        myRole: null,
        myRequestStatus: null,
        memberCount: 1,
      });
      expect(detail.body.members).toBeUndefined();
      await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userB))
        .expect(403);

      // Leaving twice returns 404: the former member has no access.
      const again = await removeMember(userB, community.id, userB).expect(404);
      expect(again.body.code).toBe('COMMUNITY_NOT_FOUND');

      // A former member can request again.
      await requestJoin(userB, community.id).expect(201);
    });

    it('blocks the owner from leaving or being removed', async () => {
      const community = await defaultCommunity();
      expect(community.ownerId).toBe(userA);

      const leave = await removeMember(userA, community.id, userA).expect(403);
      expect(leave.body.code).toBe('COMMUNITY_OWNER_CANNOT_LEAVE');

      await addMember(community.id, userB);
      await changeRole(userA, community.id, userB, 'admin').expect(200);
      const adminRemoveOwner = await removeMember(
        userB,
        community.id,
        userA,
      ).expect(403);
      expect(adminRemoveOwner.body.code).toBe('COMMUNITY_FORBIDDEN');
    });

    it('lets admins remove regular members, and the owner remove admins', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await addMember(community.id, userC);
      await changeRole(userA, community.id, userB, 'admin').expect(200);

      // Admin removes a regular member.
      const removed = await removeMember(userB, community.id, userC).expect(
        200,
      );
      expect(removed.body).toEqual({
        communityId: community.id,
        userId: userC,
        left: false,
      });
      await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userC))
        .expect(403);

      // Admin cannot remove another admin.
      await addMember(community.id, userC);
      await changeRole(userA, community.id, userC, 'admin').expect(200);
      const removeAdmin = await removeMember(userB, community.id, userC).expect(
        403,
      );
      expect(removeAdmin.body.code).toBe('COMMUNITY_FORBIDDEN');

      // Owner removes an admin.
      await removeMember(userA, community.id, userC).expect(200);

      // A regular member cannot remove others.
      await addMember(community.id, userC);
      const memberRemove = await removeMember(
        userC,
        community.id,
        userB,
      ).expect(403);
      expect(memberRemove.body.code).toBe('COMMUNITY_FORBIDDEN');

      // Outsiders get 404.
      const outsider = await removeMember(userF, community.id, userB).expect(
        404,
      );
      expect(outsider.body.code).toBe('COMMUNITY_NOT_FOUND');
    });

    it('promotes and demotes admins only as the owner', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await addMember(community.id, userC);

      const promote = await changeRole(
        userA,
        community.id,
        userB,
        'admin',
      ).expect(200);
      expect(
        (promote.body.members as Array<{ id: string; role: string }>).find(
          (m) => m.id === userB,
        )?.role,
      ).toBe('admin');

      // Admin and regular member cannot change roles.
      const adminChange = await changeRole(
        userB,
        community.id,
        userC,
        'admin',
      ).expect(403);
      expect(adminChange.body.code).toBe('COMMUNITY_FORBIDDEN');
      const memberChange = await changeRole(
        userC,
        community.id,
        userB,
        'member',
      ).expect(403);
      expect(memberChange.body.code).toBe('COMMUNITY_FORBIDDEN');

      // The owner role cannot be assigned or removed.
      const toOwner = await changeRole(
        userA,
        community.id,
        userB,
        'owner',
      ).expect(400);
      expect(toOwner.body.code).toBe('VALIDATION_ERROR');
      const fromOwner = await changeRole(
        userA,
        community.id,
        userA,
        'member',
      ).expect(403);
      expect(fromOwner.body.code).toBe('COMMUNITY_FORBIDDEN');

      const demote = await changeRole(
        userA,
        community.id,
        userB,
        'member',
      ).expect(200);
      expect(
        (demote.body.members as Array<{ id: string; role: string }>).find(
          (m) => m.id === userB,
        )?.role,
      ).toBe('member');

      const missing = await changeRole(
        userA,
        community.id,
        missingId,
        'admin',
      ).expect(404);
      expect(missing.body.code).toBe('COMMUNITY_MEMBER_NOT_FOUND');

      const outsider = await changeRole(
        userF,
        community.id,
        userB,
        'admin',
      ).expect(404);
      expect(outsider.body.code).toBe('COMMUNITY_NOT_FOUND');
    });

    it('lets the owner and admins update community details', async () => {
      const community = await defaultCommunity();
      const byOwner = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .send({
          name: '  Addis Buna Lovers  ',
          description: 'Updated description',
          category: 'Food',
          avatarUrl: '/media/communities/new.png',
        })
        .expect(200);
      expect(byOwner.body).toMatchObject({
        name: 'Addis Buna Lovers',
        description: 'Updated description',
        category: 'Food',
        avatarUrl: '/media/communities/new.png',
      });

      await addMember(community.id, userB);
      await changeRole(userA, community.id, userB, 'admin').expect(200);
      const byAdmin = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userB))
        .send({ name: 'Buna Community', avatarUrl: null })
        .expect(200);
      expect(byAdmin.body).toMatchObject({
        name: 'Buna Community',
        avatarUrl: null,
      });

      // A duplicate name is rejected on update.
      await defaultCommunity(userA, { name: 'Taken Name' });
      const duplicate = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .send({ name: 'taken name' })
        .expect(409);
      expect(duplicate.body.code).toBe('COMMUNITY_NAME_TAKEN');

      await addMember(community.id, userC);
      const byMember = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userC))
        .send({ name: 'Nope' })
        .expect(403);
      expect(byMember.body.code).toBe('COMMUNITY_FORBIDDEN');

      const byOutsider = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userF))
        .send({ name: 'Nope' })
        .expect(404);
      expect(byOutsider.body.code).toBe('COMMUNITY_NOT_FOUND');

      const empty = await http()
        .patch(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .send({})
        .expect(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('blocking interactions', () => {
    it('hides blocked pairs from member lists in both directions but keeps membership', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await addMember(community.id, userC);
      store.block(userB, userA); // B blocks the owner A.

      const asA = await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userA))
        .expect(200);
      expect(asA.body.items.map((m: { id: string }) => m.id)).toEqual([
        userA,
        userC,
      ]);

      const asB = await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userB))
        .expect(200);
      expect(asB.body.items.map((m: { id: string }) => m.id)).toEqual([
        userB,
        userC,
      ]);

      const asC = await http()
        .get(`/api/v1/communities/${community.id}/members`)
        .set(auth(userC))
        .expect(200);
      expect(
        (asC.body.items as Array<{ id: string }>).map((m) => m.id).sort(),
      ).toEqual([userA, userB, userC].sort());

      // Membership and member count are unchanged.
      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .expect(200);
      expect(detail.body.memberCount).toBe(3);
    });

    it('hides a blocked requester from one admin but lets another admin handle it', async () => {
      const community = await defaultCommunity();
      await addMember(community.id, userB);
      await addMember(community.id, userC);
      await changeRole(userA, community.id, userB, 'admin').expect(200);
      await changeRole(userA, community.id, userC, 'admin').expect(200);
      store.block(userB, userF); // Admin B blocks requester F.

      const requested = await requestJoin(userF, community.id).expect(201);

      const asB = await listRequests(userB, community.id).expect(200);
      expect(asB.body.items).toHaveLength(0);

      const asC = await listRequests(userC, community.id).expect(200);
      expect(asC.body.items.map((r: RequestBody) => r.id)).toEqual([
        requested.body.id,
      ]);

      // Admin C can still review the request.
      await approve(userC, requested.body.id as string).expect(200);
    });

    it('hides a blocked requester from the owner request list too', async () => {
      const community = await defaultCommunity();
      store.block(userA, userB);
      const requested = await requestJoin(userB, community.id).expect(201);

      const asA = await listRequests(userA, community.id).expect(200);
      expect(asA.body.items).toHaveLength(0);

      // The pending count still reflects the request for the owner.
      const detail = await http()
        .get(`/api/v1/communities/${community.id}`)
        .set(auth(userA))
        .expect(200);
      expect(detail.body.pendingRequestCount).toBe(1);

      // The requester can still leave or be removed later.
      expect(requested.body.status).toBe('pending');
    });
  });
});
