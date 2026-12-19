import { randomUUID } from 'node:crypto';
import type {
  OutboxEnvelope,
  DomainEventType,
} from '../events/events.constants';
import { EVENT_TOPIC_BY_TYPE } from '../events/events.constants';
import { DatabaseService } from '../infra/database.service';
import type { KafkaService } from '../infra/kafka.service';
import { NotificationEventsService } from './notification-events.service';
import { NotificationsRepository } from './notifications.repository';
import type {
  DeviceTokenRecord,
  NotificationRecord,
} from './notifications.types';
import { OutboxPublisherService } from './outbox.publisher';
import { PushService } from './push/push.service';
import {
  PushTransportError,
  type PushMessage,
  type PushTransport,
} from './push/push.types';
import { RealtimeBus, type RealtimeBusEvent } from '../realtime/realtime.bus';
import {
  FakeNotificationDatabaseService,
  FakeNotificationsRepository,
  FakeNotificationStore,
} from './testing/notifications-fakes';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const userC = '33333333-3333-4333-8333-333333333333';
const userD = '44444444-4444-4444-8444-444444444444';

function seedUsers(store: FakeNotificationStore): void {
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
    locale: 'en',
  });
  store.seedUser({
    id: userC,
    username: 'selam_tadesse',
    displayName: 'Selam Tadesse',
  });
  store.seedUser({
    id: userD,
    username: 'hana_girma',
    displayName: 'Hana Girma',
  });
}

function envelope(
  eventType: DomainEventType,
  payload: Record<string, unknown>,
  key = randomUUID(),
): OutboxEnvelope {
  return {
    eventId: randomUUID(),
    eventType,
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    producer: 'lemon-exchange',
    key,
    payload,
  };
}

interface Services {
  store: FakeNotificationStore;
  repo: FakeNotificationsRepository;
  database: FakeNotificationDatabaseService;
  bus: RealtimeBus;
  busEvents: RealtimeBusEvent[];
  transport: jest.Mocked<PushTransport>;
  push: PushService;
  events: NotificationEventsService;
}

function makeServices(store?: FakeNotificationStore): Services {
  const created = store ?? new FakeNotificationStore();
  seedUsers(created);
  const repo = new FakeNotificationsRepository(created);
  const database = new FakeNotificationDatabaseService(created);
  const bus = new RealtimeBus();
  const busEvents: RealtimeBusEvent[] = [];
  bus.stream().subscribe((event) => busEvents.push(event));
  const transport: jest.Mocked<PushTransport> = {
    send: jest.fn().mockResolvedValue(undefined),
  };
  const push = new PushService(
    repo as unknown as NotificationsRepository,
    database as unknown as DatabaseService,
    transport,
  );
  const events = new NotificationEventsService(
    repo as unknown as NotificationsRepository,
    database as unknown as DatabaseService,
    bus,
    push,
  );
  return {
    store: created,
    repo,
    database,
    bus,
    busEvents,
    transport,
    push,
    events,
  };
}

function notificationsFor(
  store: FakeNotificationStore,
  userId: string,
): NotificationRecord[] {
  return [...store.notifications.values()].filter(
    (row) => row.user_id === userId,
  );
}

async function registerUnifiedDevice(
  repo: FakeNotificationsRepository,
  userId: string,
  endpoint = 'https://push.example.test/lemonlink/topic-1',
): Promise<DeviceTokenRecord> {
  return repo.registerDevice({}, userId, 'unifiedpush', endpoint);
}

