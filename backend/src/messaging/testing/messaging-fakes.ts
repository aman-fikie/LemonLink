import { randomUUID } from 'node:crypto';
import { EMPTY, Observable } from 'rxjs';
import type { UserRecord } from '../../auth/auth.types';
import type { ConnectionRecord } from '../../connections/connections.types';
import {
  EVENT_TOPIC_BY_TYPE,
  type OutboxEnvelope,
} from '../../events/events.constants';
import { DuplicateClientEventError } from '../messaging.repository';
import type {
  ActiveUserRecord,
  ConversationListRecord,
  ConversationMemberRecord,
  ConversationRecord,
  MessageRecord,
  MessageWithSenderRecord,
} from '../messaging.types';
import type { RealtimeBusEvent } from '../../realtime/realtime.bus';

export interface FakeSession {
  id: string;
  userId: string;
  revoked?: boolean;
}

export interface FakeUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: string;
}

export interface FakeOutboxEvent {
  topic: string;
  eventKey: string;
  envelope: OutboxEnvelope;
}

export function sortPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export class FakeMessagingStore {
  users = new Map<string, FakeUser>();
  blocks = new Set<string>();
  connections = new Map<string, ConnectionRecord>();
  conversations = new Map<string, ConversationRecord>();
  members = new Map<string, ConversationMemberRecord>();
  messages = new Map<string, MessageRecord>();
  events: FakeOutboxEvent[] = [];
  private clock = Date.parse('2026-12-17T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  seedUser(user: FakeUser): void {
    this.users.set(user.id, user);
  }

  block(blockerId: string, blockedId: string): void {
    this.blocks.add(`${blockerId}:${blockedId}`);
  }

  connect(a: string, b: string): void {
    const [low, high] = sortPair(a, b);
    const record: ConnectionRecord = {
      id: randomUUID(),
      user_low_id: low,
      user_high_id: high,
      created_at: this.nextTime(),
    };
    this.connections.set(record.id, record);
  }

  disconnect(a: string, b: string): void {
    const [low, high] = sortPair(a, b);
    for (const [id, row] of this.connections.entries()) {
      if (row.user_low_id === low && row.user_high_id === high) {
        this.connections.delete(id);
      }
    }
  }

  reset(): void {
    this.users.clear();
    this.blocks.clear();
    this.connections.clear();
    this.conversations.clear();
    this.members.clear();
    this.messages.clear();
    this.events = [];
  }

  snapshot() {
    const clone = <T extends object>(map: Map<string, T>) =>
      new Map([...map.entries()].map(([key, value]) => [key, { ...value }]));
    return {
      conversations: clone(this.conversations),
      members: clone(this.members),
      messages: clone(this.messages),
      events: [...this.events],
    };
  }

  restore(snapshot: ReturnType<FakeMessagingStore['snapshot']>): void {
    this.conversations = snapshot.conversations;
    this.members = snapshot.members;
    this.messages = snapshot.messages;
    this.events = snapshot.events;
  }
}

export class FakeAuthRepository {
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

/**
 * In-memory MessagingRepository with the same rules as the SQL repository:
 * unique direct_key, unique clientEventId per sender and conversation, tombstones,
 * cursor ordering (newest first), and approximate transaction rollback.
 */
export class FakeMessagingRepository {
  constructor(private readonly store: FakeMessagingStore) {}

