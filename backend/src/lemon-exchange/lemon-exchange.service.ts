import {
  BadRequestException,
  ConflictException,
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
import { MessagingService } from '../messaging/messaging.service';
import { FeedCacheService } from '../posts/feed-cache.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import {
  ExchangeListDto,
  ExchangeUserDto,
  LemonExchangeDto,
  ListExchangesQueryDto,
  SendLemonDto,
} from './dto/lemon-exchange.dto';
import {
  ExchangeWithUsersRecord,
  type ExchangeRecord,
} from './lemon-exchange.types';
import {
  LemonExchangeRepository,
  PendingExchangeExistsError,
} from './lemon-exchange.repository';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Lemon Exchange workflow (FR-17 to FR-22).
 *
 * Sending a lemon never creates a connection. Only the recipient can accept
 * or decline, and acceptance creates the connection in the same database
 * transaction as the status change and the notification outbox events.
 */
@Injectable()
export class LemonExchangeService {
  constructor(
    private readonly repository: LemonExchangeRepository,
    private readonly connections: ConnectionsService,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly feedCache: FeedCacheService,
    private readonly rateLimit: RateLimitService,
    private readonly messaging: MessagingService,
    private readonly bus: RealtimeBus,
  ) {}

  /** FR-17: send a digital lemon. Does not create a connection. */
  async send(senderId: string, dto: SendLemonDto): Promise<LemonExchangeDto> {
    await this.rateLimit.enforce(`rl:exchange:${senderId}`, 30, 3600);
    if (dto.recipientId === senderId) {
      throw new BadRequestException({
        code: 'SELF_EXCHANGE_NOT_ALLOWED',
        message: 'You cannot send a lemon to yourself',
      });
    }
    const message = this.normalizeMessage(dto.message);

    const row = await this.database.withTransaction(async (client) => {
      const recipient = await this.repository.findActiveUser(
        client,
        dto.recipientId,
      );
      if (!recipient) {
        throw new NotFoundException({
          code: 'RECIPIENT_NOT_FOUND',
          message: 'Recipient not found',
        });
      }

      // FR-22: blocked users cannot initiate Lemon Exchanges, in either direction.
      if (await this.repository.isBlocked(client, senderId, dto.recipientId)) {
        throw new ForbiddenException({
          code: 'EXCHANGE_BLOCKED',
          message: 'A lemon cannot be sent between blocked users',
        });
      }

      if (
        await this.connections.findInTransaction(
          client,
          senderId,
          dto.recipientId,
        )
      ) {
        throw new ConflictException({
          code: 'ALREADY_CONNECTED',
          message: 'You are already connected with this user',
        });
      }

      const pending = await this.repository.findPendingBetween(
        client,
        senderId,
        dto.recipientId,
      );
      if (pending) {
        throw new ConflictException({
          code: 'EXCHANGE_ALREADY_PENDING',
          message: 'A pending lemon exchange already exists for this user',
        });
      }

      let created: ExchangeRecord;
      try {
        created = await this.repository.insertExchange(client, {
          senderId,
          recipientId: dto.recipientId,
          message,
        });
      } catch (error) {
        if (error instanceof PendingExchangeExistsError) {
          throw new ConflictException({
            code: 'EXCHANGE_ALREADY_PENDING',
            message: 'A pending lemon exchange already exists for this user',
          });
        }
        throw error;
      }

      // FR-20 notification event: ids only. The notifications consumer maps
      // exchange.requested to an in-app row and a push job for the recipient.
      await this.outbox.record(client, {
        eventType: 'exchange.requested',
        key: created.id,
        producer: 'lemon-exchange',
        payload: {
          exchangeId: created.id,
          senderId: created.sender_id,
          recipientId: created.recipient_id,
        },
      });

      return this.loadJoined(client, created.id);
    });

    return this.toDto(row, senderId);
  }

