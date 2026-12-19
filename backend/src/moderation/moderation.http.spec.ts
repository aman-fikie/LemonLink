import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type supertest from 'supertest';
import { AuthRepository } from '../auth/auth.repository';
import { TokenService } from '../auth/token.service';
import { CallsService } from '../calls/calls.service';
import { configureApp } from '../bootstrap';
import { ConnectionsService } from '../connections/connections.service';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { LemonExchangeService } from '../lemon-exchange/lemon-exchange.service';
import { MessagingService } from '../messaging/messaging.service';
import { FeedCacheService } from '../posts/feed-cache.service';
import { PostsService } from '../posts/posts.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { StoriesService } from '../stories/stories.service';
import { StoryCacheService } from '../stories/story-cache.service';
import { setupSwagger } from '../swagger';
import { ModerationRepository } from './moderation.repository';
import {
  FakeModerationAuthRepository,
  FakeModerationDatabaseService,
  FakeModerationOutboxService,
  FakeModerationRepository,
  FakeModerationStore,
  makeModerationServiceFakes,
} from './testing/moderation-fakes';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const moderator = '44444444-4444-4444-8444-444444444444';
const outsider = '55555555-5555-4555-8555-555555555555';
const missingId = '99999999-9999-4999-8999-999999999999';
const postId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const storyId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const messageId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const communityId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

interface ReportBody {
  id: string;
  reporter: { id: string; username: string; displayName: string };
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  history?: Array<{
    id: string;
    action: string;
    moderator: { id: string } | null;
    fromStatus: string | null;
    toStatus: string | null;
  }>;
}

const store = new FakeModerationStore();
const database = new FakeModerationDatabaseService(store);
const authRepository = new FakeModerationAuthRepository(store);
const repository = new FakeModerationRepository(store);
const outbox = new FakeModerationOutboxService(store);
const fakes = makeModerationServiceFakes(store);
const redis = { ping: jest.fn() };
const kafka = { ping: jest.fn() };

function seedUsers(): void {
  const users = [
    {
      id: userA,
      username: 'mekdes_alemu',
      displayName: 'Mekdes Alemu',
      role: 'user' as const,
    },
    {
      id: userB,
      username: 'dawit_kebede',
      displayName: 'Dawit Kebede',
      role: 'user' as const,
    },
    {
      id: userC,
      username: 'selam_tadesse',
      displayName: 'Selam Tadesse',
      role: 'user' as const,
    },
    {
      id: moderator,
      username: 'mod_operator',
      displayName: 'Moderator',
      role: 'moderator' as const,
    },
    {
      id: outsider,
      username: 'outside_user',
      displayName: 'Outside User',
      role: 'user' as const,
    },
  ];
  for (const user of users) {
    authRepository.addUser({
      id: user.id,
      username: user.username,
      role: user.role,
    });
    store.addUser({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: null,
      status: 'active',
      role: user.role,
    });
  }
  store.targets.set(store.targetKey('post', postId), {
    visible: true,
    authorId: userB,
  });
  store.content.set(`post:${postId}`, { authorId: userB, removed: false });
  store.targets.set(store.targetKey('story', storyId), {
    visible: true,
    authorId: userB,
  });
  store.content.set(`story:${storyId}`, { authorId: userB, removed: false });
  store.targets.set(store.targetKey('message', messageId), {
    visible: true,
    authorId: userB,
  });
  store.content.set(`message:${messageId}`, {
    authorId: userB,
    removed: false,
  });
  store.targets.set(store.targetKey('community', communityId), {
    visible: true,
    authorId: userA,
  });
  for (const id of [userA, userB, userC, outsider]) {
    store.targets.set(store.targetKey('user', id), {
      visible: true,
      authorId: id,
    });
  }
}

