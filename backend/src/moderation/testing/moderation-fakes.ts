import { randomUUID } from 'node:crypto';
import { EVENT_TOPIC_BY_TYPE } from '../../events/events.constants';
import type { OutboxEnvelope } from '../../events/events.constants';
import { FakeAuthRepository } from '../../messaging/testing/messaging-fakes';
import type {
  BlockedUserRecord,
  ModerationActionRecord,
  ReportReason,
  ReportRecord,
  ReportStatus,
  ReportTargetRecord,
  ReportTargetType,
  ReportWithUsersRecord,
} from '../moderation.types';

export interface FakeModerationUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'active' | 'suspended' | 'deleted';
  role: 'user' | 'moderator';
}

export interface FakeModerationTarget {
  visible: boolean;
  authorId: string;
}

interface StoredBlock {
  blocker_id: string;
  blocked_id: string;
  created_at: Date;
}

interface StoredReport extends ReportRecord {
  reporter_username: string;
  reporter_display_name: string;
  reporter_avatar_url: string | null;
}

export interface FakeModerationEvent {
  topic: string;
  eventKey: string;
  envelope: OutboxEnvelope;
}

/** In-memory moderation store for HTTP tests. */
export class FakeModerationStore {
  users = new Map<string, FakeModerationUser>();
  blocks = new Map<string, StoredBlock>();
  reports = new Map<string, StoredReport>();
  actions: ModerationActionRecord[] = [];
  targets = new Map<string, FakeModerationTarget>();
  events: FakeModerationEvent[] = [];
  removedConnections = new Set<string>();
  pendingExchanges = new Set<string>();
  activeCalls = new Map<
    string,
    { id: string; callerId: string; calleeId: string }
  >();
  endedCallIds: string[] = [];
  content = new Map<string, { authorId: string; removed: boolean }>();
  invalidatedFeedUsers: string[] = [];
  invalidatedStoryUsers: string[] = [];
  private clock = Date.parse('2026-12-19T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  pairKey(a: string, b: string): string {
    return [a, b].sort().join(':');
  }

  addUser(user: FakeModerationUser): void {
    this.users.set(user.id, user);
  }

  block(blockerId: string, blockedId: string): void {
    const key = `${blockerId}:${blockedId}`;
    if (!this.blocks.has(key)) {
      this.blocks.set(key, {
        blocker_id: blockerId,
        blocked_id: blockedId,
        created_at: this.nextTime(),
      });
    }
  }

  isBlockedPair(a: string, b: string): boolean {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  targetKey(type: ReportTargetType, id: string): string {
    return `${type}:${id}`;
  }

  reset(): void {
    this.users.clear();
    this.blocks.clear();
    this.reports.clear();
    this.actions = [];
    this.targets.clear();
    this.events = [];
    this.removedConnections.clear();
    this.pendingExchanges.clear();
    this.activeCalls.clear();
    this.endedCallIds = [];
    this.content.clear();
    this.invalidatedFeedUsers = [];
    this.invalidatedStoryUsers = [];
  }

  snapshot() {
    const cloneMap = <T extends object>(map: Map<string, T>) =>
      new Map([...map.entries()].map(([k, v]) => [k, { ...v }]));
    return {
      blocks: cloneMap(this.blocks),
      reports: cloneMap(this.reports),
      actions: this.actions.map((a) => ({ ...a })),
      events: [...this.events],
      removedConnections: new Set(this.removedConnections),
      pendingExchanges: new Set(this.pendingExchanges),
      activeCalls: cloneMap(this.activeCalls),
      endedCallIds: [...this.endedCallIds],
      content: cloneMap(this.content),
      users: cloneMap(this.users),
    };
  }

  restore(snapshot: ReturnType<FakeModerationStore['snapshot']>): void {
    this.blocks = snapshot.blocks;
    this.reports = snapshot.reports;
    this.actions = snapshot.actions;
    this.events = snapshot.events;
    this.removedConnections = snapshot.removedConnections;
    this.pendingExchanges = snapshot.pendingExchanges;
    this.activeCalls = snapshot.activeCalls;
    this.endedCallIds = snapshot.endedCallIds;
    this.content = snapshot.content;
    this.users = snapshot.users;
  }
}

export class FakeModerationAuthRepository extends FakeAuthRepository {
  constructor(private readonly store: FakeModerationStore) {
    super();
  }

  async findUserStatus(userId: string) {
    const user = this.users.get(userId);
    return user?.status ?? null;
  }

  async suspendUserInTransaction(_client: unknown, userId: string) {
    const user = this.users.get(userId);
    if (!user || user.status !== 'active') {
      return { userId, suspended: false };
    }
    user.status = 'suspended';
    const storeUser = this.store.users.get(userId);
    if (storeUser) {
      storeUser.status = 'suspended';
    }
    for (const session of this.sessions.values()) {
      if (session.userId === userId) {
        session.revoked = true;
      }
    }
    return { userId, suspended: true };
  }
}

export class FakeModerationRepository {
  constructor(private readonly store: FakeModerationStore) {}

  async isBlocked(_client: unknown, a: string, b: string): Promise<boolean> {
    return this.store.isBlockedPair(a, b);
  }