  private memberKey(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  private activeMembers(conversationId: string): ConversationMemberRecord[] {
    return [...this.store.members.values()].filter(
      (member) =>
        member.conversation_id === conversationId && member.left_at === null,
    );
  }

  private toSender(row: MessageRecord): MessageWithSenderRecord {
    const sender = this.store.users.get(row.sender_id);
    if (!sender) {
      throw new Error('Missing sender for message');
    }
    return {
      ...row,
      sender_username: sender.username,
      sender_display_name: sender.displayName,
      sender_avatar_url: sender.avatarUrl,
    };
  }

  private summary(
    conversation: ConversationRecord,
    viewerId: string,
  ): ConversationListRecord | null {
    const members = this.activeMembers(conversation.id);
    const viewerMember = members.find((m) => m.user_id === viewerId);
    const otherMember = members.find((m) => m.user_id !== viewerId);
    if (!viewerMember || !otherMember) {
      return null;
    }
    const other = this.store.users.get(otherMember.user_id);
    if (!other || other.status !== 'active') {
      return null;
    }
    if (
      this.store.blocks.has(`${viewerId}:${other.id}`) ||
      this.store.blocks.has(`${other.id}:${viewerId}`)
    ) {
      return null;
    }
    const messages = [...this.store.messages.values()]
      .filter((m) => m.conversation_id === conversation.id)
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      });
    const last = messages[0] ?? null;
    const unread = messages.filter(
      (m) =>
        m.sender_id !== viewerId && m.read_at === null && m.deleted_at === null,
    ).length;
    return {
      ...conversation,
      other_user_id: other.id,
      other_username: other.username,
      other_display_name: other.displayName,
      other_avatar_url: other.avatarUrl,
      last_message_id: last ? last.id : null,
      last_message_body: last ? last.body : null,
      last_message_sender_id: last ? last.sender_id : null,
      last_message_created_at: last ? last.created_at : null,
      last_message_deleted_at: last ? last.deleted_at : null,
      unread_count: unread,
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

  async findDirectByKey(
    _client: unknown,
    directKey: string,
  ): Promise<ConversationRecord | null> {
    for (const conversation of this.store.conversations.values()) {
      if (conversation.direct_key === directKey) {
        return { ...conversation };
      }
    }
    return null;
  }

  async insertDirectConversation(
    _client: unknown,
    input: { createdBy: string; directKey: string },
  ): Promise<ConversationRecord | null> {
    const existing = await this.findDirectByKey(null, input.directKey);
    if (existing) {
      return null;
    }
    const now = this.store.nextTime();
    const record: ConversationRecord = {
      id: randomUUID(),
      type: 'direct',
      title: null,
      avatar_url: null,
      created_by: input.createdBy,
      direct_key: input.directKey,
      created_at: now,
      updated_at: now,
    };
    this.store.conversations.set(record.id, record);
    return { ...record };
  }

  async insertMember(
    _client: unknown,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const key = this.memberKey(conversationId, userId);
    if (this.store.members.has(key)) {
      return;
    }
    this.store.members.set(key, {
      conversation_id: conversationId,
      user_id: userId,
      role: 'member',
      joined_at: this.store.nextTime(),
      left_at: null,
      last_read_at: null,
    });
  }

  async findActiveMember(
    _client: unknown,
    conversationId: string,
    userId: string,
  ): Promise<ConversationMemberRecord | null> {
    const member = this.store.members.get(
      this.memberKey(conversationId, userId),
    );
    if (!member || member.left_at !== null) {
      return null;
    }
    return { ...member };
  }

  async findOtherActiveMember(
    _client: unknown,
    conversationId: string,
    userId: string,
  ): Promise<{ user_id: string } | null> {
    const other = this.activeMembers(conversationId).find(
      (member) => member.user_id !== userId,
    );
    return other ? { user_id: other.user_id } : null;
  }

  async findConversationById(
    _client: unknown,
    conversationId: string,
  ): Promise<ConversationRecord | null> {
    const record = this.store.conversations.get(conversationId);
    return record ? { ...record } : null;
  }

  async lockConversation(
    client: unknown,
    conversationId: string,
  ): Promise<ConversationRecord | null> {
    return this.findConversationById(client, conversationId);
  }

  async touchConversation(
    _client: unknown,
    conversationId: string,
  ): Promise<void> {
    const record = this.store.conversations.get(conversationId);
    if (record) {
      record.updated_at = this.store.nextTime();
    }
  }

  async markMemberReadAt(
    _client: unknown,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const member = this.store.members.get(
      this.memberKey(conversationId, userId),
    );
    if (member) {
      member.last_read_at = this.store.nextTime();
    }
  }

  async listConversations(
    userId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<ConversationListRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows: ConversationListRecord[] = [];
    for (const conversation of this.store.conversations.values()) {
      if (conversation.type !== 'direct') {
        continue;
      }
      if (cursor && cursorTime !== null) {
        const time = new Date(conversation.updated_at).getTime();
        if (!(
          time < cursorTime ||
          (time === cursorTime && conversation.id < cursor.id)
        )) {
          continue;
        }
      }
      const summary = this.summary(conversation, userId);
      if (summary) {
        rows.push(summary);
      }
    }
    return rows
      .sort((a, b) => {
        const diff =
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1);
  }

  async findConversationDetail(
    _client: unknown,
    viewerId: string,
    conversationId: string,
  ): Promise<ConversationListRecord | null> {
    const conversation = this.store.conversations.get(conversationId);
    if (!conversation) {
      return null;
    }
    return this.summary(conversation, viewerId);
  }

  async insertMessage(
    _client: unknown,
    input: {
      conversationId: string;
      senderId: string;
      body: string;
      clientEventId: string | null;
      deliveredAt: Date | null;
    },
  ): Promise<MessageRecord> {
    if (input.clientEventId) {
      for (const message of this.store.messages.values()) {
        if (
          message.conversation_id === input.conversationId &&
          message.sender_id === input.senderId &&
          message.client_event_id === input.clientEventId
        ) {
          throw new DuplicateClientEventError();
        }
      }
    }
    const record: MessageRecord = {
      id: randomUUID(),
      conversation_id: input.conversationId,
      sender_id: input.senderId,
      type: 'text',
      body: input.body,
      media_url: null,
      reply_to_id: null,
      client_event_id: input.clientEventId,
      created_at: this.store.nextTime(),
      edited_at: null,
      deleted_at: null,
      delivered_at: input.deliveredAt,
      read_at: null,
      metadata: null,
    };
    this.store.messages.set(record.id, record);
    return { ...record };
  }

  async insertSystemMessage(
    _client: unknown,
    input: {
      conversationId: string;
      senderId: string;
      body: string | null;
      metadata: Record<string, unknown> | null;
      clientEventId: string | null;
      deliveredAt: Date | null;
    },
  ): Promise<MessageRecord> {
    if (input.clientEventId) {
      for (const message of this.store.messages.values()) {
        if (
          message.conversation_id === input.conversationId &&
          message.sender_id === input.senderId &&
          message.client_event_id === input.clientEventId
        ) {
          throw new DuplicateClientEventError();
        }
      }
    }
    const record: MessageRecord = {
      id: randomUUID(),
      conversation_id: input.conversationId,
      sender_id: input.senderId,
      type: 'system',
      body: input.body,
      media_url: null,
      reply_to_id: null,
      client_event_id: input.clientEventId,
      created_at: this.store.nextTime(),
      edited_at: null,
      deleted_at: null,
      delivered_at: input.deliveredAt,
      read_at: null,
      metadata: input.metadata ?? null,
    };
    this.store.messages.set(record.id, record);
    return { ...record };
  }

  async findMessageByClientEvent(
    _client: unknown,
    conversationId: string,
    senderId: string,
    clientEventId: string,
  ): Promise<MessageRecord | null> {
    for (const message of this.store.messages.values()) {
      if (
        message.conversation_id === conversationId &&
        message.sender_id === senderId &&
        message.client_event_id === clientEventId
      ) {
        return { ...message };
      }
    }
    return null;
  }

  async findMessageById(
    _client: unknown,
    messageId: string,
  ): Promise<MessageRecord | null> {
    const record = this.store.messages.get(messageId);
    return record ? { ...record } : null;
  }

  async lockMessage(
    client: unknown,
    messageId: string,
  ): Promise<MessageRecord | null> {
    return this.findMessageById(client, messageId);
  }

  async findMessageWithSender(
    _client: unknown,
    messageId: string,
  ): Promise<MessageWithSenderRecord | null> {
    const record = this.store.messages.get(messageId);
    return record ? this.toSender(record) : null;
  }

  async markMessageDeleted(
    _client: unknown,
    messageId: string,
  ): Promise<MessageRecord | null> {
    const record = this.store.messages.get(messageId);
    if (!record || record.deleted_at !== null) {
      return null;
    }
    record.deleted_at = this.store.nextTime();
    record.body = null;
    record.media_url = null;
    return { ...record };
  }

  async markIncomingDelivered(
    _client: unknown,
    conversationId: string,
    recipientId: string,
  ): Promise<string[]> {
    const changed: string[] = [];
    for (const message of this.store.messages.values()) {
      if (
        message.conversation_id === conversationId &&
        message.sender_id !== recipientId &&
        message.delivered_at === null &&
        message.deleted_at === null
      ) {
        message.delivered_at = this.store.nextTime();
        changed.push(message.id);
      }
    }
    return changed;
  }

  async markIncomingDeliveredForUser(
    _client: unknown,
    recipientId: string,
  ): Promise<
    Array<{ id: string; conversation_id: string; sender_id: string }>
  > {
    const changed: Array<{
      id: string;
      conversation_id: string;
      sender_id: string;
    }> = [];
    for (const message of this.store.messages.values()) {
      if (
        message.sender_id === recipientId ||
        message.delivered_at !== null ||
        message.deleted_at !== null
      ) {
        continue;
      }
      const conversation = this.store.conversations.get(
        message.conversation_id,
      );
      if (conversation?.type !== 'direct') {
        continue;
      }
      const isMember = [...this.store.members.values()].some(
        (member) =>
          member.conversation_id === message.conversation_id &&
          member.user_id === recipientId &&
          member.left_at === null,
      );
      if (!isMember) {
        continue;
      }
      message.delivered_at = this.store.nextTime();
      changed.push({
        id: message.id,
        conversation_id: message.conversation_id,
        sender_id: message.sender_id,
      });
    }
    return changed;
  }

  async markIncomingRead(
    _client: unknown,
    conversationId: string,
    readerId: string,
    cutoffMessageId: string | null,
  ): Promise<{ ids: string[]; readAt: Date }> {
    const cutoff = cutoffMessageId
      ? this.store.messages.get(cutoffMessageId)
      : null;
    const cutoffTime = cutoff ? new Date(cutoff.created_at).getTime() : null;
    const readAt = this.store.nextTime();
    const changed: string[] = [];
    for (const message of this.store.messages.values()) {
      if (
        message.conversation_id !== conversationId ||
        message.sender_id === readerId ||
        message.read_at !== null ||
        message.deleted_at !== null
      ) {
        continue;
      }
      if (cutoff && cutoffTime !== null) {
        const time = new Date(message.created_at).getTime();
        const within =
          time < cutoffTime || (time === cutoffTime && message.id <= cutoff.id);
        if (!within) {
          continue;
        }
      }
      message.read_at = readAt;
      if (message.delivered_at === null) {
        message.delivered_at = readAt;
      }
      changed.push(message.id);
    }
    return { ids: changed, readAt };
  }

  async listMessages(
    _client: unknown,
    conversationId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<MessageWithSenderRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    return [...this.store.messages.values()]
      .filter((message) => message.conversation_id === conversationId)
      .filter((message) => {
        if (!cursor || cursorTime === null) {
          return true;
        }
        const time = new Date(message.created_at).getTime();
        return (
          time < cursorTime || (time === cursorTime && message.id < cursor.id)
        );
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1)
      .map((message) => this.toSender(message));
  }

  async findActiveMemberIds(
    _client: unknown,
    conversationId: string,
  ): Promise<string[]> {
    return this.activeMembers(conversationId).map((member) => member.user_id);
  }

  async findBlockedUserIds(
    _client: unknown,
    userId: string,
    candidateIds: string[],
  ): Promise<string[]> {
    return candidateIds.filter(
      (candidateId) =>
        candidateId !== userId &&
        (this.store.blocks.has(`${userId}:${candidateId}`) ||
          this.store.blocks.has(`${candidateId}:${userId}`)),
    );
  }

  async listGroupMessages(
    _client: unknown,
    conversationId: string,
    viewerId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<MessageWithSenderRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    return [...this.store.messages.values()]
      .filter((message) => message.conversation_id === conversationId)
      .filter(
        (message) =>
          message.sender_id === viewerId ||
          !(
            this.store.blocks.has(`${viewerId}:${message.sender_id}`) ||
            this.store.blocks.has(`${message.sender_id}:${viewerId}`)
          ),
      )
      .filter((message) => {
        if (!cursor || cursorTime === null) {
          return true;
        }
        const time = new Date(message.created_at).getTime();
        return (
          time < cursorTime || (time === cursorTime && message.id < cursor.id)
        );
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1)
      .map((message) => this.toSender(message));
  }

  async findActiveConversationIds(userId: string): Promise<string[]> {
    const ids = new Set<string>();
    for (const member of this.store.members.values()) {
      if (member.user_id !== userId || member.left_at !== null) {
        continue;
      }
      const conversation = this.store.conversations.get(member.conversation_id);
      if (!conversation) {
        continue;
      }
      if (conversation.type === 'group') {
        ids.add(conversation.id);
        continue;
      }
      if (this.summary(conversation, userId)) {
        ids.add(conversation.id);
      }
    }
    return [...ids];
  }
}

export class FakeConnectionsRepository {
  constructor(private readonly store: FakeMessagingStore) {}

  async areConnected(a: string, b: string): Promise<boolean> {
    const [low, high] = sortPair(a, b);
    return [...this.store.connections.values()].some(
      (row) => row.user_low_id === low && row.user_high_id === high,
    );
  }

  async findConnection(
    _client: unknown,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    const [low, high] = sortPair(a, b);
    for (const row of this.store.connections.values()) {
      if (row.user_low_id === low && row.user_high_id === high) {
        return { ...row };
      }
    }
    return null;
  }

  async listConnectedUserIds(userId: string): Promise<string[]> {
    return [...this.store.connections.values()]
      .filter(
        (row) => row.user_low_id === userId || row.user_high_id === userId,
      )
      .map((row) =>
        row.user_low_id === userId ? row.user_high_id : row.user_low_id,
      );
  }
}

export class FakeOutboxService {
  constructor(private readonly store: FakeMessagingStore) {}

  async record(
    _client: unknown,
    input: {
      eventType: OutboxEnvelope['eventType'];
      key: string;
      producer: OutboxEnvelope['producer'];
      payload: Record<string, unknown>;
    },
  ): Promise<string> {
    const id = randomUUID();
    this.store.events.push({
      topic: EVENT_TOPIC_BY_TYPE[input.eventType],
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

export class FakeDatabaseService {
  private queue: Promise<void> = Promise.resolve();
  private readonly client = {};
  ping = jest.fn().mockResolvedValue(undefined);
  getPool = jest.fn().mockReturnValue({});

  constructor(private readonly store: FakeMessagingStore) {}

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

/** In-memory shared presence for tests. */
export class FakePresenceService {
  online = new Set<string>();
  lastSeen = new Map<string, string>();

  async markOnline(userId: string): Promise<void> {
    this.online.add(userId);
  }

  async refresh(userId: string): Promise<void> {
    this.online.add(userId);
  }

  async markOffline(userId: string): Promise<string | null> {
    this.online.delete(userId);
    const now = new Date().toISOString();
    this.lastSeen.set(userId, now);
    return now;
  }

  async isOnline(userId: string): Promise<boolean> {
    return this.online.has(userId);
  }

  async getLastSeen(userId: string): Promise<string | null> {
    return this.lastSeen.get(userId) ?? null;
  }

  reset(): void {
    this.online.clear();
    this.lastSeen.clear();
  }
}

/** Records realtime bus events for HTTP tests (no gateway subscriber). */
export class FakeRealtimeBus {
  events: RealtimeBusEvent[] = [];

  publish(event: RealtimeBusEvent): void {
    this.events.push(event);
  }

  stream(): Observable<RealtimeBusEvent> {
    return EMPTY;
  }
}
