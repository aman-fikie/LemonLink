import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Consumer } from 'kafkajs';
import {
  CALL_EVENTS_TOPIC,
  COMMUNITY_EVENTS_TOPIC,
  CONNECTION_EVENTS_TOPIC,
  CONTENT_EVENTS_TOPIC,
  MESSAGING_EVENTS_TOPIC,
  type OutboxEnvelope,
} from '../events/events.constants';
import { KafkaService } from '../infra/kafka.service';
import { NotificationEventsService } from './notification-events.service';
import { NOTIFICATIONS_CONSUMER_GROUP } from './notification-events.service';
import { workersEnabled } from './workers.util';

/**
 * Kafka consumer in the shared `notifications-worker` group.
 *
 * Every backend instance runs a consumer with the same group id, so Kafka
 * assigns each partition to one instance at a time. Duplicate delivery is
 * safe because NotificationEventsService claims each event id in
 * processed_events inside the notification insert transaction.
 */
@Injectable()
export class NotificationKafkaConsumer
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationKafkaConsumer.name);
  private consumer?: Consumer;
  private stopped = false;
  private reconnectTimer?: NodeJS.Timeout;

  constructor(
    private readonly kafka: KafkaService,
    private readonly events: NotificationEventsService,
  ) {}

  onModuleInit(): void {
    if (!workersEnabled()) return;
    void this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    await this.stop();
  }

  private topics(): string[] {
    return [
      CONNECTION_EVENTS_TOPIC,
      MESSAGING_EVENTS_TOPIC,
      COMMUNITY_EVENTS_TOPIC,
      CALL_EVENTS_TOPIC,
      CONTENT_EVENTS_TOPIC,
    ];
  }

  private async start(): Promise<void> {
    if (this.stopped) return;
    try {
      const consumer = this.kafka.kafkaClient().consumer({
        groupId:
          process.env.NOTIFICATIONS_CONSUMER_GROUP ??
          NOTIFICATIONS_CONSUMER_GROUP,
        sessionTimeout: 30000,
        heartbeatInterval: 3000,
      });
      this.consumer = consumer;
      await consumer.connect();
      await consumer.subscribe({
        topics: this.topics(),
        fromBeginning: true,
      });
      await consumer.run({
        eachMessage: async ({ topic, message }) => {
          const raw = message.value?.toString('utf8');
          if (!raw) return;
          let envelope: OutboxEnvelope;
          try {
            envelope = JSON.parse(raw) as OutboxEnvelope;
          } catch {
            this.logger.warn(`Skipped malformed event on topic ${topic}`);
            return;
          }
          await this.events.processEnvelope(envelope);
        },
      });
      this.logger.log('Notification Kafka consumer is running');
    } catch (error) {
      if (this.stopped) return;
      this.logger.warn(
        `Notification consumer could not start: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      await this.stop();
      this.reconnectTimer = setTimeout(() => {
        void this.start();
      }, 5000);
      this.reconnectTimer.unref?.();
    }
  }

  private async stop(): Promise<void> {
    const consumer = this.consumer;
    this.consumer = undefined;
    if (consumer) {
      try {
        await consumer.disconnect();
      } catch {
        // The consumer may never have connected.
      }
    }
  }
}
