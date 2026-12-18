import { randomUUID } from 'node:crypto';
import type { PageCursor } from '../../common/pagination';
import type { OutboxEnvelope } from '../../events/events.constants';
import type {
  CreateNotificationInput,
  DevicePushProvider,
  DeviceTokenRecord,
  NotificationRecord,
  OutboxEventRow,
} from '../notifications.types';

export interface FakeNotifyUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'active' | 'suspended' | 'deleted';
  locale: 'en' | 'am';
}

export interface FakeConversation {
  id: string;
  type: 'direct' | 'group';
  memberIds: string[];
}

export interface FakeOutboxRow {
  id: string;
  topic: string;
  event_key: string;
  envelope: OutboxEnvelope;
  created_at: string;
  published_at: string | null;
  attempts: number;
}

export class FakeNotificationStore {
  users = new Map<string, FakeNotifyUser>();
  blocks = new Set<string>();
  connections = new Set<string>();
  conversations = new Map<string, FakeConversation>();
  communityAdmins = new Map<string, string[]>();
  notifications = new Map<string, NotificationRecord>();
  devices = new Map<string, DeviceTokenRecord>();
  processed = new Set<string>();
  outbox = new Map<string, FakeOutboxRow>();
  private clock = Date.parse('2026-12-18T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  seedUser(
    user: Partial<FakeNotifyUser> & { id: string; username: string },
  ): FakeNotifyUser {
    const full: FakeNotifyUser = {
      id: user.id,
      username: user.username,
      displayName: user.displayName ?? user.username,
      avatarUrl: user.avatarUrl ?? null,
      status: user.status ?? 'active',
      locale: user.locale ?? 'en',
    };
    this.users.set(full.id, full);
    return full;
  }

  block(a: string, b: string): void {
    this.blocks.add(`${a}:${b}`);
  }

  connect(a: string, b: string): void {
    const [low, high] = a < b ? [a, b] : [b, a];
    this.connections.add(`${low}:${high}`);
  }

  seedConversation(input: {
    id?: string;
    type: 'direct' | 'group';
    memberIds: string[];
  }): FakeConversation {
    const record: FakeConversation = {
      id: input.id ?? randomUUID(),
      type: input.type,
      memberIds: [...input.memberIds],
    };
    this.conversations.set(record.id, record);
    return record;
  }

  seedCommunity(communityId: string, adminIds: string[]): void {
    this.communityAdmins.set(communityId, [...adminIds]);
  }

  seedOutbox(envelope: OutboxEnvelope, topic: string): FakeOutboxRow {
    const row: FakeOutboxRow = {
      id: envelope.eventId,
      topic,
      event_key: envelope.key,
      envelope,
      created_at: this.nextTime().toISOString(),
      published_at: null,
      attempts: 0,
    };
    this.outbox.set(row.id, row);
    return row;
  }
}

export class FakeNotificationsRepository {
  constructor(private readonly store: FakeNotificationStore) {}

  async claimEvent(
    _client: unknown,
    eventId: string,
    consumerGroup: string,
  ): Promise<boolean> {
    const key = `${eventId}:${consumerGroup}`;
    if (this.store.processed.has(key)) return false;
    this.store.processed.add(key);
    return true;
  }

  async findActiveUser(
    _client: unknown,
    userId: string,
  ): Promise<{ id: string; locale: 'en' | 'am' } | null> {
    const user = this.store.users.get(userId);
    if (!user || user.status !== 'active') return null;
    return { id: user.id, locale: user.locale };
  }

  async findActiveUserIds(
    _client: unknown,
    userIds: string[],
  ): Promise<string[]> {
    return userIds.filter(
      (id) => this.store.users.get(id)?.status === 'active',
    );
  }

  async isBlocked(_client: unknown, a: string, b: string): Promise<boolean> {
    return (
      this.store.blocks.has(`${a}:${b}`) || this.store.blocks.has(`${b}:${a}`)
    );
  }

