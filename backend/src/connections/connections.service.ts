import { Injectable, NotFoundException } from '@nestjs/common';
import { DbClient } from '../common/database-client';
import { decodeCursor, encodeCursor } from '../common/pagination';
import {
  type ConnectionDto,
  type ConnectionListDto,
  type ListConnectionsQueryDto,
} from './dto/connection.dto';
import { ConnectionsRepository } from './connections.repository';
import {
  type ConnectionRecord,
  type ConnectionWithUserRecord,
  pairKey,
} from './connections.types';
import { OutboxService } from '../events/outbox.service';
import { DatabaseService } from '../infra/database.service';
import { FeedCacheService } from '../posts/feed-cache.service';

function isoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

/**
 * Owns the accepted connection graph (FR-19, FR-21).
 *
 * A connection exists only after a Lemon Exchange is accepted. Other modules
 * use [areConnected] to restrict messaging, calls, and group membership.
 */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly repository: ConnectionsRepository,
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly feedCache: FeedCacheService,
  ) {}

  async areConnected(a: string, b: string): Promise<boolean> {
    if (a === b) {
      return false;
    }
    return this.repository.areConnected(a, b);
  }

  /**
   * Other user ids connected to this user. The realtime gateway sends
   * presence updates only to connections.
   */
  async listConnectedUserIds(userId: string): Promise<string[]> {
    return this.repository.listConnectedUserIds(userId);
  }

  async listConnections(
    userId: string,
    query: ListConnectionsQueryDto,
  ): Promise<ConnectionListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.repository.listForUser(userId, limit, cursor);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map((row) => this.toDto(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  /**
   * Remove a connection from either side. Pending exchanges are unaffected;
   * exchange history stays for both users.
   */
  async removeConnection(userId: string, otherUserId: string): Promise<void> {
    if (userId === otherUserId) {
      throw new NotFoundException({
        code: 'CONNECTION_NOT_FOUND',
        message: 'Connection not found',
      });
    }

    await this.database.withTransaction(async (client) => {
      const removed = await this.repository.deleteConnection(
        client,
        userId,
        otherUserId,
      );
      if (!removed) {
        throw new NotFoundException({
          code: 'CONNECTION_NOT_FOUND',
          message: 'Connection not found',
        });
      }
      await this.outbox.record(client, {
        eventType: 'connection.removed',
        key: pairKey(userId, otherUserId),
        producer: 'connections',
        payload: {
          connectionId: removed.id,
          userLowId: removed.user_low_id,
          userHighId: removed.user_high_id,
          actorId: userId,
        },
      });
    });

    await this.feedCache.invalidateUsers([userId, otherUserId]);
  }

  /**
   * Insert the connection inside the accepting transaction. Idempotent: if the
   * pair is already connected, the existing row is returned with
   * `created: false` and no second row is written.
   */
  async createInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<{ connection: ConnectionRecord; created: boolean }> {
    return this.repository.insertConnection(client, a, b);
  }

  async findInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    return this.repository.findConnection(client, a, b);
  }

  /** Delete a connection inside a caller-owned transaction (used by blocks). */
  async removeInTransaction(
    client: DbClient,
    a: string,
    b: string,
  ): Promise<ConnectionRecord | null> {
    return this.repository.deleteConnection(client, a, b);
  }

  private toDto(row: ConnectionWithUserRecord): ConnectionDto {
    return {
      id: row.id,
      connectedAt: isoString(row.created_at),
      user: {
        id: row.user_id,
        username: row.username,
        displayName: row.display_name,
        bio: row.bio,
        avatarUrl: row.avatar_url,
      },
    };
  }
}