  /**
   * FR-19: recipient accepts. Creates the connection and marks the exchange
   * accepted in one transaction. Repeated accepts by the recipient are
   * idempotent and never create a second connection.
   */
  async accept(userId: string, exchangeId: string): Promise<LemonExchangeDto> {
    const result = await this.database.withTransaction(async (client) => {
      const exchange = await this.repository.lockById(client, exchangeId);
      if (!exchange) {
        throw this.exchangeNotFound();
      }
      if (exchange.recipient_id !== userId) {
        throw new ForbiddenException({
          code: 'EXCHANGE_FORBIDDEN',
          message: 'Only the recipient can accept this exchange',
        });
      }
      if (exchange.status === 'accepted') {
        const row = await this.loadJoined(client, exchange.id);
        const existing =
          await this.messaging.findDirectConversationInTransaction(
            client,
            exchange.recipient_id,
            exchange.sender_id,
          );
        return { row, conversationId: existing?.id ?? null };
      }
      if (exchange.status !== 'pending') {
        throw this.exchangeNotPending();
      }

      if (
        await this.repository.isBlocked(
          client,
          exchange.sender_id,
          exchange.recipient_id,
        )
      ) {
        throw new ForbiddenException({
          code: 'EXCHANGE_BLOCKED',
          message: 'This exchange involves a blocked user',
        });
      }

      const { connection, created } =
        await this.connections.createInTransaction(
          client,
          exchange.sender_id,
          exchange.recipient_id,
        );

      const updated = await this.repository.markTerminal(
        client,
        exchange.id,
        'accepted',
      );
      if (!updated) {
        throw this.exchangeNotPending();
      }

      await this.outbox.record(client, {
        eventType: 'exchange.accepted',
        key: exchange.id,
        producer: 'lemon-exchange',
        payload: {
          exchangeId: exchange.id,
          senderId: exchange.sender_id,
          recipientId: exchange.recipient_id,
          connectionId: connection.id,
        },
      });
      if (created) {
        await this.outbox.record(client, {
          eventType: 'connection.created',
          key: pairKey(exchange.sender_id, exchange.recipient_id),
          producer: 'lemon-exchange',
          payload: {
            connectionId: connection.id,
            userLowId: connection.user_low_id,
            userHighId: connection.user_high_id,
            exchangeId: exchange.id,
          },
        });
      }

      // FR-23: acceptance also makes the private conversation available so
      // the recipient can open it immediately. The direct_key constraint keeps
      // one conversation per pair even when the exchange is accepted again.
      const conversation =
        await this.messaging.ensureDirectConversationInTransaction(
          client,
          exchange.recipient_id,
          exchange.sender_id,
        );

      const row = await this.loadJoined(client, exchange.id);
      return { row, conversationId: conversation.id };
    });

    const { row, conversationId } = result;
    await this.feedCache.invalidateUsers([row.sender_id, row.recipient_id]);
    if (conversationId) {
      this.bus.publish({
        type: 'conversation.updated',
        conversationId,
        userIds: [row.sender_id, row.recipient_id],
      });
    }
    return {
      ...this.toDto(row, userId),
      ...(conversationId ? { conversationId } : {}),
    };
  }

  /** FR-18: recipient declines. No connection is created. */
  async decline(userId: string, exchangeId: string): Promise<LemonExchangeDto> {
    const row = await this.database.withTransaction(async (client) => {
      const exchange = await this.repository.lockById(client, exchangeId);
      if (!exchange) {
        throw this.exchangeNotFound();
      }
      if (exchange.recipient_id !== userId) {
        throw new ForbiddenException({
          code: 'EXCHANGE_FORBIDDEN',
          message: 'Only the recipient can decline this exchange',
        });
      }
      if (exchange.status === 'declined') {
        return this.loadJoined(client, exchange.id);
      }
      if (exchange.status !== 'pending') {
        throw this.exchangeNotPending();
      }

      const updated = await this.repository.markTerminal(
        client,
        exchange.id,
        'declined',
      );
      if (!updated) {
        throw this.exchangeNotPending();
      }

      await this.outbox.record(client, {
        eventType: 'exchange.declined',
        key: exchange.id,
        producer: 'lemon-exchange',
        payload: {
          exchangeId: exchange.id,
          senderId: exchange.sender_id,
          recipientId: exchange.recipient_id,
        },
      });

      return this.loadJoined(client, exchange.id);
    });

    return this.toDto(row, userId);
  }