describe('Notification event processing', () => {
  describe('Lemon Exchange and connections', () => {
    it('notifies only the intended recipient for each exchange state', async () => {
      const s = makeServices();
      const exchangeId = randomUUID();

      const requested = await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId,
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(requested.processed).toBe(true);
      expect(requested.notificationIds).toHaveLength(1);
      const incoming = notificationsFor(s.store, userB);
      expect(incoming).toHaveLength(1);
      expect(incoming[0]).toMatchObject({
        type: 'exchange_requested',
        actor_id: userA,
        entity_type: 'exchange',
        entity_id: exchangeId,
        payload: { exchangeId, senderId: userA, recipientId: userB },
      });
      expect(notificationsFor(s.store, userA)).toHaveLength(0);

      await s.events.processEnvelope(
        envelope('exchange.accepted', {
          exchangeId,
          senderId: userA,
          recipientId: userB,
          connectionId: randomUUID(),
        }),
      );
      expect(notificationsFor(s.store, userA)[0]).toMatchObject({
        type: 'exchange_accepted',
        actor_id: userB,
      });

      await s.events.processEnvelope(
        envelope('exchange.declined', {
          exchangeId,
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(
        notificationsFor(s.store, userA).some(
          (row) => row.type === 'exchange_declined',
        ),
      ).toBe(true);

      await s.events.processEnvelope(
        envelope('exchange.cancelled', {
          exchangeId,
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(
        notificationsFor(s.store, userB).some(
          (row) => row.type === 'exchange_cancelled',
        ),
      ).toBe(true);

      // connection.created is for cache invalidation, not a second notification.
      const beforeConnection = s.store.notifications.size;
      const connection = await s.events.processEnvelope(
        envelope('connection.created', {
          connectionId: randomUUID(),
          userLowId: userA,
          userHighId: userB,
          exchangeId,
        }),
      );
      expect(connection.processed).toBe(true);
      expect(connection.notificationIds).toHaveLength(0);
      expect(s.store.notifications.size).toBe(beforeConnection);
    });

    it('never notifies the actor about their own action', async () => {
      const s = makeServices();
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userA,
        }),
      );
      await s.events.processEnvelope(
        envelope('exchange.accepted', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userA,
        }),
      );
      expect(s.store.notifications.size).toBe(0);
    });

    it('skips blocked pairs in either direction and inactive users', async () => {
      const s = makeServices();
      s.store.block(userB, userA);
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(s.store.notifications.size).toBe(0);

      s.store.block(userA, userC);
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userC,
        }),
      );
      expect(s.store.notifications.size).toBe(0);

      s.store.users.get(userD)!.status = 'suspended';
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userD,
        }),
      );
      expect(s.store.notifications.size).toBe(0);
    });
  });

  describe('idempotency and in-app delivery', () => {
    it('creates one notification for duplicate Kafka delivery and emits once', async () => {
      const s = makeServices();
      await registerUnifiedDevice(s.repo, userB);
      const event = envelope('exchange.requested', {
        exchangeId: randomUUID(),
        senderId: userA,
        recipientId: userB,
      });

      const first = await s.events.processEnvelope(event);
      const replay = await s.events.processEnvelope({
        ...event,
        payload: { ...event.payload },
      });
      expect(first.notificationIds).toHaveLength(1);
      expect(replay).toMatchObject({
        processed: false,
        duplicate: true,
        notificationIds: [],
      });
      expect(s.store.notifications.size).toBe(1);
      expect(s.busEvents).toHaveLength(1);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    });

    it('emits notification:new payload to the recipient room key', async () => {
      const s = makeServices();
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(s.busEvents).toHaveLength(1);
      const event = s.busEvents[0];
      expect(event.type).toBe('notification.new');
      if (event.type === 'notification.new') {
        expect(event.userId).toBe(userB);
        expect(event.notification).toMatchObject({
          type: 'exchange_requested',
          readAt: null,
        });
        expect(event.notification.actor).toMatchObject({
          id: userA,
          username: 'mekdes_alemu',
          displayName: 'Mekdes Alemu',
        });
      }
    });

    it('uses the recipient locale for stored push copy', async () => {
      const s = makeServices();
      s.store.users.get(userB)!.locale = 'am';
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(row.title).toContain('ሎሚ');
      expect(row.body).toContain('ሎሚ');
    });

    it('ignores malformed envelopes without creating rows', async () => {
      const s = makeServices();
      const result = await s.events.processEnvelope({
        eventId: '',
        eventType: 'exchange.requested',
      } as OutboxEnvelope);
      expect(result.processed).toBe(false);
      expect(s.store.notifications.size).toBe(0);
    });
  });

  describe('private and group messages', () => {
    it('notifies the direct recipient with ids only and checks membership', async () => {
      const s = makeServices();
      const conversation = s.store.seedConversation({
        type: 'direct',
        memberIds: [userA, userB],
      });
      const messageId = randomUUID();
      const event = envelope('message.created', {
        messageId,
        conversationId: conversation.id,
        senderId: userA,
        recipientId: userB,
      });

      await s.events.processEnvelope(event);
      const rows = notificationsFor(s.store, userB);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'message_received',
        actor_id: userA,
        entity_type: 'conversation',
        entity_id: conversation.id,
        payload: {
          conversationId: conversation.id,
          messageId,
          senderId: userA,
        },
      });
      expect(JSON.stringify(rows[0].payload)).not.toContain('body');
      expect(notificationsFor(s.store, userA)).toHaveLength(0);

      // A non-member recipient is never notified.
      const outside = s.store.seedConversation({
        type: 'direct',
        memberIds: [userA, userB],
      });
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: outside.id,
          senderId: userA,
          recipientId: userC,
        }),
      );
      expect(notificationsFor(s.store, userC)).toHaveLength(0);

      // A missing conversation is skipped.
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(notificationsFor(s.store, userB)).toHaveLength(1);
    });

    it('does not expose message text even if an event payload has extra fields', async () => {
      const s = makeServices();
      const conversation = s.store.seedConversation({
        type: 'direct',
        memberIds: [userA, userB],
      });
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: conversation.id,
          senderId: userA,
          recipientId: userB,
          body: 'secret message text',
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(JSON.stringify(row.payload)).not.toContain('secret message text');
      expect(Object.keys(row.payload).sort()).toEqual([
        'conversationId',
        'messageId',
        'senderId',
      ]);
    });

    it('skips a blocked direct message notification', async () => {
      const s = makeServices();
      const conversation = s.store.seedConversation({
        type: 'direct',
        memberIds: [userA, userB],
      });
      s.store.block(userB, userA);
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: conversation.id,
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(s.store.notifications.size).toBe(0);
    });

    it('notifies active group members except sender and blocked members', async () => {
      const s = makeServices();
      const group = s.store.seedConversation({
        type: 'group',
        memberIds: [userA, userB, userC],
      });
      s.store.block(userC, userA);
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: group.id,
          senderId: userA,
          recipientId: null,
          conversationType: 'group',
        }),
      );
      const recipients = [...s.store.notifications.values()].map(
        (row) => row.user_id,
      );
      expect(recipients).toEqual([userB]);
      expect(notificationsFor(s.store, userB)[0]).toMatchObject({
        type: 'message_received',
        payload: {
          conversationId: group.id,
          senderId: userA,
          conversationType: 'group',
        },
      });

      // A user outside the group is not notified.
      await s.events.processEnvelope(
        envelope('message.created', {
          messageId: randomUUID(),
          conversationId: group.id,
          senderId: userA,
          recipientId: userD,
          conversationType: 'group',
        }),
      );
      expect(notificationsFor(s.store, userD)).toHaveLength(0);
    });
  });

  describe('groups, calls, posts, stories, and communities', () => {
    it('notifies added members and removed members, but not someone who left', async () => {
      const s = makeServices();
      const group = s.store.seedConversation({
        type: 'group',
        memberIds: [userA, userB, userC],
      });

      await s.events.processEnvelope(
        envelope('group.created', {
          groupId: group.id,
          conversationId: group.id,
          creatorId: userA,
          memberIds: [userA, userB, userC],
        }),
      );
      expect(notificationsFor(s.store, userA)).toHaveLength(0);
      expect(notificationsFor(s.store, userB)[0]).toMatchObject({
        type: 'group_added',
        actor_id: userA,
        entity_type: 'group',
        entity_id: group.id,
      });
      expect(notificationsFor(s.store, userC)).toHaveLength(1);

      const evicted = s.store.seedConversation({
        type: 'group',
        memberIds: [userA, userB],
      });
      await s.events.processEnvelope(
        envelope('group.member_added', {
          groupId: evicted.id,
          conversationId: evicted.id,
          actorId: userA,
          memberIds: [userB],
        }),
      );
      expect(notificationsFor(s.store, userB)).toHaveLength(2);

      await s.events.processEnvelope(
        envelope('group.member_removed', {
          groupId: evicted.id,
          conversationId: evicted.id,
          actorId: userA,
          userId: userB,
          reason: 'removed',
        }),
      );
      expect(
        notificationsFor(s.store, userB).some(
          (row) => row.type === 'group_removed',
        ),
      ).toBe(true);

      const before = s.store.notifications.size;
      await s.events.processEnvelope(
        envelope('group.member_removed', {
          groupId: evicted.id,
          conversationId: evicted.id,
          actorId: userB,
          userId: userB,
          reason: 'left',
        }),
      );
      expect(s.store.notifications.size).toBe(before);
    });

    it('notifies the callee for a missed call only', async () => {
      const s = makeServices();
      const callId = randomUUID();
      await s.events.processEnvelope(
        envelope('call.missed', { callId, callerId: userA, calleeId: userB }),
      );
      expect(notificationsFor(s.store, userB)[0]).toMatchObject({
        type: 'missed_call',
        actor_id: userA,
        entity_type: 'call',
        entity_id: callId,
        payload: { callId, callerId: userA, calleeId: userB },
      });
      expect(notificationsFor(s.store, userA)).toHaveLength(0);

      const before = s.store.notifications.size;
      await s.events.processEnvelope(
        envelope('call.initiated', {
          callId: randomUUID(),
          callerId: userA,
          calleeId: userB,
          type: 'audio',
        }),
      );
      expect(s.store.notifications.size).toBe(before);

      s.store.block(userA, userC);
      await s.events.processEnvelope(
        envelope('call.missed', {
          callId: randomUUID(),
          callerId: userA,
          calleeId: userC,
        }),
      );
      expect(notificationsFor(s.store, userC)).toHaveLength(0);
    });

    it('notifies connections for new posts and stories, not updates or deletes', async () => {
      const s = makeServices();
      s.store.connect(userA, userB);
      s.store.connect(userA, userC);
      s.store.block(userA, userC);

      const postId = randomUUID();
      await s.events.processEnvelope(
        envelope('post.created', {
          postId,
          authorId: userA,
          visibility: 'connections',
        }),
      );
      expect(notificationsFor(s.store, userB)[0]).toMatchObject({
        type: 'post_created',
        actor_id: userA,
        entity_type: 'post',
        entity_id: postId,
        payload: { postId, authorId: userA, visibility: 'connections' },
      });
      expect(notificationsFor(s.store, userC)).toHaveLength(0);
      expect(notificationsFor(s.store, userD)).toHaveLength(0);

      const storyId = randomUUID();
      await s.events.processEnvelope(
        envelope('story.created', {
          storyId,
          authorId: userA,
          visibility: 'public',
        }),
      );
      expect(
        notificationsFor(s.store, userB).some(
          (row) => row.type === 'story_created' && row.entity_id === storyId,
        ),
      ).toBe(true);
      expect(
        notificationsFor(s.store, userA).some(
          (row) => row.type === 'story_created',
        ),
      ).toBe(false);

      const before = s.store.notifications.size;
      for (const eventType of [
        'post.updated',
        'post.deleted',
        'story.deleted',
        'story.expired',
      ] as const) {
        await s.events.processEnvelope(
          envelope(eventType, {
            postId,
            storyId,
            authorId: userA,
            visibility: 'public',
          }),
        );
      }
      expect(s.store.notifications.size).toBe(before);
    });

    it('notifies community admins of join requests and requester of decisions', async () => {
      const s = makeServices();
      const communityId = randomUUID();
      const requestId = randomUUID();
      s.store.seedCommunity(communityId, [userA, userC]);
      s.store.block(userC, userB);

      await s.events.processEnvelope(
        envelope('community.membership_requested', {
          communityId,
          requestId,
          userId: userB,
          ownerId: userA,
        }),
      );
      expect(notificationsFor(s.store, userA)[0]).toMatchObject({
        type: 'community_requested',
        actor_id: userB,
        entity_type: 'community',
        entity_id: communityId,
        payload: { communityId, requestId, userId: userB },
      });
      expect(notificationsFor(s.store, userC)).toHaveLength(0);
      expect(notificationsFor(s.store, userB)).toHaveLength(0);

      await s.events.processEnvelope(
        envelope('community.membership_approved', {
          communityId,
          requestId,
          userId: userB,
          reviewedBy: userA,
        }),
      );
      expect(notificationsFor(s.store, userB)[0]).toMatchObject({
        type: 'community_approved',
        actor_id: userA,
        entity_type: 'community',
        entity_id: communityId,
        payload: { communityId, requestId, reviewedBy: userA },
      });

      await s.events.processEnvelope(
        envelope('community.membership_rejected', {
          communityId,
          requestId: randomUUID(),
          userId: userD,
          reviewedBy: userA,
        }),
      );
      expect(
        notificationsFor(s.store, userD).some(
          (row) => row.type === 'community_rejected',
        ),
      ).toBe(true);

      // No admin row: fall back to the owner id in the event.
      const otherCommunity = randomUUID();
      await s.events.processEnvelope(
        envelope('community.membership_requested', {
          communityId: otherCommunity,
          requestId: randomUUID(),
          userId: userC,
          ownerId: userD,
        }),
      );
      expect(
        notificationsFor(s.store, userD).some(
          (row) =>
            row.type === 'community_requested' &&
            row.entity_id === otherCommunity,
        ),
      ).toBe(true);
    });

    it('notifies the affected user for a moderation action with ids only', async () => {
      const s = makeServices();
      const reportId = randomUUID();
      const targetId = randomUUID();
      await s.events.processEnvelope(
        envelope('moderation.action_taken', {
          reportId,
          moderatorId: userA,
          action: 'user_suspended',
          targetType: 'user',
          targetId,
          affectedUserId: userB,
        }),
      );
      const rows = notificationsFor(s.store, userB);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'moderation_action',
        actor_id: null,
        entity_type: 'report',
        entity_id: reportId,
        payload: {
          reportId,
          action: 'user_suspended',
          targetType: 'user',
          targetId,
        },
      });
      // The moderator is not notified for their own action.
      expect(notificationsFor(s.store, userA)).toHaveLength(0);
    });
  });

  describe('push delivery and retries', () => {
    it('sends push to registered devices and marks the notification sent', async () => {
      const s = makeServices();
      const device = await registerUnifiedDevice(s.repo, userB);
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(row.push_sent_at).not.toBeNull();
      expect(row.push_attempts).toBe(0);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      const [sentDevice, message] = s.transport.send.mock.calls[0] as [
        DeviceTokenRecord,
        PushMessage,
      ];
      expect(sentDevice.id).toBe(device.id);
      expect(message).toMatchObject({
        notificationId: row.id,
        type: 'exchange_requested',
        entityType: 'exchange',
        title: 'New Lemon Exchange',
      });
      expect(message.data.notificationId).toBe(row.id);
      expect(JSON.stringify(message)).not.toContain('secret');
    });

    it('marks push sent without calling transport when no device exists', async () => {
      const s = makeServices();
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(row.push_sent_at).not.toBeNull();
      expect(s.transport.send).not.toHaveBeenCalled();
    });

    it('keeps the notification row when push fails, records the failure, and retries', async () => {
      const s = makeServices();
      await registerUnifiedDevice(s.repo, userB);
      s.transport.send.mockRejectedValueOnce(
        new PushTransportError('PUSH_NETWORK_ERROR', 'network down'),
      );

      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(row).toBeDefined();
      expect(row.push_sent_at).toBeNull();
      expect(row.push_attempts).toBe(1);
      expect(row.push_last_error).toBe('PUSH_NETWORK_ERROR');
      expect(s.busEvents).toHaveLength(1);
      expect(s.store.devices.size).toBe(1);

      s.transport.send.mockResolvedValueOnce(undefined);
      const retried = await s.push.retryPending();
      expect(retried).toBe(1);
      const updated = s.store.notifications.get(row.id)!;
      expect(updated.push_sent_at).not.toBeNull();
      expect(updated.push_last_error).toBeNull();
      expect(updated.push_attempts).toBe(1);
      expect(s.transport.send).toHaveBeenCalledTimes(2);
    });

    it('stops retrying after the maximum attempts', async () => {
      const s = makeServices();
      await registerUnifiedDevice(s.repo, userB);
      s.transport.send.mockRejectedValue(
        new PushTransportError('PUSH_NETWORK_ERROR', 'network down'),
      );
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      const row = notificationsFor(s.store, userB)[0];
      expect(row.push_attempts).toBe(1);
      for (let i = 0; i < 10; i += 1) {
        await s.push.retryPending();
      }
      expect(s.store.notifications.get(row.id)?.push_attempts).toBe(5);
      const callsBefore = s.transport.send.mock.calls.length;
      await s.push.retryPending();
      expect(s.transport.send.mock.calls.length).toBe(callsBefore);
    });

    it('removes permanently invalid device endpoints', async () => {
      const s = makeServices();
      await registerUnifiedDevice(s.repo, userB);
      s.transport.send.mockRejectedValue(
        new PushTransportError('PUSH_ENDPOINT_GONE', 'gone', true),
      );
      await s.events.processEnvelope(
        envelope('exchange.requested', {
          exchangeId: randomUUID(),
          senderId: userA,
          recipientId: userB,
        }),
      );
      expect(s.store.devices.size).toBe(0);
      expect(notificationsFor(s.store, userB)[0].push_attempts).toBe(1);
    });
  });
});

