import { randomUUID } from 'node:crypto';
import { EVENT_TOPIC_BY_TYPE } from '../../events/events.constants';
import type { OutboxEnvelope } from '../../events/events.constants';
import type {
  CommunityMemberRecord,
  CommunityRecord,
  CommunityRole,
  CommunitySummaryRecord,
  MembershipRequestRecord,
  MembershipRequestStatus,
  MembershipRequestWithUserRecord,
} from '../communities.types';

export interface FakeCommunityUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: string;
}

export interface FakeCommunityEvent {
  topic: string;
  eventKey: string;
  envelope: OutboxEnvelope;
}

interface StoredMember {
  community_id: string;
  user_id: string;
  role: CommunityRole;
  joined_at: Date;
}

/**
 * In-memory community store with the same rules as the SQL schema:
 * case-insensitive unique names, one pending request per user per community,
 * approved-only members, and block filters on member/request lists.
 */
export class FakeCommunityStore {
  users = new Map<string, FakeCommunityUser>();
  blocks = new Set<string>();
  communities = new Map<string, CommunityRecord>();
  members = new Map<string, StoredMember>();
  requests = new Map<string, MembershipRequestRecord>();
  events: FakeCommunityEvent[] = [];
  private clock = Date.parse('2026-12-18T10:00:00.000Z');