  /** Sender cancels a pending exchange before the recipient responds. */
  async cancel(userId: string, exchangeId: string): Promise<LemonExchangeDto> {
    const row = await this.database.withTransaction(async (client) => {
      const exchange = await this.repository.lockById(client, exchangeId);
      if (!exchange) {
        throw this.exchangeNotFound();
      }
      if (exchange.sender_id !== userId) {
        throw new ForbiddenException({
          code: 'EXCHANGE_FORBIDDEN',
          message: 'Only the sender can cancel this exchange',
        });
      }
      if (exchange.status === 'cancelled') {
        return this.loadJoined(client, exchange.id);
      }
      if (exchange.status !== 'pending') {
        throw this.exchangeNotPending();
      }

      const updated = await this.repository.markTerminal(
        client,
        exchange.id,
        'cancelled',
      );
      if (!updated) {
        throw this.exchangeNotPending();
      }

      await this.outbox.record(client, {
        eventType: 'exchange.cancelled',
        key: exchange.id,
        producer: 'lemon-exchange',
        payload: {
          exchangeId: exchange.id,
          senderId: exchange.sender_id,
          recipientId: exchange.recipient_id,
        },
      });

      return this.loadJoined(client, exchange.id);
    });

    return this.toDto(row, userId);
  }

  /** Exchange history/status for one exchange. Only the two participants. */
  async getById(userId: string, exchangeId: string): Promise<LemonExchangeDto> {
    const row = await this.repository.findWithUsers(
      this.database.getPool(),
      exchangeId,
    );
    if (!row) {
      throw this.exchangeNotFound();
    }
    if (row.sender_id !== userId && row.recipient_id !== userId) {
      throw new ForbiddenException({
        code: 'EXCHANGE_FORBIDDEN',
        message: 'You are not a participant in this exchange',
      });
    }
    return this.toDto(row, userId);
  }

  /** Incoming, outgoing, or full exchange history for the signed-in user. */
  async list(
    userId: string,
    query: ListExchangesQueryDto,
  ): Promise<ExchangeListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listForUser(
      userId,
      { direction: query.direction, status: query.status },
      limit,
      cursor,
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.toDto(row, userId)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  /**
   * Full blocking: cancel pending exchanges between two users inside the
   * caller's transaction and record one exchange.cancelled event per row.
   */
  async cancelPendingBetweenInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ExchangeRecord[]> {
    const cancelled = await this.repository.cancelPendingBetween(client, a, b);
    for (const exchange of cancelled) {
      await this.outbox.record(client, {
        eventType: 'exchange.cancelled',
        key: exchange.id,
        producer: 'lemon-exchange',
        payload: {
          exchangeId: exchange.id,
          senderId: exchange.sender_id,
          recipientId: exchange.recipient_id,
          reason: 'blocked',
        },
      });
    }
    return cancelled;
  }

  private normalizeMessage(value: string | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private async loadJoined(
    client: DbClient,
    id: string,
  ): Promise<ExchangeWithUsersRecord> {
    const row = await this.repository.findWithUsers(client, id);
    if (!row) {
      throw this.exchangeNotFound();
    }
    return row;
  }

  private exchangeNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'EXCHANGE_NOT_FOUND',
      message: 'Exchange not found',
    });
  }

  private exchangeNotPending(): ConflictException {
    return new ConflictException({
      code: 'EXCHANGE_NOT_PENDING',
      message: 'Only pending exchanges can change status',
    });
  }

  private toUserDto(
    id: string,
    username: string,
    displayName: string,
    avatarUrl: string | null,
  ): ExchangeUserDto {
    return { id, username, displayName, avatarUrl };
  }

  private toDto(
    row: ExchangeWithUsersRecord,
    viewerId: string,
  ): LemonExchangeDto {
    return {
      id: row.id,
      status: row.status,
      message: row.message,
      direction: row.sender_id === viewerId ? 'outgoing' : 'incoming',
      sender: this.toUserDto(
        row.sender_id,
        row.sender_username,
        row.sender_display_name,
        row.sender_avatar_url,
      ),
      recipient: this.toUserDto(
        row.recipient_id,
        row.recipient_username,
        row.recipient_display_name,
        row.recipient_avatar_url,
      ),
      createdAt: isoString(row.created_at),
      respondedAt: row.responded_at ? isoString(row.responded_at) : null,
    };
  }
}
