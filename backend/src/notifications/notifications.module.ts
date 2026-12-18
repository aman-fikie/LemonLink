import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationEventsService } from './notification-events.service';
import { NotificationKafkaConsumer } from './notifications.consumer';
import {
  DevicesController,
  NotificationsController,
} from './notifications.controller';
import { NotificationsRepository } from './notifications.repository';
import { NotificationsService } from './notifications.service';
import { OutboxPublisherService } from './outbox.publisher';
import { PushRetryWorker } from './push/push-retry.worker';
import { PushTransportService } from './push/push-transport.service';
import { PushService } from './push/push.service';
import { PUSH_TRANSPORT } from './push/push.types';

@Module({
  imports: [AuthModule],
  controllers: [NotificationsController, DevicesController],
  providers: [
    NotificationsRepository,
    NotificationEventsService,
    NotificationsService,
    PushService,
    PushRetryWorker,
    OutboxPublisherService,
    NotificationKafkaConsumer,
    { provide: PUSH_TRANSPORT, useClass: PushTransportService },
  ],
  exports: [NotificationEventsService, NotificationsService, PushService],
})
export class NotificationsModule {}
