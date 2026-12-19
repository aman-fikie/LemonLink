import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CallsService } from '../calls/calls.service';
import type { CallRecord } from '../calls/calls.types';
import { DatabaseService } from '../infra/database.service';
import { ConnectionsService } from '../connections/connections.service';
import { pairKey } from '../connections/connections.types';
import { OutboxService } from '../events/outbox.service';
import { LemonExchangeService } from '../lemon-exchange/lemon-exchange.service';
import { FeedCacheService } from '../posts/feed-cache.service';
import { RealtimeBus } from '../realtime/realtime.bus';
import { StoryCacheService } from '../stories/story-cache.service';
import { decodeCursor, encodeCursor } from '../common/pagination';
import {
  BlockedUserDto,
  BlockListDto,
  UnblockResponseDto,
} from './dto/moderation.dto';
import { ModerationRepository } from './moderation.repository';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Full blocking (security-architecture section 4).
 *
 * A block is directed (blocker -> blocked) and enforced symmetrically by every
 * module. Creating it removes the connection, cancels pending Lemon Exchanges,
 * ends active calls, invalidates per-viewer caches, and emits user.blocked.
 * Block lists are visible only to the blocker; the blocked user is not told.
 */
@Injectable()
export class BlocksService {
  constructor(
    private readonly repository: ModerationRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly connections: ConnectionsService,
    private readonly lemonExchange: LemonExchangeService,
    private readonly calls: CallsService,
    private readonly feedCache: FeedCacheService,
    private readonly storyCache: StoryCacheService,
    private readonly bus: RealtimeBus,
  ) {}

  async blockUser(
    blockerId: string,
    blockedId: string,
  ): Promise<{ userId: string; blocked: boolean }> {
    if (blockerId === blockedId) {
      throw new BadRequestException({
        code: 'BLOCK_SELF_NOT_ALLOWED',
        message: 'You cannot block yourself',
      });
    }

    const endedCalls = await this.database.withTransaction(async (client) => {
      const target = await this.repository.findActiveUser(client, blockedId);
      if (!target) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'User not found',
        });
      }

      const created = await this.repository.insertBlock(
        client,
        blockerId,
        blockedId,
      );
      if (!created) {
        return [] as CallRecord[];
      }

      const connection = await this.connections.removeInTransaction(
        client,
        blockerId,
        blockedId,
      );
      if (connection) {
        await this.outbox.record(client, {
          eventType: 'connection.removed',
          key: pairKey(blockerId, blockedId),
          producer: 'moderation',
          payload: {
            connectionId: connection.id,
            userLowId: connection.user_low_id,
            userHighId: connection.user_high_id,
            actorId: blockerId,
            reason: 'blocked',
          },
        });
      }

      await this.lemonExchange.cancelPendingBetweenInTransaction(
        client,
        blockerId,
        blockedId,
      );

      const calls = await this.calls.endActiveCallsBetweenInTransaction(
        client,
        blockerId,
        blockerId,
        blockedId,
      );

      await this.outbox.record(client, {
        eventType: 'user.blocked',
        key: pairKey(blockerId, blockedId),
        producer: 'moderation',
        payload: { blockerId, blockedId },
      });

      return calls;
    });

    await this.invalidateCaches([blockerId, blockedId]);
    await this.calls.finalizeEndedCalls(endedCalls);
    this.bus.publish({
      type: 'user.blocked',
      blockerId,
      blockedId,
    });

    return { userId: blockedId, blocked: true };
  }

  async unblockUser(
    blockerId: string,
    blockedId: string,
  ): Promise<UnblockResponseDto> {
    if (blockerId === blockedId) {
      throw new BadRequestException({
        code: 'BLOCK_SELF_NOT_ALLOWED',
        message: 'You cannot unblock yourself',
      });
    }

    await this.database.withTransaction(async (client) => {
      const removed = await this.repository.deleteBlock(
        client,
        blockerId,
        blockedId,
      );
      if (!removed) {
        throw new NotFoundException({
          code: 'BLOCK_NOT_FOUND',
          message: 'Block not found',
        });
      }
      await this.outbox.record(client, {
        eventType: 'user.unblocked',
        key: pairKey(blockerId, blockedId),
        producer: 'moderation',
        payload: { blockerId, blockedId },
      });
    });

    // Unblocking does not restore the old connection. Caches are refreshed
    // so newly visible public content appears immediately.
    await this.invalidateCaches([blockerId, blockedId]);
    return { userId: blockedId, unblocked: true };
  }

  async listBlocks(
    blockerId: string,
    limit: number,
    cursor: string | null,
  ): Promise<BlockListDto> {
    const decoded = cursor ? decodeCursor(cursor) : null;
    const rows = await this.repository.listBlocks(blockerId, limit, decoded);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((row) => this.toBlockedUserDto(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.blocked_at, last.user_id) : null,
    };
  }

  private async invalidateCaches(userIds: string[]): Promise<void> {
    await Promise.all([
      this.feedCache.invalidateUsers(userIds),
      this.storyCache.invalidateUsers(userIds),
    ]);
  }

  private toBlockedUserDto(row: {
    user_id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    blocked_at: Date | string;
  }): BlockedUserDto {
    return {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      blockedAt: isoString(row.blocked_at),
    };
  }
}