describe('Outbox publisher', () => {
  it('publishes rows, marks them, and retries failed rows on the next poll', async () => {
    const store = new FakeNotificationStore();
    seedUsers(store);
    const repo = new FakeNotificationsRepository(store);
    const database = new FakeNotificationDatabaseService(store);
    const events = [
      envelope('exchange.requested', {
        exchangeId: randomUUID(),
        senderId: userA,
        recipientId: userB,
      }),
      envelope('message.created', {
        messageId: randomUUID(),
        conversationId: randomUUID(),
        senderId: userA,
        recipientId: userB,
      }),
    ];
    const [first, second] = events.map((event) =>
      store.seedOutbox(event, EVENT_TOPIC_BY_TYPE[event.eventType]),
    );

    const send = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Kafka down'))
      .mockResolvedValue(undefined);
    const connect = jest.fn().mockResolvedValue(undefined);
    const producer = {
      connect,
      send,
      disconnect: jest.fn().mockResolvedValue(undefined),
    };
    const fakeKafka = {
      kafkaClient: () => ({ producer: () => producer }),
    } as unknown as KafkaService;
    const publisher = new OutboxPublisherService(
      repo as unknown as NotificationsRepository,
      database as unknown as DatabaseService,
      fakeKafka,
    );

    // First publish succeeds, second fails.
    expect(await publisher.processPending()).toBe(1);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(store.outbox.get(first.id)?.published_at).not.toBeNull();
    expect(store.outbox.get(first.id)?.attempts).toBe(0);
    expect(store.outbox.get(second.id)?.published_at).toBeNull();
    expect(store.outbox.get(second.id)?.attempts).toBe(1);

    const message = send.mock.calls[0][0] as {
      topic: string;
      messages: Array<{ key: string; value: string }>;
    };
    expect(message.topic).toBe('connection.events');
    expect(message.messages[0].key).toBe(first.event_key);
    expect(JSON.parse(message.messages[0].value)).toEqual(first.envelope);

    // Next poll reconnects the producer and retries only the unpublished row.
    expect(await publisher.processPending()).toBe(1);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(store.outbox.get(second.id)?.published_at).not.toBeNull();
    expect(store.outbox.get(second.id)?.attempts).toBe(1);
    await publisher.onModuleDestroy();
  });
});