describe('Moderation, blocking, and reporting HTTP endpoints', () => {
  let app: INestApplication;
  let tokenService: TokenService;
  let bus: RealtimeBus;
  const tokens = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const auth = (userId: string) => ({
    Authorization: `Bearer ${tokens.get(userId)}`,
  });

  function block(from: string, userId: string) {
    return http().post('/api/v1/blocks').set(auth(from)).send({ userId });
  }

  function createReport(
    from: string,
    body: Record<string, unknown>,
  ): supertest.Test {
    return http().post('/api/v1/reports').set(auth(from)).send(body);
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
      .overrideProvider(ModerationRepository)
      .useValue(repository)
      .overrideProvider(ConnectionsService)
      .useValue(fakes.connections)
      .overrideProvider(LemonExchangeService)
      .useValue(fakes.lemonExchange)
      .overrideProvider(CallsService)
      .useValue(fakes.calls)
      .overrideProvider(FeedCacheService)
      .useValue(fakes.feedCache)
      .overrideProvider(StoryCacheService)
      .useValue(fakes.storyCache)
      .overrideProvider(PostsService)
      .useValue(fakes.posts)
      .overrideProvider(StoriesService)
      .useValue(fakes.stories)
      .overrideProvider(MessagingService)
      .useValue(fakes.messaging)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
    tokenService = moduleRef.get(TokenService, { strict: false });
    bus = moduleRef.get(RealtimeBus, { strict: false });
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
    jest.clearAllMocks();

    for (const userId of [userA, userB, userC, moderator, outsider]) {
      const sessionId = randomUUID();
      authRepository.sessions.set(sessionId, { id: sessionId, userId });
      tokens.set(
        userId,
        await tokenService.signAccessToken({
          sub: userId,
          sid: sessionId,
          role: userId === moderator ? 'moderator' : 'user',
        }),
      );
    }
  });

  describe('blocking controls and full-blocking side effects', () => {
    it('requires authentication for block endpoints', async () => {
      await http().get('/api/v1/blocks').expect(401);
      await http().post('/api/v1/blocks').send({ userId: userB }).expect(401);
      await http().delete(`/api/v1/blocks/${userB}`).expect(401);
    });

    it('rejects self blocks and missing users', async () => {
      const self = await block(userA, userA).expect(400);
      expect(self.body.code).toBe('BLOCK_SELF_NOT_ALLOWED');

      const missing = await block(userA, missingId).expect(404);
      expect(missing.body.code).toBe('USER_NOT_FOUND');
      expect(store.blocks.size).toBe(0);
    });

    it('creates a full block: removes connection, cancels exchanges, ends calls, invalidates caches, emits user.blocked', async () => {
      const pair = store.pairKey(userA, userB);
      store.removedConnections.add(pair);
      store.pendingExchanges.add(pair);
      store.activeCalls.set(pair, {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        callerId: userA,
        calleeId: userB,
      });
      const publishSpy = jest.spyOn(bus, 'publish');

      const response = await block(userA, userB).expect(201);
      expect(response.body).toEqual({ userId: userB, blocked: true });
      expect(store.blocks.has(`${userA}:${userB}`)).toBe(true);
      expect(store.removedConnections.has(pair)).toBe(false);
      expect(store.pendingExchanges.has(pair)).toBe(false);
      expect(store.activeCalls.has(pair)).toBe(false);
      expect(store.endedCallIds).toEqual([
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      ]);
      expect(fakes.calls.finalizeEndedCalls).toHaveBeenCalledTimes(1);
      expect(store.invalidatedFeedUsers).toEqual(
        expect.arrayContaining([userA, userB]),
      );
      expect(store.invalidatedStoryUsers).toEqual(
        expect.arrayContaining([userA, userB]),
      );

      const types = store.events.map((e) => e.envelope.eventType);
      expect(types).toEqual(
        expect.arrayContaining(['connection.removed', 'user.blocked']),
      );
      const blockedEvent = store.events.find(
        (e) => e.envelope.eventType === 'user.blocked',
      );
      expect(blockedEvent).toMatchObject({
        topic: 'connection.events',
        envelope: {
          producer: 'moderation',
          payload: { blockerId: userA, blockedId: userB },
        },
      });
      expect(publishSpy).toHaveBeenCalledWith({
        type: 'user.blocked',
        blockerId: userA,
        blockedId: userB,
      });
      publishSpy.mockRestore();

      // Idempotent: blocking again does not create duplicate events.
      const again = await block(userA, userB).expect(201);
      expect(again.body.blocked).toBe(true);
      expect(
        store.events.filter((e) => e.envelope.eventType === 'user.blocked'),
      ).toHaveLength(1);
    });

    it('lists blocks only for the blocker and unblocks without restoring the connection', async () => {
      await block(userA, userB).expect(201);
      await block(userA, userC).expect(201);

      const asA = await http()
        .get('/api/v1/blocks')
        .set(auth(userA))
        .expect(200);
      expect(
        (asA.body.items as Array<{ id: string }>).map((u) => u.id).sort(),
      ).toEqual([userB, userC].sort());
      expect(asA.body.items[0]).toMatchObject({
        username: expect.any(String),
        displayName: expect.any(String),
        blockedAt: expect.any(String),
      });

      const asB = await http()
        .get('/api/v1/blocks')
        .set(auth(userB))
        .expect(200);
      expect(asB.body.items).toHaveLength(0);
      const connectionCallsBeforeUnblock =
        fakes.connections.removeInTransaction.mock.calls.length;

      const unblock = await http()
        .delete(`/api/v1/blocks/${userB}`)
        .set(auth(userA))
        .expect(200);
      expect(unblock.body).toEqual({ userId: userB, unblocked: true });
      expect(store.blocks.has(`${userA}:${userB}`)).toBe(false);
      expect(
        store.events.some((e) => e.envelope.eventType === 'user.unblocked'),
      ).toBe(true);
      // Unblocking does not touch connections or restore the old connection.
      expect(fakes.connections.removeInTransaction.mock.calls.length).toBe(
        connectionCallsBeforeUnblock,
      );
      expect(
        store.events.some((e) => e.envelope.eventType === 'connection.created'),
      ).toBe(false);

      const again = await http()
        .delete(`/api/v1/blocks/${userB}`)
        .set(auth(userA))
        .expect(404);
      expect(again.body.code).toBe('BLOCK_NOT_FOUND');
    });

    it('supports cursor pagination for the block list', async () => {
      await block(userA, userB).expect(201);
      await block(userA, userC).expect(201);
      const page1 = await http()
        .get('/api/v1/blocks?limit=1')
        .set(auth(userA))
        .expect(200);
      expect(page1.body.items).toHaveLength(1);
      expect(page1.body.nextCursor).toEqual(expect.any(String));

      const page2 = await http()
        .get(
          `/api/v1/blocks?limit=1&cursor=${encodeURIComponent(
            page1.body.nextCursor as string,
          )}`,
        )
        .set(auth(userA))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
      expect(page2.body.nextCursor).toBeNull();

      await http()
        .get('/api/v1/blocks?cursor=bad')
        .set(auth(userA))
        .expect(400);
    });
  });

  describe('report submission and status tracking', () => {
    it('requires authentication and validates fields', async () => {
      await http().post('/api/v1/reports').send({}).expect(401);

      const badReason = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'not-a-reason',
      }).expect(400);
      expect(badReason.body.code).toBe('VALIDATION_ERROR');

      const badType = await createReport(userA, {
        targetType: 'comment',
        targetId: postId,
        reason: 'spam',
      }).expect(400);
      expect(badType.body.code).toBe('VALIDATION_ERROR');

      const longDetails = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
        details: 'a'.repeat(1001),
      }).expect(400);
      expect(longDetails.body.code).toBe('VALIDATION_ERROR');

      const unknownField = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
        reporterId: userB,
      }).expect(400);
      expect(unknownField.body.code).toBe('VALIDATION_ERROR');
    });

    it('submits a report, records the event, and rejects duplicates', async () => {
      const response = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'harassment',
        details: '  This post targets me.  ',
      }).expect(201);
      const report = response.body as ReportBody;
      expect(report).toMatchObject({
        reporter: { id: userA, username: 'mekdes_alemu' },
        targetType: 'post',
        targetId: postId,
        reason: 'harassment',
        details: 'This post targets me.',
        status: 'open',
        reviewedBy: null,
        reviewedAt: null,
      });
      expect(report.id).toEqual(expect.any(String));

      const event = store.events.find(
        (e) => e.envelope.eventType === 'report.created',
      );
      expect(event).toMatchObject({
        topic: 'moderation.events',
        eventKey: `post:${postId}`,
        envelope: {
          producer: 'moderation',
          payload: {
            reportId: report.id,
            reporterId: userA,
            targetType: 'post',
            targetId: postId,
            reason: 'harassment',
          },
        },
      });

      const duplicate = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
      }).expect(409);
      expect(duplicate.body.code).toBe('REPORT_ALREADY_OPEN');

      // The same reporter can report the same target after the first closes.
      store.reports.get(report.id)!.status = 'dismissed';
      await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
      }).expect(201);
    });

    it('accepts every SRS target type and reason', async () => {
      const cases: Array<[string, string]> = [
        ['user', userB],
        ['post', postId],
        ['story', storyId],
        ['message', messageId],
        ['community', communityId],
      ];
      for (const [targetType, targetId] of cases) {
        const response = await createReport(userA, {
          targetType,
          targetId,
          reason: targetType === 'user' ? 'impersonation' : 'other',
        }).expect(201);
        expect(response.body).toMatchObject({ targetType, targetId });
      }
    });

    it('rejects self user reports, hidden targets, and blocked pairs', async () => {
      const self = await createReport(userA, {
        targetType: 'user',
        targetId: userA,
        reason: 'harassment',
      }).expect(400);
      expect(self.body.code).toBe('REPORT_SELF_NOT_ALLOWED');

      const missing = await createReport(userA, {
        targetType: 'post',
        targetId: missingId,
        reason: 'spam',
      }).expect(404);
      expect(missing.body.code).toBe('REPORT_TARGET_NOT_FOUND');

      // A hidden post target is not reachable.
      store.targets.get(store.targetKey('post', postId))!.visible = false;
      const hidden = await createReport(userA, {
        targetType: 'post',
        targetId: postId,
        reason: 'spam',
      }).expect(404);
      expect(hidden.body.code).toBe('REPORT_TARGET_NOT_FOUND');

      // A blocked pair cannot report the other user.
      store.block(userB, userA);
      const blocked = await createReport(userA, {
        targetType: 'user',
        targetId: userB,
        reason: 'harassment',
      }).expect(404);
      expect(blocked.body.code).toBe('REPORT_TARGET_NOT_FOUND');
    });

    it('tracks only my reports and hides other reporters', async () => {
      const mine = await createReport(userA, {
        targetType: 'story',
        targetId: storyId,
        reason: 'spam',
      }).expect(201);
      const theirs = await createReport(userC, {
        targetType: 'community',
        targetId: communityId,
        reason: 'other',
      }).expect(201);

      const list = await http()
        .get('/api/v1/reports')
        .set(auth(userA))
        .expect(200);
      expect(list.body.items.map((r: ReportBody) => r.id)).toEqual([
        mine.body.id,
      ]);
      expect(list.body.items[0].reporter.id).toBe(userA);

      const filtered = await http()
        .get('/api/v1/reports?status=dismissed')
        .set(auth(userA))
        .expect(200);
      expect(filtered.body.items).toHaveLength(0);

      const detail = await http()
        .get(`/api/v1/reports/${mine.body.id}`)
        .set(auth(userA))
        .expect(200);
      expect(detail.body.history).toEqual([]);

      const otherDetail = await http()
        .get(`/api/v1/reports/${theirs.body.id}`)
        .set(auth(userA))
        .expect(404);
      expect(otherDetail.body.code).toBe('REPORT_NOT_FOUND');
      await http()
        .get(`/api/v1/reports/${mine.body.id}`)
        .set(auth(userC))
        .expect(404);
    });
  });

  describe('platform moderation permissions and actions', () => {
    async function openReport(
      from = userA,
      targetType = 'post',
      targetId = postId,
      reason = 'spam',
    ): Promise<ReportBody> {
      const response = await createReport(from, {
        targetType,
        targetId,
        reason,
      }).expect(201);
      return response.body as ReportBody;
    }

    it('denies moderation endpoints to regular users', async () => {
      const report = await openReport();
      const list = await http()
        .get('/api/v1/moderation/reports')
        .set(auth(userA))
        .expect(403);
      expect(list.body.code).toBe('MODERATOR_REQUIRED');

      const detail = await http()
        .get(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(userA))
        .expect(403);
      expect(detail.body.code).toBe('MODERATOR_REQUIRED');

      const update = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(userA))
        .send({ status: 'reviewing' })
        .expect(403);
      expect(update.body.code).toBe('MODERATOR_REQUIRED');

      await http().get('/api/v1/moderation/reports').expect(401);
    });

    it('lets a platform moderator list reports by status and read history', async () => {
      const first = await openReport(userA, 'post', postId, 'harassment');
      const second = await openReport(userC, 'community', communityId, 'other');
      store.reports.get(second.id)!.status = 'resolved';

      const queue = await http()
        .get('/api/v1/moderation/reports')
        .set(auth(moderator))
        .expect(200);
      expect(queue.body.items.map((r: ReportBody) => r.id)).toEqual([first.id]);
      expect(queue.body.items[0].reporter.id).toBe(userA);

      const resolved = await http()
        .get('/api/v1/moderation/reports?status=resolved')
        .set(auth(moderator))
        .expect(200);
      expect(resolved.body.items.map((r: ReportBody) => r.id)).toEqual([
        second.id,
      ]);

      const byType = await http()
        .get('/api/v1/moderation/reports?status=resolved&targetType=community')
        .set(auth(moderator))
        .expect(200);
      expect(byType.body.items).toHaveLength(1);

      const detail = await http()
        .get(`/api/v1/moderation/reports/${first.id}`)
        .set(auth(moderator))
        .expect(200);
      expect(detail.body.history).toEqual([]);

      const missing = await http()
        .get(`/api/v1/moderation/reports/${missingId}`)
        .set(auth(moderator))
        .expect(404);
      expect(missing.body.code).toBe('REPORT_NOT_FOUND');
    });

    it('changes status, audits the action, and rejects changes after close', async () => {
      const report = await openReport();

      const empty = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({})
        .expect(400);
      expect(empty.body.code).toBe('VALIDATION_ERROR');

      const invalid = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ status: 'bogus' })
        .expect(400);
      expect(invalid.body.code).toBe('VALIDATION_ERROR');

      const reviewing = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ status: 'reviewing' })
        .expect(200);
      expect(reviewing.body).toMatchObject({
        status: 'reviewing',
        reviewedBy: moderator,
      });
      expect(reviewing.body.reviewedAt).toEqual(expect.any(String));
      expect(reviewing.body.history).toEqual([
        expect.objectContaining({
          action: 'report_status_changed',
          moderator: expect.objectContaining({ id: moderator }),
          fromStatus: 'open',
          toStatus: 'reviewing',
        }),
      ]);

      const closed = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ status: 'dismissed' })
        .expect(200);
      expect(closed.body.status).toBe('dismissed');
      expect(closed.body.history).toHaveLength(2);

      const reclose = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ status: 'reviewing' })
        .expect(409);
      expect(reclose.body.code).toBe('REPORT_ALREADY_CLOSED');

      const mine = await http()
        .get(`/api/v1/reports/${report.id}`)
        .set(auth(userA))
        .expect(200);
      expect(mine.body).toMatchObject({
        status: 'dismissed',
        reviewedBy: moderator,
      });
      expect(mine.body.history).toHaveLength(2);

      expect(
        store.events.some(
          (e) => e.envelope.eventType === 'moderation.action_taken',
        ),
      ).toBe(false);
    });

    it('removes reported content through the moderation path with audit and event', async () => {
      const report = await openReport(userA, 'post', postId, 'harassment');

      const removed = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(200);
      expect(removed.body).toMatchObject({
        status: 'resolved',
        reviewedBy: moderator,
      });
      expect(store.content.get(`post:${postId}`)!.removed).toBe(true);
      expect(fakes.posts.removePostAsModerator).toHaveBeenCalledWith(postId);
      expect(
        (removed.body.history as Array<{ action: string }>).map(
          (h) => h.action,
        ),
      ).toEqual(['report_status_changed', 'content_removed']);
      expect(removed.body.history).toEqual([
        expect.objectContaining({ fromStatus: 'open', toStatus: 'resolved' }),
        expect.objectContaining({
          action: 'content_removed',
          moderator: expect.objectContaining({ id: moderator }),
        }),
      ]);

      const event = store.events.find(
        (e) => e.envelope.eventType === 'moderation.action_taken',
      );
      expect(event).toMatchObject({
        topic: 'moderation.events',
        envelope: {
          payload: {
            reportId: report.id,
            moderatorId: moderator,
            action: 'content_removed',
            targetType: 'post',
            targetId: postId,
            affectedUserId: userB,
          },
        },
      });

      // A second action on the closed report is rejected.
      const again = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(409);
      expect(again.body.code).toBe('REPORT_ALREADY_CLOSED');
    });

    it('removes stories and messages through the moderation path', async () => {
      const storyReport = await openReport(userA, 'story', storyId, 'spam');
      await http()
        .patch(`/api/v1/moderation/reports/${storyReport.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(200);
      expect(store.content.get(`story:${storyId}`)!.removed).toBe(true);
      expect(fakes.stories.removeStoryAsModerator).toHaveBeenCalledWith(
        storyId,
      );

      const messageReport = await openReport(
        userA,
        'message',
        messageId,
        'spam',
      );
      await http()
        .patch(`/api/v1/moderation/reports/${messageReport.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(200);
      expect(store.content.get(`message:${messageId}`)!.removed).toBe(true);
      expect(fakes.messaging.removeMessageAsModerator).toHaveBeenCalledWith(
        messageId,
      );
    });

    it('rejects content actions for wrong targets or already removed content', async () => {
      const userReport = await openReport(userA, 'user', userB, 'harassment');
      const notAllowed = await http()
        .patch(`/api/v1/moderation/reports/${userReport.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(400);
      expect(notAllowed.body.code).toBe('MODERATION_ACTION_NOT_ALLOWED');

      const communityReport = await openReport(
        userC,
        'community',
        communityId,
        'other',
      );
      const suspendCommunity = await http()
        .patch(`/api/v1/moderation/reports/${communityReport.id}`)
        .set(auth(moderator))
        .send({ action: 'suspend_user' })
        .expect(400);
      expect(suspendCommunity.body.code).toBe('MODERATION_ACTION_NOT_ALLOWED');

      const postReport = await openReport(userA, 'post', postId, 'spam');
      store.content.get(`post:${postId}`)!.removed = true;
      const unavailable = await http()
        .patch(`/api/v1/moderation/reports/${postReport.id}`)
        .set(auth(moderator))
        .send({ action: 'remove_content' })
        .expect(409);
      expect(unavailable.body.code).toBe('REPORT_TARGET_NOT_ACTIONABLE');
    });

    it('suspends an account: revokes sessions, blocks API access, audits, notifies, and closes the report', async () => {
      const report = await openReport(userA, 'user', userB, 'harassment');
      const publishSpy = jest.spyOn(bus, 'publish');

      const suspended = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ action: 'suspend_user' })
        .expect(200);
      expect(suspended.body).toMatchObject({
        status: 'resolved',
        reviewedBy: moderator,
      });
      expect(store.users.get(userB)!.status).toBe('suspended');
      expect(authRepository.users.get(userB)!.status).toBe('suspended');
      for (const session of authRepository.sessions.values()) {
        if (session.userId === userB) {
          expect((session as { revoked?: boolean }).revoked).toBe(true);
        }
      }
      expect(publishSpy).toHaveBeenCalledWith({
        type: 'user.suspended',
        userId: userB,
      });
      publishSpy.mockRestore();

      expect(
        (suspended.body.history as Array<{ action: string }>).map(
          (h) => h.action,
        ),
      ).toContain('user_suspended');
      const event = store.events.find(
        (e) =>
          e.envelope.eventType === 'moderation.action_taken' &&
          e.envelope.payload.action === 'user_suspended',
      );
      expect(event).toMatchObject({
        topic: 'moderation.events',
        envelope: {
          payload: {
            reportId: report.id,
            action: 'user_suspended',
            targetType: 'user',
            targetId: userB,
            affectedUserId: userB,
          },
        },
      });

      // Suspended user's existing token no longer works on any endpoint.
      await http().get('/api/v1/reports').set(auth(userB)).expect(401);

      // Already suspended account cannot be suspended again.
      const second = await openReport(userC, 'post', postId, 'spam');
      const conflict = await http()
        .patch(`/api/v1/moderation/reports/${second.id}`)
        .set(auth(moderator))
        .send({ action: 'suspend_user' })
        .expect(409);
      expect(conflict.body.code).toBe('USER_NOT_ACTIVE');
    });

    it('suspends the content author for a content report', async () => {
      const report = await openReport(userA, 'post', postId, 'harassment');
      const response = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ action: 'suspend_user' })
        .expect(200);
      expect(store.users.get(userB)!.status).toBe('suspended');
      expect(response.body.history).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'user_suspended',
            targetType: 'user',
            targetId: userB,
          }),
        ]),
      );
      // Content is not removed by a suspend action.
      expect(store.content.get(`post:${postId}`)!.removed).toBe(false);
    });

    it('validates moderator transitions and missing reports', async () => {
      const missing = await http()
        .patch(`/api/v1/moderation/reports/${missingId}`)
        .set(auth(moderator))
        .send({ status: 'reviewing' })
        .expect(404);
      expect(missing.body.code).toBe('REPORT_NOT_FOUND');

      const report = await openReport();
      const same = await http()
        .patch(`/api/v1/moderation/reports/${report.id}`)
        .set(auth(moderator))
        .send({ status: 'open' })
        .expect(200);
      expect(same.body.status).toBe('open');
      expect(same.body.history).toEqual([]);
    });
  });
});