  nextTime(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  seedUser(user: FakeCommunityUser): void {
    this.users.set(user.id, user);
  }

  block(blockerId: string, blockedId: string): void {
    this.blocks.add(`${blockerId}:${blockedId}`);
  }

  isBlockedPair(a: string, b: string): boolean {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  memberKey(communityId: string, userId: string): string {
    return `${communityId}:${userId}`;
  }

  reset(): void {
    this.users.clear();
    this.blocks.clear();
    this.communities.clear();
    this.members.clear();
    this.requests.clear();
    this.events = [];
  }

  snapshot() {
    const clone = <T extends object>(map: Map<string, T>) =>
      new Map([...map.entries()].map(([key, value]) => [key, { ...value }]));
    return {
      communities: clone(this.communities),
      members: clone(this.members),
      requests: clone(this.requests),
      events: [...this.events],
    };
  }

  restore(snapshot: ReturnType<FakeCommunityStore['snapshot']>): void {
    this.communities = snapshot.communities;
    this.members = snapshot.members;
    this.requests = snapshot.requests;
    this.events = snapshot.events;
  }
}

export class FakeCommunitiesRepository {
  constructor(private readonly store: FakeCommunityStore) {}

  async findActiveUser(_client: unknown, userId: string) {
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

  async insertCommunity(
    _client: unknown,
    input: {
      ownerId: string;
      name: string;
      description: string;
      category: string;
      avatarUrl: string | null;
    },
  ): Promise<CommunityRecord> {
    const existing = [...this.store.communities.values()].find(
      (row) => row.name.toLowerCase() === input.name.toLowerCase(),
    );
    if (existing) {
      const error = new Error('duplicate community name') as Error & {
        code: string;
      };
      error.code = '23505';
      throw error;
    }
    const now = this.store.nextTime();
    const record: CommunityRecord = {
      id: randomUUID(),
      owner_id: input.ownerId,
      name: input.name,
      description: input.description,
      category: input.category,
      avatar_url: input.avatarUrl,
      created_at: now,
      updated_at: now,
    };
    this.store.communities.set(record.id, record);
    return { ...record };
  }

  async lockCommunity(
    _client: unknown,
    communityId: string,
  ): Promise<CommunityRecord | null> {
    const record = this.store.communities.get(communityId);
    return record ? { ...record } : null;
  }

  async updateCommunity(
    _client: unknown,
    communityId: string,
    fields: {
      name?: string;
      description?: string;
      category?: string;
      avatarUrl?: string | null;
    },
  ): Promise<CommunityRecord | null> {
    const record = this.store.communities.get(communityId);
    if (!record) {
      return null;
    }
    if (fields.name !== undefined) {
      const duplicate = [...this.store.communities.values()].find(
        (row) =>
          row.id !== communityId &&
          row.name.toLowerCase() === fields.name!.toLowerCase(),
      );
      if (duplicate) {
        const error = new Error('duplicate community name') as Error & {
          code: string;
        };
        error.code = '23505';
        throw error;
      }
      record.name = fields.name;
    }
    if (fields.description !== undefined) {
      record.description = fields.description;
    }
    if (fields.category !== undefined) {
      record.category = fields.category;
    }
    if (fields.avatarUrl !== undefined) {
      record.avatar_url = fields.avatarUrl;
    }
    record.updated_at = this.store.nextTime();
    return { ...record };
  }

  private summary(
    community: CommunityRecord,
    viewerId: string,
  ): CommunitySummaryRecord {
    const members = [...this.store.members.values()].filter(
      (member) => member.community_id === community.id,
    );
    const viewerMember = members.find((member) => member.user_id === viewerId);
    const latestRequest = [...this.store.requests.values()]
      .filter(
        (request) =>
          request.community_id === community.id && request.user_id === viewerId,
      )
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : b.id < a.id ? -1 : 1;
      })[0];
    const pendingRequests = [...this.store.requests.values()].filter(
      (request) =>
        request.community_id === community.id && request.status === 'pending',
    ).length;

    return {
      ...community,
      member_count: members.length,
      my_role: viewerMember?.role ?? null,
      my_request_status: latestRequest?.status ?? null,
      pending_request_count: pendingRequests,
    };
  }

  async findCommunityForViewer(
    _client: unknown,
    communityId: string,
    viewerId: string,
  ): Promise<CommunitySummaryRecord | null> {
    const community = this.store.communities.get(communityId);
    return community ? this.summary(community, viewerId) : null;
  }

  async listCommunities(
    viewerId: string,
    filters: { q?: string; category?: string },
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<CommunitySummaryRecord[]> {
    const q = filters.q?.trim().toLowerCase();
    const category = filters.category?.trim().toLowerCase();
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows = [...this.store.communities.values()]
      .filter((community) => {
        if (q) {
          const haystack =
            `${community.name} ${community.description} ${community.category}`.toLowerCase();
          if (!haystack.includes(q)) {
            return false;
          }
        }
        if (category && community.category.toLowerCase() !== category) {
          return false;
        }
        if (cursor && cursorTime !== null) {
          const time = new Date(community.created_at).getTime();
          if (!(
            time < cursorTime ||
            (time === cursorTime && community.id < cursor.id)
          )) {
            return false;
          }
        }
        return true;
      })
      .map((community) => this.summary(community, viewerId))
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit + 1);
    return rows;
  }

  async findMember(
    _client: unknown,
    communityId: string,
    userId: string,
  ): Promise<{ role: CommunityRole } | null> {
    const member = this.store.members.get(
      this.store.memberKey(communityId, userId),
    );
    return member ? { role: member.role } : null;
  }

  async listMembers(
    _client: unknown,
    communityId: string,
    viewerId: string,
  ): Promise<CommunityMemberRecord[]> {
    const order: Record<CommunityRole, number> = {
      owner: 0,
      admin: 1,
      member: 2,
    };
    return [...this.store.members.values()]
      .filter(
        (member) =>
          member.community_id === communityId &&
          !this.store.isBlockedPair(viewerId, member.user_id),
      )
      .sort((a, b) => {
        const roleDiff = order[a.role] - order[b.role];
        if (roleDiff !== 0) {
          return roleDiff;
        }
        const timeDiff = a.joined_at.getTime() - b.joined_at.getTime();
        return timeDiff !== 0 ? timeDiff : a.user_id < b.user_id ? -1 : 1;
      })
      .map((member) => {
        const user = this.store.users.get(member.user_id);
        return {
          ...member,
          username: user?.username ?? '',
          display_name: user?.displayName ?? '',
          avatar_url: user?.avatarUrl ?? null,
        };
      });
  }

  async insertMember(
    _client: unknown,
    communityId: string,
    userId: string,
    role: CommunityRole,
  ): Promise<boolean> {
    const key = this.store.memberKey(communityId, userId);
    if (this.store.members.has(key)) {
      return false;
    }
    this.store.members.set(key, {
      community_id: communityId,
      user_id: userId,
      role,
      joined_at: this.store.nextTime(),
    });
    return true;
  }

  async deleteMember(
    _client: unknown,
    communityId: string,
    userId: string,
  ): Promise<boolean> {
    return this.store.members.delete(this.store.memberKey(communityId, userId));
  }

  async updateMemberRole(
    _client: unknown,
    communityId: string,
    userId: string,
    role: CommunityRole,
  ): Promise<boolean> {
    const member = this.store.members.get(
      this.store.memberKey(communityId, userId),
    );
    if (!member) {
      return false;
    }
    member.role = role;
    return true;
  }

  async findLatestRequest(
    _client: unknown,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord | null> {
    const requests = [...this.store.requests.values()]
      .filter(
        (request) =>
          request.community_id === communityId && request.user_id === userId,
      )
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : b.id < a.id ? -1 : 1;
      });
    return requests[0] ? { ...requests[0] } : null;
  }

