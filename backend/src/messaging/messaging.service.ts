import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DbClient } from '../common/database-client';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { RateLimitService } from '../common/rate-limit.service';
import { ConnectionsService } from '../connections/connections.service';
import { pairKey } from '../connections/connections.types';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { PresenceService } from '../realtime/presence.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import {
  ConversationDto,
  ConversationListDto,
  ListConversationsQueryDto,
  ListMessagesQueryDto,
  MarkReadDto,
  MessageDto,
  MessageListDto,
  ReadReceiptDto,
  SendMessageDto,
} from './dto/messaging.dto';
import {
  DuplicateClientEventError,
  MessagingRepository,
} from './messaging.repository';
import type {
  ConversationListRecord,
  ConversationRecord,
  MessageRecord,
  MessageWithSenderRecord,
} from './messaging.types';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Private one-to-one messaging (FR-23 to FR-30).
 *
 * Rules enforced on every read and write:
 * - Only established connections can open or use a direct conversation.
 * - Blocked pairs cannot read or send messages.
 * - Removing a connection stops new messages but keeps history readable.
 * - Only active conversation members can access the conversation.
 * - Only the sender can delete their own message (tombstone).
 */
@Injectable()
export class MessagingService {
  constructor(
    private readonly repository: MessagingRepository,
    private readonly connections: ConnectionsService,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly presence: PresenceService,
    private readonly bus: RealtimeBus,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** FR-23/FR-24: open or retrieve the direct conversation with a connection. */
  async openDirectConversation(
    userId: string,
    otherUserId: string,
  ): Promise<ConversationDto> {
    if (otherUserId === userId) {
      throw new BadRequestException({
        code: 'SELF_CONVERSATION_NOT_ALLOWED',
        message: 'You cannot start a conversation with yourself',
      });
    }

    const row = await this.database.withTransaction(async (client) => {
      const other = await this.repository.findActiveUser(client, otherUserId);
      if (!other) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'User not found',
        });
      }
      if (await this.repository.isBlocked(client, userId, otherUserId)) {
        throw this.messagingBlocked();
      }
      if (
        !(await this.connections.findInTransaction(client, userId, otherUserId))
      ) {
        throw this.connectionRequired();
      }

      const conversation = await this.ensureDirectConversationInTransaction(
        client,
        userId,
        otherUserId,
      );

      const detail = await this.repository.findConversationDetail(
        client,
        userId,
        conversation.id,
      );
      if (!detail) {
        throw this.conversationNotFound();
      }
      return detail;
    });

    return this.mapConversation(row);
  }

  /**
   * Create or retrieve the single direct conversation for a user pair inside
   * a caller-owned transaction. Idempotent: the direct_key unique constraint
   * prevents duplicate conversations when the same pair is opened repeatedly
   * or concurrently.
   */
  async ensureDirectConversationInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConversationRecord> {
    const directKey = pairKey(a, b);
    let conversation = await this.repository.findDirectByKey(client, directKey);
    if (!conversation) {
      const inserted = await this.repository.insertDirectConversation(client, {
        createdBy: a,
        directKey,
      });
      if (inserted) {
        conversation = inserted;
      } else {
        // A concurrent request created the same direct conversation first.
        conversation = await this.repository.findDirectByKey(client, directKey);
      }
    }
    if (!conversation) {
      throw this.conversationNotFound();
    }
    await this.repository.insertMember(client, conversation.id, a);
    await this.repository.insertMember(client, conversation.id, b);
    return conversation;
  }

  /** Retrieve the existing direct conversation id for a pair, if any. */
  async findDirectConversationInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConversationRecord | null> {
    return this.repository.findDirectByKey(client, pairKey(a, b));
  }

  async listConversations(
    userId: string,
    query: ListConversationsQueryDto,
  ): Promise<ConversationListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listConversations(userId, limit, cursor);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: await Promise.all(page.map((row) => this.mapConversation(row))),
      nextCursor:
        hasMore && last ? encodeCursor(last.updated_at, last.id) : null,
    };
  }

  async getConversation(
    userId: string,
    conversationId: string,
  ): Promise<ConversationDto> {
    const row = await this.loadConversationSummary(
      this.database.getPool(),
      userId,
      conversationId,
    );
    return this.mapConversation(row);
  }

  /** FR-25: send a text message in a direct conversation. */
  async sendMessage(
    userId: string,
    conversationId: string,
    dto: SendMessageDto,
  ): Promise<MessageDto> {
    await this.rateLimit.enforce(
      `rl:messages:${userId}:${conversationId}:sec`,
      10,
      1,
    );
    await this.rateLimit.enforce(
      `rl:messages:${userId}:${conversationId}:min`,
      120,
      60,
    );
    const body = dto.body.trim();
    if (body.length === 0 || body.length > 4000) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'body must be 1 to 4000 characters',
      });
    }
    const clientEventId = dto.clientEventId?.trim() || null;

    const result = await this.database.withTransaction(async (client) => {
      const conversation = await this.repository.lockConversation(
        client,
        conversationId,
      );
      if (!conversation) {
        throw this.conversationNotFound();
      }
      const member = await this.repository.findActiveMember(
        client,
        conversationId,
        userId,
      );
      if (!member) {
        throw this.conversationNotFound();
      }

      let recipientId: string | null = null;
      let memberIds: string[] | null = null;
      let excludeUserIds: string[] = [];

      if (conversation.type === 'direct') {
        const other = await this.repository.findOtherActiveMember(
          client,
          conversationId,
          userId,
        );
        if (!other) {
          throw this.conversationNotFound();
        }
        if (await this.repository.isBlocked(client, userId, other.user_id)) {
          throw this.messagingBlocked();
        }
        if (
          !(await this.connections.findInTransaction(
            client,
            userId,
            other.user_id,
          ))
        ) {
          throw this.connectionRequired();
        }
        recipientId = other.user_id;
      } else {
        // Group: active membership is enough. Connections and blocks between
        // members do not restrict group sending (documented current design).
        memberIds = await this.repository.findActiveMemberIds(
          client,
          conversationId,
        );
        excludeUserIds = await this.repository.findBlockedUserIds(
          client,
          userId,
          memberIds,
        );
      }

      // Idempotent retry with the same clientEventId returns the old message.
      if (clientEventId) {
        const existing = await this.repository.findMessageByClientEvent(
          client,
          conversationId,
          userId,
          clientEventId,
        );
        if (existing) {
          const row = await this.repository.findMessageWithSender(
            client,
            existing.id,
          );
          if (!row) {
            throw this.messageNotFound();
          }
          return {
            row,
            recipientId,
            memberIds,
            excludeUserIds,
            created: false,
          };
        }
      }

      const recipientOnline = recipientId
        ? await this.presence.isOnline(recipientId)
        : false;
      let inserted: MessageRecord;
      try {
        inserted = await this.repository.insertMessage(client, {
          conversationId,
          senderId: userId,
          body,
          clientEventId,
          deliveredAt: recipientOnline ? new Date() : null,
        });
      } catch (error) {
        if (error instanceof DuplicateClientEventError && clientEventId) {
          const existing = await this.repository.findMessageByClientEvent(
            client,
            conversationId,
            userId,
            clientEventId,
          );
          if (existing) {
            const row = await this.repository.findMessageWithSender(
              client,
              existing.id,
            );
            if (!row) {
              throw this.messageNotFound();
            }
            return {
              row,
              recipientId,
              memberIds,
              excludeUserIds,
              created: false,
            };
          }
        }
        throw error;
      }

      await this.repository.touchConversation(client, conversationId);
      await this.outbox.record(client, {
        eventType: 'message.created',
        key: conversationId,
        producer: 'messaging',
        payload: {
          messageId: inserted.id,
          conversationId,
          senderId: userId,
          recipientId,
          ...(conversation.type === 'group'
            ? { conversationType: 'group' }
            : {}),
        },
      });

      const row = await this.repository.findMessageWithSender(
        client,
        inserted.id,
      );
      if (!row) {
        throw this.messageNotFound();
      }
      return {
        row,
        recipientId,
        memberIds,
        excludeUserIds,
        created: true,
      };
    });

    const message = this.mapMessage(result.row);
    if (result.created) {
      this.bus.publish({
        type: 'message.created',
        conversationId,
        message,
        senderId: userId,
        recipientId: result.recipientId,
        memberIds: result.memberIds ?? undefined,
        excludeUserIds: result.excludeUserIds,
      });
    }
    return message;
  }

  /**
   * Conversation history with cursor pagination (newest first). Loading the
   * history marks incoming messages delivered for the reader (FR-26).
   */
  async listMessages(
    userId: string,
    conversationId: string,
    query: ListMessagesQueryDto,
  ): Promise<MessageListDto> {
    const limit = query.limit ?? 30;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const result = await this.database.withTransaction(async (client) => {
      const conversation = await this.repository.findConversationById(
        client,
        conversationId,
      );
      if (!conversation) {
        throw this.conversationNotFound();
      }
      if (conversation.type === 'group') {
        const member = await this.repository.findActiveMember(
          client,
          conversationId,
          userId,
        );
        if (!member) {
          throw this.conversationNotFound();
        }
        const rows = await this.repository.listGroupMessages(
          client,
          conversationId,
          userId,
          limit,
          cursor,
        );
        return {
          rows,
          deliveredIds: [] as string[],
          recipientId: null as string | null,
        };
      }
      await this.assertDirectConversationAccess(client, userId, conversationId);
      const other = await this.repository.findOtherActiveMember(
        client,
        conversationId,
        userId,
      );
      if (!other) {
        throw this.conversationNotFound();
      }
      const deliveredIds = await this.repository.markIncomingDelivered(
        client,
        conversationId,
        userId,
      );
      const rows = await this.repository.listMessages(
        client,
        conversationId,
        limit,
        cursor,
      );
      return {
        rows,
        deliveredIds,
        recipientId: other.user_id as string | null,
      };
    });

    if (result.deliveredIds.length > 0 && result.recipientId) {
      this.bus.publish({
        type: 'messages.delivered',
        conversationId,
        readerId: userId,
        otherUserId: result.recipientId,
        messageIds: result.deliveredIds,
        deliveredAt: new Date().toISOString(),
      });
    }

    const hasMore = result.rows.length > limit;
    const page = hasMore ? result.rows.slice(0, limit) : result.rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.mapMessage(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  /** FR-26: mark incoming messages read and update the member read marker. */
  async markRead(
    userId: string,
    conversationId: string,
    dto: MarkReadDto,
  ): Promise<ReadReceiptDto> {
    const result = await this.database.withTransaction(async (client) => {
      const conversation = await this.repository.findConversationById(
        client,
        conversationId,
      );
      if (!conversation) {
        throw this.conversationNotFound();
      }
      if (conversation.type === 'group') {
        const member = await this.repository.findActiveMember(
          client,
          conversationId,
          userId,
        );
        if (!member) {
          throw this.conversationNotFound();
        }
        // Group read state is per member (last_read_at). Per-message read
        // receipts for groups are not in the schema; see the open decisions.
        await this.repository.markMemberReadAt(client, conversationId, userId);
        return {
          ids: [] as string[],
          readAt: new Date(),
          otherUserId: null as string | null,
          groupRead: true,
        };
      }

      await this.assertDirectConversationAccess(client, userId, conversationId);
      const other = await this.repository.findOtherActiveMember(
        client,
        conversationId,
        userId,
      );
      if (!other) {
        throw this.conversationNotFound();
      }

      let cutoffMessageId: string | null = null;
      if (dto.lastReadMessageId) {
        const anchor = await this.repository.findMessageById(
          client,
          dto.lastReadMessageId,
        );
        if (!anchor || anchor.conversation_id !== conversationId) {
          throw this.messageNotFound();
        }
        // Pass the id so PostgreSQL compares against the full-precision
        // stored timestamp instead of a millisecond-truncated JS Date.
        cutoffMessageId = anchor.id;
      }

      const updated = await this.repository.markIncomingRead(
        client,
        conversationId,
        userId,
        cutoffMessageId,
      );
      await this.repository.markMemberReadAt(client, conversationId, userId);
      return {
        ...updated,
        otherUserId: other.user_id as string | null,
        groupRead: false,
      };
    });

    const readAt = result.readAt.toISOString();
    if (result.ids.length > 0 && result.otherUserId) {
      this.bus.publish({
        type: 'messages.read',
        conversationId,
        readerId: userId,
        otherUserId: result.otherUserId,
        messageIds: result.ids,
        readAt,
      });
    } else if (result.groupRead) {
      this.bus.publish({
        type: 'conversation.updated',
        conversationId,
        userIds: [userId],
      });
    }
    return {
      conversationId,
      readerId: userId,
      readAt,
      messageIds: result.ids,
    };
  }

  /**
   * FR-27: delete own message. A tombstone is kept and the text is cleared.
   * The requester must be the sender. Repeating the call is idempotent.
   */
  async deleteMessage(userId: string, messageId: string): Promise<MessageDto> {
    const result = await this.database.withTransaction(async (client) => {
      const message = await this.repository.lockMessage(client, messageId);
      if (!message) {
        throw this.messageNotFound();
      }
      if (message.sender_id !== userId) {
        throw new ForbiddenException({
          code: 'MESSAGE_FORBIDDEN',
          message: 'You can only delete your own messages',
        });
      }

      if (message.deleted_at) {
        const existing = await this.repository.findMessageWithSender(
          client,
          message.id,
        );
        if (!existing) {
          throw this.messageNotFound();
        }
        return {
          row: existing,
          recipientId: null as string | null,
          memberIds: null as string[] | null,
          newlyDeleted: false,
        };
      }

      const deleted = await this.repository.markMessageDeleted(
        client,
        message.id,
      );
      if (!deleted) {
        const existing = await this.repository.findMessageWithSender(
          client,
          message.id,
        );
        if (!existing) {
          throw this.messageNotFound();
        }
        return {
          row: existing,
          recipientId: null as string | null,
          memberIds: null as string[] | null,
          newlyDeleted: false,
        };
      }

      const conversation = await this.repository.findConversationById(
        client,
        message.conversation_id,
      );
      const isGroup = conversation?.type === 'group';
      let recipientId: string | null = null;
      let memberIds: string[] | null = null;
      if (isGroup) {
        memberIds = await this.repository.findActiveMemberIds(
          client,
          message.conversation_id,
        );
      } else {
        const other = await this.repository.findOtherActiveMember(
          client,
          message.conversation_id,
          userId,
        );
        recipientId = other?.user_id ?? null;
      }
      await this.outbox.record(client, {
        eventType: 'message.deleted',
        key: message.conversation_id,
        producer: 'messaging',
        payload: {
          messageId: message.id,
          conversationId: message.conversation_id,
          senderId: userId,
          recipientId,
          ...(isGroup ? { conversationType: 'group' } : {}),
        },
      });

      const row = await this.repository.findMessageWithSender(
        client,
        message.id,
      );
      if (!row) {
        throw this.messageNotFound();
      }
      return {
        row,
        recipientId,
        memberIds,
        newlyDeleted: true,
      };
    });

    const dto = this.mapMessage(result.row);
    if (result.newlyDeleted) {
      this.bus.publish({
        type: 'message.deleted',
        conversationId: dto.conversationId,
        messageId: dto.id,
        senderId: userId,
        recipientId: result.recipientId,
        memberIds: result.memberIds ?? undefined,
      });
    }
    return dto;
  }

  /**
   * Platform moderator removal through the moderation path. Keeps the
   * tombstone, records the audit event, and notifies participants.
   * Returns the original sender id, or null when the message is missing or
   * already deleted.
   */
  async removeMessageAsModerator(messageId: string): Promise<string | null> {
    const result = await this.database.withTransaction(async (client) => {
      const message = await this.repository.lockMessage(client, messageId);
      if (!message || message.deleted_at) {
        return null;
      }
      const deleted = await this.repository.markMessageDeleted(
        client,
        message.id,
      );
      if (!deleted) {
        return null;
      }
      const conversation = await this.repository.findConversationById(
        client,
        message.conversation_id,
      );
      const isGroup = conversation?.type === 'group';
      let recipientId: string | null = null;
      let memberIds: string[] | null = null;
      if (isGroup) {
        memberIds = await this.repository.findActiveMemberIds(
          client,
          message.conversation_id,
        );
      } else {
        const other = await this.repository.findOtherActiveMember(
          client,
          message.conversation_id,
          message.sender_id,
        );
        recipientId = other?.user_id ?? null;
      }
      await this.outbox.record(client, {
        eventType: 'message.deleted',
        key: message.conversation_id,
        producer: 'messaging',
        payload: {
          messageId: message.id,
          conversationId: message.conversation_id,
          senderId: message.sender_id,
          recipientId,
          moderated: true,
          ...(isGroup ? { conversationType: 'group' } : {}),
        },
      });
      return {
        messageId: message.id,
        conversationId: message.conversation_id,
        senderId: message.sender_id,
        recipientId,
        memberIds,
      };
    });
    if (!result) {
      return null;
    }
    this.bus.publish({
      type: 'message.deleted',
      conversationId: result.conversationId,
      messageId: result.messageId,
      senderId: result.senderId,
      recipientId: result.recipientId,
      memberIds: result.memberIds ?? undefined,
    });
    return result.senderId;
  }

  /** Gateway helper: validate that the user may join the conversation room. */
  async getRealtimeJoinInfo(
    userId: string,
    conversationId: string,
  ): Promise<{ conversationId: string; otherUserId: string | null }> {
    const client = this.database.getPool();
    const conversation = await this.repository.findConversationById(
      client,
      conversationId,
    );
    if (!conversation) {
      throw this.conversationNotFound();
    }
    if (conversation.type === 'group') {
      const member = await this.repository.findActiveMember(
        client,
        conversationId,
        userId,
      );
      if (!member) {
        throw this.conversationNotFound();
      }
      return { conversationId, otherUserId: null };
    }
    await this.assertDirectConversationAccess(client, userId, conversationId);
    const other = await this.repository.findOtherActiveMember(
      client,
      conversationId,
      userId,
    );
    if (!other) {
      throw this.conversationNotFound();
    }
    return { conversationId, otherUserId: other.user_id };
  }

  /** Gateway helper: conversation ids the user should receive events for. */
  async getActiveConversationIds(userId: string): Promise<string[]> {
    return this.repository.findActiveConversationIds(userId);
  }

  /**
   * Gateway helper: when a user's socket connects, mark all direct messages
   * that were waiting for them as delivered and notify the senders.
   */
  async markIncomingDeliveredOnConnect(userId: string): Promise<void> {
    const rows = await this.database.withTransaction(async (client) =>
      this.repository.markIncomingDeliveredForUser(client, userId),
    );
    if (rows.length === 0) {
      return;
    }
    const deliveredAt = new Date().toISOString();
    const grouped = new Map<string, string[]>();
    for (const row of rows) {
      const ids = grouped.get(row.conversation_id) ?? [];
      ids.push(row.id);
      grouped.set(row.conversation_id, ids);
    }
    for (const [conversationId, messageIds] of grouped) {
      const first = rows.find((row) => row.conversation_id === conversationId);
      if (!first) {
        continue;
      }
      this.bus.publish({
        type: 'messages.delivered',
        conversationId,
        readerId: userId,
        otherUserId: first.sender_id,
        messageIds,
        deliveredAt,
      });
    }
  }

  private async assertDirectConversationAccess(
    client: DbClient,
    userId: string,
    conversationId: string,
  ): Promise<void> {
    const member = await this.repository.findActiveMember(
      client,
      conversationId,
      userId,
    );
    if (!member) {
      throw this.conversationNotFound();
    }
    const conversation = await this.repository.findConversationById(
      client,
      conversationId,
    );
    if (!conversation || conversation.type !== 'direct') {
      throw this.conversationNotFound();
    }
    const other = await this.repository.findOtherActiveMember(
      client,
      conversationId,
      userId,
    );
    if (!other) {
      throw this.conversationNotFound();
    }
    if (await this.repository.isBlocked(client, userId, other.user_id)) {
      throw this.messagingBlocked();
    }
  }

  private async loadConversationSummary(
    client: DbClient,
    userId: string,
    conversationId: string,
  ): Promise<ConversationListRecord> {
    await this.assertDirectConversationAccess(client, userId, conversationId);
    const detail = await this.repository.findConversationDetail(
      client,
      userId,
      conversationId,
    );
    if (!detail) {
      throw this.conversationNotFound();
    }
    return detail;
  }

  private conversationNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'CONVERSATION_NOT_FOUND',
      message: 'Conversation not found',
    });
  }

  private messagingBlocked(): ForbiddenException {
    return new ForbiddenException({
      code: 'MESSAGING_BLOCKED',
      message: 'Messaging is not allowed between blocked users',
    });
  }

  private connectionRequired(): ForbiddenException {
    return new ForbiddenException({
      code: 'CONNECTION_REQUIRED',
      message: 'Private messaging requires an accepted connection',
    });
  }

  private messageNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'MESSAGE_NOT_FOUND',
      message: 'Message not found',
    });
  }

  private async mapConversation(
    row: ConversationListRecord,
  ): Promise<ConversationDto> {
    const [online, lastSeen] = await Promise.all([
      this.presence.isOnline(row.other_user_id),
      this.presence.getLastSeen(row.other_user_id),
    ]);
    const hasLastMessage =
      row.last_message_id !== null && row.last_message_id !== undefined;

    return {
      id: row.id,
      type: 'direct',
      otherUser: {
        id: row.other_user_id,
        username: row.other_username,
        displayName: row.other_display_name,
        avatarUrl: row.other_avatar_url,
        online,
        lastSeen,
      },
      lastMessage: hasLastMessage
        ? {
            id: row.last_message_id as string,
            body: row.last_message_deleted_at ? null : row.last_message_body,
            senderId: row.last_message_sender_id ?? '',
            createdAt: isoString(row.last_message_created_at ?? row.updated_at),
            deleted: row.last_message_deleted_at !== null,
          }
        : null,
      unreadCount: Number(row.unread_count) || 0,
      createdAt: isoString(row.created_at),
      updatedAt: isoString(row.updated_at),
    };
  }

  private mapMessage(row: MessageWithSenderRecord): MessageDto {
    const deleted = row.deleted_at !== null && row.deleted_at !== undefined;
    const status: MessageDto['status'] = row.read_at
      ? 'read'
      : row.delivered_at
        ? 'delivered'
        : 'sent';

    return {
      id: row.id,
      conversationId: row.conversation_id,
      sender: {
        id: row.sender_id,
        username: row.sender_username,
        displayName: row.sender_display_name,
        avatarUrl: row.sender_avatar_url,
      },
      type: row.type,
      body: deleted ? null : row.body,
      mediaUrl: deleted ? null : row.media_url,
      deleted,
      deletedAt: row.deleted_at ? isoString(row.deleted_at) : null,
      createdAt: isoString(row.created_at),
      deliveredAt: row.delivered_at ? isoString(row.delivered_at) : null,
      readAt: row.read_at ? isoString(row.read_at) : null,
      status,
      clientEventId: row.client_event_id,
      metadata: row.metadata ?? null,
    };
  }

  /** Map a persisted message row to the API DTO. */
  toMessageDto(row: MessageWithSenderRecord): MessageDto {
    return this.mapMessage(row);
  }

  /**
   * Insert a system message (for example a call-history item) inside a caller-owned
   * transaction. Idempotent by clientEventId: a repeated call returns the existing row.
   */
  async createSystemMessageInTransaction(
    client: DbClient,
    input: {
      conversationId: string;
      senderId: string;
      body: string | null;
      metadata?: Record<string, unknown> | null;
      clientEventId?: string | null;
      deliveredAt?: Date | null;
    },
  ): Promise<{ row: MessageWithSenderRecord; created: boolean }> {
    if (input.clientEventId) {
      const existing = await this.repository.findMessageByClientEvent(
        client,
        input.conversationId,
        input.senderId,
        input.clientEventId,
      );
      if (existing) {
        const row = await this.repository.findMessageWithSender(
          client,
          existing.id,
        );
        if (!row) {
          throw this.messageNotFound();
        }
        return { row, created: false };
      }
    }

    let inserted: MessageRecord;
    try {
      inserted = await this.repository.insertSystemMessage(client, {
        conversationId: input.conversationId,
        senderId: input.senderId,
        body: input.body,
        metadata: input.metadata ?? null,
        clientEventId: input.clientEventId ?? null,
        deliveredAt: input.deliveredAt ?? null,
      });
    } catch (error) {
      if (
        error instanceof DuplicateClientEventError &&
        input.clientEventId
      ) {
        const existing = await this.repository.findMessageByClientEvent(
          client,
          input.conversationId,
          input.senderId,
          input.clientEventId,
        );
        if (existing) {
          const row = await this.repository.findMessageWithSender(
            client,
            existing.id,
          );
          if (!row) {
            throw this.messageNotFound();
          }
          return { row, created: false };
        }
      }
      throw error;
    }

    await this.repository.touchConversation(client, input.conversationId);
    const row = await this.repository.findMessageWithSender(client, inserted.id);
    if (!row) {
      throw this.messageNotFound();
    }
    return { row, created: true };
  }
}