  async filteredUserIds(
    _client: unknown,
    viewerId: string,
    candidateIds: string[],
  ): Promise<string[]> {
    return [...new Set(candidateIds)].filter(
      (id) =>
        id !== viewerId &&
        !this.store.blocks.has(`${viewerId}:${id}`) &&
        !this.store.blocks.has(`${id}:${viewerId}`),
    );
  }

  async findConnectionUserIds(
    _client: unknown,
    userId: string,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const pair of this.store.connections) {
      const [low, high] = pair.split(':');
      if (low === userId) ids.push(high);
      else if (high === userId) ids.push(low);
    }
    return ids.filter((id) => this.store.users.get(id)?.status === 'active');
  }

  async findConversationMembers(
    _client: unknown,
    conversationId: string,
  ): Promise<{ id: string; type: string; memberIds: string[] } | null> {
    const conversation = this.store.conversations.get(conversationId);
    if (!conversation) return null;
    return {
      id: conversation.id,
      type: conversation.type,
      memberIds: conversation.memberIds.filter(
        (id) => this.store.users.get(id)?.status === 'active',
      ),
    };
  }

  async findCommunityAdminIds(
    _client: unknown,
    communityId: string,
  ): Promise<string[]> {
    return (this.store.communityAdmins.get(communityId) ?? []).filter(
      (id) => this.store.users.get(id)?.status === 'active',
    );
  }

  async insertNotification(
    _client: unknown,
    input: CreateNotificationInput,
  ): Promise<NotificationRecord> {
    const record: NotificationRecord = {
      id: randomUUID(),
      user_id: input.userId,
      type: input.type,
      actor_id: input.actorId,
      entity_type: input.entityType,
      entity_id: input.entityId,
      payload: input.payload,
      title: input.title,
      body: input.body,
      read_at: null,
      push_sent_at: null,
      push_attempts: 0,
      push_last_error: null,
      created_at: this.store.nextTime(),
    };
    this.store.notifications.set(record.id, record);
    return { ...record };
  }

  async findNotificationById(
    _client: unknown,
    id: string,
  ): Promise<NotificationRecord | null> {
    const row = this.store.notifications.get(id);
    if (!row) return null;
    const actor = row.actor_id ? this.store.users.get(row.actor_id) : undefined;
    return {
      ...row,
      actor_username: actor?.username ?? null,
      actor_display_name: actor?.displayName ?? null,
      actor_avatar_url: actor?.avatarUrl ?? null,
    };
  }

  async listNotifications(
    _client: unknown,
    userId: string,
    limit: number,
    cursor: PageCursor | null,
  ): Promise<NotificationRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows = [...this.store.notifications.values()]
      .filter((row) => row.user_id === userId)
      .filter((row) => {
        if (!cursor || cursorTime === null) return true;
        const time = new Date(row.created_at).getTime();
        return time < cursorTime || (time === cursorTime && row.id < cursor.id);
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        if (diff !== 0) return diff;
        return a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1);
    const withActors: NotificationRecord[] = [];
    for (const row of rows) {
      const full = await this.findNotificationById(_client, row.id);
      if (full) withActors.push(full);
    }
    return withActors;
  }

  async countUnread(_client: unknown, userId: string): Promise<number> {
    return [...this.store.notifications.values()].filter(
      (row) => row.user_id === userId && row.read_at === null,
    ).length;
  }

  async markRead(
    _client: unknown,
    notificationId: string,
    userId: string,
  ): Promise<NotificationRecord | null> {
    const row = this.store.notifications.get(notificationId);
    if (!row || row.user_id !== userId) return null;
    if (row.read_at === null) {
      row.read_at = this.store.nextTime();
    }
    return this.findNotificationById(_client, notificationId);
  }

  async markAllRead(_client: unknown, userId: string): Promise<number> {
    let updated = 0;
    for (const row of this.store.notifications.values()) {
      if (row.user_id === userId && row.read_at === null) {
        row.read_at = this.store.nextTime();
        updated += 1;
      }
    }
    return updated;
  }

  async registerDevice(
    _client: unknown,
    userId: string,
    provider: DevicePushProvider,
    endpoint: string,
  ): Promise<DeviceTokenRecord> {
    for (const existing of this.store.devices.values()) {
      if (existing.endpoint === endpoint) {
        existing.user_id = userId;
        existing.provider = provider;
        existing.last_seen_at = this.store.nextTime();
        return { ...existing };
      }
    }
    const now = this.store.nextTime();
    const record: DeviceTokenRecord = {
      id: randomUUID(),
      user_id: userId,
      provider,
      endpoint,
      created_at: now,
      last_seen_at: now,
    };
    this.store.devices.set(record.id, record);
    return { ...record };
  }

  async deleteDevice(
    _client: unknown,
    userId: string,
    deviceId: string,
  ): Promise<boolean> {
    const device = this.store.devices.get(deviceId);
    if (!device || device.user_id !== userId) return false;
    this.store.devices.delete(deviceId);
    return true;
  }

  async listDevicesForUser(
    _client: unknown,
    userId: string,
  ): Promise<DeviceTokenRecord[]> {
    return [...this.store.devices.values()]
      .filter((device) => device.user_id === userId)
      .map((device) => ({ ...device }));
  }

  async removeDeviceEndpoint(
    _client: unknown,
    provider: DevicePushProvider,
    endpoint: string,
  ): Promise<void> {
    for (const device of this.store.devices.values()) {
      if (device.provider === provider && device.endpoint === endpoint) {
        this.store.devices.delete(device.id);
      }
    }
  }

  async listPendingPush(
    _client: unknown,
    maxAttempts: number,
    limit: number,
  ): Promise<NotificationRecord[]> {
    return (
      [...this.store.notifications.values()]
        .filter(
          (row) => row.push_sent_at === null && row.push_attempts < maxAttempts,
        )
        // The fake clock is fixed in 2026; keep a stable oldest-first order.
        .sort(
          (a, b) =>
            new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime() || a.id.localeCompare(b.id),
        )
        .slice(0, limit)
        .map((row) => ({ ...row }))
    );
  }

  async markPushSent(_client: unknown, notificationId: string): Promise<void> {
    const row = this.store.notifications.get(notificationId);
    if (row) {
      row.push_sent_at = this.store.nextTime();
      row.push_last_error = null;
    }
  }

  async markPushFailed(
    _client: unknown,
    notificationId: string,
    errorCode: string,
  ): Promise<void> {
    const row = this.store.notifications.get(notificationId);
    if (row) {
      row.push_attempts += 1;
      row.push_last_error = errorCode;
    }
  }

  async lockUnpublishedOutbox(
    _client: unknown,
    limit: number,
  ): Promise<OutboxEventRow[]> {
    return [...this.store.outbox.values()]
      .filter((row) => row.published_at === null)
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
          a.id.localeCompare(b.id),
      )
      .slice(0, limit)
      .map((row) => ({
        id: row.id,
        topic: row.topic,
        event_key: row.event_key,
        envelope: row.envelope,
        attempts: row.attempts,
      }));
  }

  async markOutboxPublished(_client: unknown, id: string): Promise<void> {
    const row = this.store.outbox.get(id);
    if (row) row.published_at = this.store.nextTime().toISOString();
  }

  async incrementOutboxAttempts(_client: unknown, id: string): Promise<void> {
    const row = this.store.outbox.get(id);
    if (row) row.attempts += 1;
  }
}

export class FakeNotificationDatabaseService {
  ping = jest.fn().mockResolvedValue(undefined);
  getPool: jest.Mock;

  constructor(private readonly store: FakeNotificationStore) {
    this.getPool = jest.fn().mockReturnValue(store);
  }

  async withTransaction<T>(work: (client: never) => Promise<T>): Promise<T> {
    return work(this.store as unknown as never);
  }
}
