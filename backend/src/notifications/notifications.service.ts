import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { DatabaseService } from '../infra/database.service';
import {
  ReadAllNotificationsDto,
  RegisterDeviceDto,
  UnreadCountDto,
  type DeviceTokenDto,
  type NotificationDto,
  type NotificationListDto,
} from './dto/notifications.dto';
import { NotificationEventsService } from './notification-events.service';
import { NotificationsRepository } from './notifications.repository';
import type {
  DeviceTokenRecord,
  NotificationRecord,
} from './notifications.types';
import type { ListNotificationsQueryDto } from './dto/notifications.dto';

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly database: DatabaseService,
    private readonly events: NotificationEventsService,
  ) {}

  async listNotifications(
    userId: string,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationListDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const excludeTypes = (query.excludeTypes ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const client = this.database.getPool();
    const rows = await this.repository.listNotifications(
      client,
      userId,
      limit,
      cursor,
      excludeTypes,
    );
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const unreadCount = await this.repository.countUnread(
      client,
      userId,
      excludeTypes,
    );
    return {
      items: page.map((row) => this.toDto(row)),
      nextCursor:
        hasMore && last ? encodeCursor(last.created_at, last.id) : null,
      unreadCount,
    };
  }

  async unreadCount(
    userId: string,
    excludeTypes: string[] = [],
  ): Promise<UnreadCountDto> {
    return {
      unreadCount: await this.repository.countUnread(
        this.database.getPool(),
        userId,
        excludeTypes,
      ),
    };
  }

  async markRead(
    userId: string,
    notificationId: string,
  ): Promise<NotificationDto> {
    const row = await this.database.withTransaction((client) =>
      this.repository.markRead(client, notificationId, userId),
    );
    if (!row) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notification not found',
      });
    }
    return this.toDto(row);
  }

  async markAllRead(userId: string): Promise<ReadAllNotificationsDto> {
    const updated = await this.database.withTransaction((client) =>
      this.repository.markAllRead(client, userId),
    );
    return { updated, unreadCount: 0 };
  }

  async registerDevice(
    userId: string,
    dto: RegisterDeviceDto,
  ): Promise<DeviceTokenDto> {
    this.validateEndpoint(dto.provider, dto.endpoint);
    const row = await this.database.withTransaction((client) =>
      this.repository.registerDevice(
        client,
        userId,
        dto.provider,
        dto.endpoint,
      ),
    );
    return this.toDeviceDto(row);
  }

  async deleteDevice(userId: string, deviceId: string): Promise<void> {
    const removed = await this.database.withTransaction((client) =>
      this.repository.deleteDevice(client, userId, deviceId),
    );
    if (!removed) {
      throw new NotFoundException({
        code: 'DEVICE_NOT_FOUND',
        message: 'Device not found',
      });
    }
  }

  private validateEndpoint(
    provider: 'apns' | 'unifiedpush',
    endpoint: string,
  ): void {
    const value = endpoint.trim();
    if (provider === 'unifiedpush') {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        throw this.invalidEndpoint('endpoint must be a valid UnifiedPush URL');
      }
      if (
        (url.protocol !== 'https:' && url.protocol !== 'http:') ||
        !url.hostname ||
        value.length > 2048
      ) {
        throw this.invalidEndpoint(
          'endpoint must use http or https and include a host',
        );
      }
      return;
    }
    if (!/^[A-Za-z0-9._~-]{16,512}$/.test(value)) {
      throw this.invalidEndpoint('endpoint must be a valid APNs device token');
    }
  }

  private invalidEndpoint(message: string): BadRequestException {
    return new BadRequestException({
      code: 'VALIDATION_ERROR',
      message,
    });
  }

  private toDto(row: NotificationRecord): NotificationDto {
    return this.events.toDto(row);
  }

  private toDeviceDto(row: DeviceTokenRecord): DeviceTokenDto {
    return {
      id: row.id,
      provider: row.provider,
      endpoint: row.endpoint,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
      lastSeenAt: iso(row.last_seen_at) ?? new Date().toISOString(),
    };
  }
}
