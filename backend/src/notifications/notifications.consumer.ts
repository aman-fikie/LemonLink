import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Consumer, Producer } from 'kafkajs';
import {
  CALL_EVENTS_TOPIC,
  COMMUNITY_EVENTS_TOPIC,
  CONNECTION_EVENTS_TOPIC,
  CONTENT_EVENTS_TOPIC,
  MESSAGING_EVENTS_TOPIC,
  MODERATION_EVENTS_TOPIC,
  type OutboxEnvelope,
} from '../events/events.constants';
import { KafkaService } from '../infra/kafka.service';
import { NotificationEventsService } from './notification-events.service';
import { NOTIFICATIONS_CONSUMER_GROUP } from './notification-events.service';
import { workersEnabled } from './workers.util';

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_MS = 250;
const RECONNECT_DELAY_MS = 5000;

interface ConsumedMessage {
  key?: Buffer | null;
  value?: Buffer | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}

/**
 * Kafka consumer in the shared `notifications-worker` group.
 *
 * Every backend instance runs a consumer with the same group id, so Kafka
 * assigns each partition to one instance at a time. Duplicate delivery is
 * safe because NotificationEventsService claims each event id in
 * processed_events inside the notification insert transaction.
 *
 * A failing event is retried a bounded number of times with backoff. If it
 * still fails (or is malformed), it is sent to `<topic>.dlq` so one poison
 * message cannot block a partition forever. If the DLQ send also fails, the
 * error is thrown so Kafka redelivers the message later.
 */
@Injectable()
export class NotificationKafkaConsumer
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationKafkaConsumer.name);
  private consumer?: Consumer;
  private dlqProducer?: Producer;
  private dlqConnected = false;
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
    this.reconnectTimer = undefined;
    await this.stop();
    await this.resetDlqProducer();
  }

  private topics(): string[] {
    return [
      CONNECTION_EVENTS_TOPIC,
      MESSAGING_EVENTS_TOPIC,
      COMMUNITY_EVENTS_TOPIC,
      CALL_EVENTS_TOPIC,
      CONTENT_EVENTS_TOPIC,
      MODERATION_EVENTS_TOPIC,
    ];
  }

  private maxAttempts(): number {
    return positiveInt(
      process.env.KAFKA_CONSUMER_MAX_ATTEMPTS,
      DEFAULT_MAX_ATTEMPTS,
    );
  }

  private retryBaseMs(): number {
    return positiveInt(
      process.env.KAFKA_CONSUMER_RETRY_BASE_MS,
      DEFAULT_RETRY_BASE_MS,
    );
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
          await this.handleMessage(topic, message);
        },
      });
      consumer.on(consumer.events.CRASH, (event) => {
        if (this.stopped) return;
        this.logger.error(
          `Notification consumer crashed: ${errorMessage(
            (event as { payload?: { error?: unknown } }).payload?.error,
          )}`,
        );
        this.scheduleRestart();
      });
      this.logger.log('Notification Kafka consumer is running');
    } catch (error) {
      if (this.stopped) return;
      this.logger.warn(
        `Notification consumer could not start: ${errorMessage(error)}`,
      );
      await this.stop();
      this.scheduleRestart();
    }
  }

  private scheduleRestart(): void {
    if (this.stopped) return;
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.start();
    }, RECONNECT_DELAY_MS);
    this.reconnectTimer.unref?.();
  }

  /**
   * Process one Kafka message with bounded retries. Exposed for tests; the
   * consumer calls it for every record.
   */
  async handleMessage(topic: string, message: ConsumedMessage): Promise<void> {
    const raw = message.value?.toString('utf8');
    if (!raw) return;

    let envelope: OutboxEnvelope;
    try {
      envelope = JSON.parse(raw) as OutboxEnvelope;
    } catch {
      this.logger.warn(`Skipped malformed event on topic ${topic}`);
      await this.sendToDlq(topic, message, 'MALFORMED_EVENT');
      return;
    }

    const attempts = this.maxAttempts();
    const baseMs = this.retryBaseMs();
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await this.events.processEnvelope(envelope);
        return;
      } catch (error) {
        lastError = error;
        if (attempt < attempts) {
          this.logger.warn(
            `Kafka event ${String(envelope.eventId ?? 'unknown')} failed on ${topic} (attempt ${attempt}/${attempts}); retrying: ${errorMessage(error)}`,
          );
          await sleep(baseMs * 2 ** (attempt - 1));
        }
      }
    }

    this.logger.error(
      `Kafka event ${String(envelope.eventId ?? 'unknown')} failed on ${topic} after ${attempts} attempts; sending to DLQ: ${errorMessage(lastError)}`,
    );
    await this.sendToDlq(topic, message, errorMessage(lastError), attempts);
  }

  private async sendToDlq(
    topic: string,
    message: ConsumedMessage,
    reason: string,
    attempts = 1,
  ): Promise<void> {
    const producer = await this.getDlqProducer();
    try {
      const raw = message.value?.toString('utf8') ?? '';
      let original: unknown = raw;
      try {
        original = JSON.parse(raw);
      } catch {
        // Keep the raw string for malformed payloads.
      }
      await producer.send({
        topic: `${topic}.dlq`,
        messages: [
          {
            key: message.key ? message.key.toString('utf8') : null,
            value: JSON.stringify({
              failedAt: new Date().toISOString(),
              error: reason,
              attempts,
              sourceTopic: topic,
              payload: original,
            }),
          },
        ],
      });
    } catch (error) {
      // Reset so a later redelivery can reconnect and try again.
      await this.resetDlqProducer();
      throw error;
    }
  }

  private async getDlqProducer(): Promise<Producer> {
    if (!this.dlqProducer) {
      this.dlqProducer = this.kafka.kafkaClient().producer({
        allowAutoTopicCreation: true,
      });
      this.dlqConnected = false;
    }
    if (!this.dlqConnected) {
      await this.dlqProducer.connect();
      this.dlqConnected = true;
    }
    return this.dlqProducer;
  }

  private async resetDlqProducer(): Promise<void> {
    const producer = this.dlqProducer;
    this.dlqProducer = undefined;
    this.dlqConnected = false;
    if (producer) {
      try {
        await producer.disconnect();
      } catch {
        // The producer may never have connected.
      }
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