  async findActiveUser(_client: unknown, userId: string) {
    const user = this.store.users.get(userId);
    return user && user.status === 'active' ? { id: user.id } : null;
  }

  async insertBlock(
    _client: unknown,
    blockerId: string,
    blockedId: string,
  ): Promise<boolean> {
    const key = `${blockerId}:${blockedId}`;
    if (this.store.blocks.has(key)) {
      return false;
    }
    this.store.blocks.set(key, {
      blocker_id: blockerId,
      blocked_id: blockedId,
      created_at: this.store.nextTime(),
    });
    return true;
  }

  async deleteBlock(
    _client: unknown,
    blockerId: string,
    blockedId: string,
  ): Promise<boolean> {
    return this.store.blocks.delete(`${blockerId}:${blockedId}`);
  }

  async listBlocks(
    blockerId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<BlockedUserRecord[]> {
    const rows = [...this.store.blocks.values()]
      .filter((b) => b.blocker_id === blockerId)
      .filter((b) => {
        if (!cursor) return true;
        const time = b.created_at.getTime();
        const cursorTime = Date.parse(cursor.createdAt);
        return (
          time < cursorTime || (time === cursorTime && b.blocked_id < cursor.id)
        );
      })
      .sort((a, b) => {
        const diff = b.created_at.getTime() - a.created_at.getTime();
        return diff !== 0 ? diff : b.blocked_id.localeCompare(a.blocked_id);
      })
      .slice(0, limit + 1);
    return rows.map((b) => {
      const user = this.store.users.get(b.blocked_id)!;
      return {
        user_id: user.id,
        username: user.username,
        display_name: user.displayName,
        avatar_url: user.avatarUrl,
        blocked_at: b.created_at,
      };
    });
  }

  async findReportTarget(
    _client: unknown,
    reporterId: string,
    targetType: ReportTargetType,
    targetId: string,
  ): Promise<ReportTargetRecord | null> {
    const target = this.store.targets.get(
      this.store.targetKey(targetType, targetId),
    );
    if (!target || !target.visible) {
      return null;
    }
    if (
      targetType === 'user' &&
      this.store.isBlockedPair(reporterId, targetId)
    ) {
      return null;
    }
    return { id: targetId, author_id: target.authorId };
  }

  async findTargetAuthor(
    _client: unknown,
    targetType: ReportTargetType,
    targetId: string,
  ): Promise<string | null> {
    const target = this.store.targets.get(
      this.store.targetKey(targetType, targetId),
    );
    return target?.authorId ?? null;
  }

  async insertReport(
    _client: unknown,
    input: {
      reporterId: string;
      targetType: ReportTargetType;
      targetId: string;
      reason: ReportReason;
      details: string | null;
    },
  ): Promise<ReportRecord> {
    const duplicate = [...this.store.reports.values()].find(
      (r) =>
        r.reporter_id === input.reporterId &&
        r.target_type === input.targetType &&
        r.target_id === input.targetId &&
        (r.status === 'open' || r.status === 'reviewing'),
    );
    if (duplicate) {
      const error = new Error('duplicate active report') as Error & {
        code: string;
      };
      error.code = '23505';
      throw error;
    }
    const reporter = this.store.users.get(input.reporterId)!;
    const record: StoredReport = {
      id: randomUUID(),
      reporter_id: input.reporterId,
      target_type: input.targetType,
      target_id: input.targetId,
      reason: input.reason,
      details: input.details,
      status: 'open',
      reviewed_by: null,
      created_at: this.store.nextTime(),
      reviewed_at: null,
      reporter_username: reporter.username,
      reporter_display_name: reporter.displayName,
      reporter_avatar_url: reporter.avatarUrl,
    };
    this.store.reports.set(record.id, record);
    return { ...record };
  }

  private joined(report: StoredReport): ReportWithUsersRecord {
    const reviewer = report.reviewed_by
      ? this.store.users.get(report.reviewed_by)
      : undefined;
    return {
      ...report,
      reviewer_username: reviewer?.username ?? null,
      reviewer_display_name: reviewer?.displayName ?? null,
    };
  }

  async findReportWithUsers(
    _client: unknown,
    reportId: string,
  ): Promise<ReportWithUsersRecord | null> {
    const report = this.store.reports.get(reportId);
    return report ? this.joined(report) : null;
  }

  async lockReport(_client: unknown, reportId: string) {
    const report = this.store.reports.get(reportId);
    return report ? { ...report } : null;
  }

  async updateReportStatus(
    _client: unknown,
    reportId: string,
    status: ReportStatus,
    reviewedBy: string,
  ) {
    const report = this.store.reports.get(reportId);
    if (!report) return null;
    report.status = status;
    report.reviewed_by = reviewedBy;
    report.reviewed_at = this.store.nextTime();
    return { ...report };
  }

  async listReports(
    filters: {
      reporterId?: string;
      status?: ReportStatus;
      targetType?: ReportTargetType;
    },
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<ReportWithUsersRecord[]> {
    return [...this.store.reports.values()]
      .filter((r) => {
        if (filters.reporterId && r.reporter_id !== filters.reporterId) {
          return false;
        }
        if (filters.status && r.status !== filters.status) return false;
        if (filters.targetType && r.target_type !== filters.targetType) {
          return false;
        }
        if (cursor) {
          const time = new Date(r.created_at as Date).getTime();
          const cursorTime = Date.parse(cursor.createdAt);
          if (!(
            time < cursorTime ||
            (time === cursorTime && r.id < cursor.id)
          )) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const diff =
          new Date(b.created_at as Date).getTime() -
          new Date(a.created_at as Date).getTime();
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      })
      .slice(0, limit)
      .map((r) => this.joined(r));
  }

  async insertModerationAction(
    _client: unknown,
    input: {
      reportId: string | null;
      moderatorId: string;
      action: string;
      targetType: ReportTargetType | null;
      targetId: string | null;
      fromStatus: ReportStatus | null;
      toStatus: ReportStatus | null;
      details: Record<string, unknown>;
    },
  ): Promise<ModerationActionRecord> {
    const moderator = this.store.users.get(input.moderatorId);
    const record: ModerationActionRecord = {
      id: randomUUID(),
      report_id: input.reportId,
      moderator_id: input.moderatorId,
      moderator_username: moderator?.username ?? null,
      moderator_display_name: moderator?.displayName ?? null,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId,
      from_status: input.fromStatus,
      to_status: input.toStatus,
      details: input.details,
      created_at: this.store.nextTime(),
    };
    this.store.actions.push(record);
    return record;
  }

  async listActionsForReport(
    _client: unknown,
    reportId: string,
  ): Promise<ModerationActionRecord[]> {
    return this.store.actions.filter((a) => a.report_id === reportId);
  }
}

export class FakeModerationOutboxService {
  constructor(private readonly store: FakeModerationStore) {}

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

export class FakeModerationDatabaseService {
  private queue: Promise<void> = Promise.resolve();
  private readonly client = {};
  ping = jest.fn().mockResolvedValue(undefined);
  getPool = jest.fn().mockReturnValue({});

  constructor(private readonly store: FakeModerationStore) {}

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

export function makeModerationServiceFakes(store: FakeModerationStore) {
  const connections = {
    removeInTransaction: jest.fn(async (_c: unknown, a: string, b: string) => {
      const key = store.pairKey(a, b);
      if (!store.removedConnections.has(key)) {
        return null;
      }
      store.removedConnections.delete(key);
      return { id: randomUUID(), user_low_id: a, user_high_id: b };
    }),
    areConnected: jest.fn(async (a: string, b: string) => {
      return !store.removedConnections.has(store.pairKey(a, b));
    }),
    listConnectedUserIds: jest.fn(async () => []),
  };
  const lemonExchange = {
    cancelPendingBetweenInTransaction: jest.fn(
      async (_c: unknown, a: string, b: string) => {
        const key = store.pairKey(a, b);
        if (!store.pendingExchanges.has(key)) return [];
        store.pendingExchanges.delete(key);
        return [
          {
            id: randomUUID(),
            sender_id: a,
            recipient_id: b,
            status: 'pending',
            message: null,
            created_at: new Date(),
            responded_at: null,
          },
        ];
      },
    ),
  };
  const calls = {
    endActiveCallsBetweenInTransaction: jest.fn(
      async (_c: unknown, actorId: string, a: string, b: string) => {
        const key = store.pairKey(a, b);
        const call = store.activeCalls.get(key);
        if (!call) return [];
        store.activeCalls.delete(key);
        store.endedCallIds.push(call.id);
        return [
          {
            id: call.id,
            caller_id: call.callerId,
            callee_id: call.calleeId,
            type: 'audio',
            status: 'ended',
            started_at: new Date(),
            answered_at: null,
            ended_at: new Date(),
            ended_by: actorId,
          },
        ];
      },
    ),
    finalizeEndedCalls: jest.fn(async () => undefined),
  };
  const feedCache = {
    invalidateUsers: jest.fn(async (ids: string[]) => {
      store.invalidatedFeedUsers.push(...ids);
    }),
  };
  const storyCache = {
    invalidateUsers: jest.fn(async (ids: string[]) => {
      store.invalidatedStoryUsers.push(...ids);
    }),
  };
  const posts = {
    removePostAsModerator: jest.fn(async (postId: string) => {
      const entry = store.content.get(`post:${postId}`);
      if (!entry || entry.removed) return null;
      entry.removed = true;
      return entry.authorId;
    }),
  };
  const stories = {
    removeStoryAsModerator: jest.fn(async (storyId: string) => {
      const entry = store.content.get(`story:${storyId}`);
      if (!entry || entry.removed) return null;
      entry.removed = true;
      return entry.authorId;
    }),
  };
  const messaging = {
    removeMessageAsModerator: jest.fn(async (messageId: string) => {
      const entry = store.content.get(`message:${messageId}`);
      if (!entry || entry.removed) return null;
      entry.removed = true;
      return entry.authorId;
    }),
  };
  return {
    connections,
    lemonExchange,
    calls,
    feedCache,
    storyCache,
    posts,
    stories,
    messaging,
  };
}
