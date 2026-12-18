import { randomUUID } from 'node:crypto';
import type {
  ConversationRecord,
  GroupMemberRecord,
  GroupRole,
  GroupSummaryRecord,
} from '../../messaging/messaging.types';
import type { FakeMessagingStore } from '../../messaging/testing/messaging-fakes';

/**
 * In-memory GroupsRepository with the same rules as the SQL repository:
 * active-only member lists, reactivation of former members, role changes,
 * last_read_at unread counts, hidden messages from blocked users, and
 * keyset cursor ordering on (updated_at, id).
 */
export class FakeGroupsRepository {
  constructor(private readonly store: FakeMessagingStore) {}

  private memberKey(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  private isBlockedPair(a: string, b: string): boolean {
    return (
      this.store.blocks.has(`${a}:${b}`) || this.store.blocks.has(`${b}:${a}`)
    );
  }

  private activeMembers(conversationId: string) {
    return [...this.store.members.values()]
      .filter(
        (member) =>
          member.conversation_id === conversationId && member.left_at === null,
      )
      .sort((a, b) => {
        const diff =
          new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime();
        return diff !== 0 ? diff : a.user_id < b.user_id ? -1 : 1;
      });
  }

  private summary(
    conversation: ConversationRecord,
    viewerId: string,
  ): GroupSummaryRecord | null {
    const viewerMember = this.store.members.get(
      this.memberKey(conversation.id, viewerId),
    );
    if (!viewerMember || viewerMember.left_at !== null) {
      return null;
    }
    const members = this.activeMembers(conversation.id);
    const visibleMessages = [...this.store.messages.values()]
      .filter((message) => message.conversation_id === conversation.id)
      .filter((message) => !this.isBlockedPair(viewerId, message.sender_id))
      .sort((a, b) => {
        const diff =
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return diff !== 0 ? diff : a.id < b.id ? 1 : -1;
      });
    const last = visibleMessages[0] ?? null;
    const lastReadTime = viewerMember.last_read_at
      ? new Date(viewerMember.last_read_at).getTime()
      : 0;
    const unread = visibleMessages.filter(
      (message) =>
        message.sender_id !== viewerId &&
        message.deleted_at === null &&
        new Date(message.created_at).getTime() > lastReadTime,
    ).length;

    return {
      ...conversation,
      my_role: viewerMember.role as GroupRole,
      member_count: members.length,
      last_message_id: last ? last.id : null,
      last_message_body: last ? last.body : null,
      last_message_sender_id: last ? last.sender_id : null,
      last_message_created_at: last ? last.created_at : null,
      last_message_deleted_at: last ? last.deleted_at : null,
      unread_count: unread,
    };
  }

  async insertGroupConversation(
    _client: unknown,
    input: { createdBy: string; title: string; avatarUrl: string | null },
  ): Promise<ConversationRecord> {
    const now = this.store.nextTime();
    const record: ConversationRecord = {
      id: randomUUID(),
      type: 'group',
      title: input.title,
      avatar_url: input.avatarUrl,
      created_by: input.createdBy,
      direct_key: null,
      created_at: now,
      updated_at: now,
    };
    this.store.conversations.set(record.id, record);
    return { ...record };
  }

  async insertMemberWithRole(
    _client: unknown,
    conversationId: string,
    userId: string,
    role: GroupRole,
  ): Promise<boolean> {
    const key = this.memberKey(conversationId, userId);
    const existing = this.store.members.get(key);
    if (existing) {
      if (existing.left_at === null) {
        return false;
      }
      existing.role = role;
      existing.joined_at = this.store.nextTime();
      existing.left_at = null;
      existing.last_read_at = existing.joined_at;
      return true;
    }
    const now = this.store.nextTime();
    this.store.members.set(key, {
      conversation_id: conversationId,
      user_id: userId,
      role,
      joined_at: now,
      left_at: null,
      last_read_at: now,
    });
    return true;
  }

  async setMemberLeft(
    _client: unknown,
    conversationId: string,
    userId: string,
  ): Promise<boolean> {
    const member = this.store.members.get(
      this.memberKey(conversationId, userId),
    );
    if (!member || member.left_at !== null) {
      return false;
    }
    member.left_at = this.store.nextTime();
    return true;
  }

  async setMemberRole(
    _client: unknown,
    conversationId: string,
    userId: string,
    role: GroupRole,
  ): Promise<boolean> {
    const member = this.store.members.get(
      this.memberKey(conversationId, userId),
    );
    if (!member || member.left_at !== null) {
      return false;
    }
    member.role = role;
    return true;
  }

  async updateConversationFields(
    _client: unknown,
    conversationId: string,
    fields: { title?: string; avatarUrl?: string | null },
  ): Promise<ConversationRecord | null> {
    const record = this.store.conversations.get(conversationId);
    if (!record || record.type !== 'group') {
      return null;
    }
    if (fields.title !== undefined) {
      record.title = fields.title;
    }
    if (fields.avatarUrl !== undefined) {
      record.avatar_url = fields.avatarUrl;
    }
    return { ...record };
  }

  async listActiveMembers(
    _client: unknown,
    conversationId: string,
  ): Promise<GroupMemberRecord[]> {
    return this.activeMembers(conversationId).map((member) => {
      const user = this.store.users.get(member.user_id);
      return {
        ...member,
        role: member.role as GroupRole,
        username: user?.username ?? '',
        display_name: user?.displayName ?? '',
        avatar_url: user?.avatarUrl ?? null,
      };
    });
  }

  async findGroupSummary(
    _client: unknown,
    viewerId: string,
    groupId: string,
  ): Promise<GroupSummaryRecord | null> {
    const conversation = this.store.conversations.get(groupId);
    if (!conversation || conversation.type !== 'group') {
      return null;
    }
    return this.summary(conversation, viewerId);
  }

  async listGroupsForUser(
    userId: string,
    limit: number,
    cursor: { createdAt: string; id: string } | null,
  ): Promise<GroupSummaryRecord[]> {
    const cursorTime = cursor ? Date.parse(cursor.createdAt) : null;
    const rows: GroupSummaryRecord[] = [];
    for (const conversation of this.store.conversations.values()) {
      if (conversation.type !== 'group') {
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
}
