import { Inject, Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../infra/database.service';
import { NotificationsRepository } from '../notifications.repository';
import type { NotificationRecord } from '../notifications.types';
import {
  PUSH_TRANSPORT,
  PushTransportError,
  type PushMessage,
  type PushTransport,
} from './push.types';

export const MAX_PUSH_ATTEMPTS = 5;

/**
 * Sends push messages for stored notifications. Push failures never roll back
 * the notification row; attempts are recorded and retried by the push worker.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly database: DatabaseService,
    @Inject(PUSH_TRANSPORT) private readonly transport: PushTransport,
  ) {}

  async deliverNotification(notificationId: string): Promise<void> {
    const notification = await this.repository.findNotificationById(
      this.database.getPool(),
      notificationId,
    );
    if (notification) {
      await this.deliver(notification);
    }
  }

  async deliver(notification: NotificationRecord): Promise<void> {
    await this.database.withTransaction(async (client) => {
      const fresh = await this.repository.findNotificationById(
        client,
        notification.id,
      );
      if (!fresh || fresh.push_sent_at !== null) {
        return;
      }
      await this.deliverInClient(client, fresh);
    });
  }

  /** Retry pending pushes. Safe across instances thanks to SKIP LOCKED. */
  async retryPending(limit = 20): Promise<number> {
    return this.database.withTransaction(async (client) => {
      const rows = await this.repository.listPendingPush(
        client,
        MAX_PUSH_ATTEMPTS,
        limit,
      );
      for (const row of rows) {
        await this.deliverInClient(client, row);
      }
      return rows.length;
    });
  }

  private async deliverInClient(
    client: Parameters<NotificationsRepository['markPushSent']>[0],
    notification: NotificationRecord,
  ): Promise<void> {
    const devices = await this.repository.listDevicesForUser(
      client,
      notification.user_id,
    );
    if (devices.length === 0) {
      await this.repository.markPushSent(client, notification.id);
      return;
    }

    const data: Record<string, string> = {
      notificationId: notification.id,
      type: notification.type,
      ...(notification.entity_type
        ? { entityType: notification.entity_type }
        : {}),
      ...(notification.entity_id ? { entityId: notification.entity_id } : {}),
    };
    for (const [key, value] of Object.entries(notification.payload ?? {})) {
      if (value !== null && value !== undefined) {
        data[key] = String(value);
      }
    }
    const message: PushMessage = {
      notificationId: notification.id,
      type: notification.type,
      entityType: notification.entity_type,
      entityId: notification.entity_id,
      title: notification.title ?? keepSafeTitle(notification.type),
      body: notification.body ?? 'LEMONLINK',
      data,
    };

    let failureCode: string | null = null;
    for (const device of devices) {
      try {
        await this.transport.send(device, message);
      } catch (error) {
        const transportError =
          error instanceof PushTransportError
            ? error
            : new PushTransportError(
                'PUSH_DELIVERY_FAILED',
                error instanceof Error ? error.message : 'Push failed',
              );
        failureCode = transportError.code;
        this.logger.warn(
          `Push delivery failed for notification ${notification.id}: ${transportError.code}`,
        );
        if (transportError.unregisterDevice) {
          await this.repository.removeDeviceEndpoint(
            client,
            device.provider,
            device.endpoint,
          );
        }
      }
    }

    if (failureCode === null) {
      await this.repository.markPushSent(client, notification.id);
    } else {
      await this.repository.markPushFailed(
        client,
        notification.id,
        failureCode,
      );
    }
  }
}

function keepSafeTitle(type: string): string {
  return type
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