  async findPendingRequest(
    _client: unknown,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord | null> {
    const found = [...this.store.requests.values()].find(
      (request) =>
        request.community_id === communityId &&
        request.user_id === userId &&
        request.status === 'pending',
    );
    return found ? { ...found } : null;
  }

  async insertRequest(
    _client: unknown,
    communityId: string,
    userId: string,
  ): Promise<MembershipRequestRecord> {
    const duplicate = [...this.store.requests.values()].find(
      (request) =>
        request.community_id === communityId &&
        request.user_id === userId &&
        request.status === 'pending',
    );
    if (duplicate) {
      const error = new Error('duplicate pending request') as Error & {
        code: string;
      };
      error.code = '23505';
      throw error;
    }
    const record: MembershipRequestRecord = {
      id: randomUUID(),
      community_id: communityId,
      user_id: userId,
      status: 'pending',
      reviewed_by: null,
      created_at: this.store.nextTime(),
      reviewed_at: null,
    };
    this.store.requests.set(record.id, record);
    return { ...record };
  }

  async findRequestById(
    _client: unknown,
    requestId: string,
  ): Promise<MembershipRequestWithUserRecord | null> {
    const request = this.store.requests.get(requestId);
    if (!request) {
      return null;
    }
    const user = this.store.users.get(request.user_id);
    return {
      ...request,
      username: user?.username ?? '',
      display_name: user?.displayName ?? '',
      avatar_url: user?.avatarUrl ?? null,
    };
  }

  async lockRequest(
    _client: unknown,
    requestId: string,
  ): Promise<MembershipRequestRecord | null> {
    const request = this.store.requests.get(requestId);
    return request ? { ...request } : null;
  }

  async listRequests(
    _client: unknown,
    communityId: string,
    viewerId: string,
    status: MembershipRequestStatus,
    limit: number,
  ): Promise<MembershipRequestWithUserRecord[]> {
    return [...this.store.requests.values()]
      .filter(
        (request) =>
          request.community_id === communityId &&
          request.status === status &&
          !this.store.isBlockedPair(viewerId, request.user_id),
      )
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      })
      .slice(0, limit)
      .map((request) => {
        const user = this.store.users.get(request.user_id);
        return {
          ...request,
          username: user?.username ?? '',
          display_name: user?.displayName ?? '',
          avatar_url: user?.avatarUrl ?? null,
        };
      });
  }

  async updateRequestStatus(
    _client: unknown,
    requestId: string,
    status: 'approved' | 'rejected',
    reviewedBy: string,
  ): Promise<boolean> {
    const request = this.store.requests.get(requestId);
    if (!request || request.status !== 'pending') {
      return false;
    }
    request.status = status;
    request.reviewed_by = reviewedBy;
    request.reviewed_at = this.store.nextTime();
    return true;
  }
}

export class FakeCommunityOutboxService {
  constructor(private readonly store: FakeCommunityStore) {}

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

/** Serialized in-memory transactions with rollback, like the other test fakes. */
export class FakeCommunityDatabaseService {
  private queue: Promise<void> = Promise.resolve();
  private readonly client = {};
  ping = jest.fn().mockResolvedValue(undefined);
  getPool = jest.fn().mockReturnValue({});

  constructor(private readonly store: FakeCommunityStore) {}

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
