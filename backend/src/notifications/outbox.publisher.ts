import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Producer } from 'kafkajs';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { NotificationsRepository } from './notifications.repository';
import { workersEnabled } from './workers.util';

const BATCH_SIZE = 50;

/**
 * Publishes transactional outbox rows to Kafka.
 *
 * Rows are locked with FOR UPDATE SKIP LOCKED, so several backend instances
 * can run the publisher safely. Successful sends set published_at; failed
 * sends increment attempts and stay unpublished for the next poll.
 */
@Injectable()
export class OutboxPublisherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxPublisherService.name);
  private producer?: Producer;
  private producerConnected = false;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly database: DatabaseService,
    private readonly kafka: KafkaService,
  ) {}

  onModuleInit(): void {
    if (!workersEnabled()) return;
    this.timer = setInterval(
      () => {
        void this.processPending();
      },
      Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 1000),
    );
    this.timer.unref?.();
    void this.processPending();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.resetProducer();
  }

  private async getProducer(): Promise<Producer> {
    if (!this.producer) {
      this.producer = this.kafka.kafkaClient().producer({
        allowAutoTopicCreation: true,
        idempotent: false,
      });
      this.producerConnected = false;
    }
    if (!this.producerConnected) {
      await this.producer.connect();
      this.producerConnected = true;
    }
    return this.producer;
  }

  private async resetProducer(): Promise<void> {
    const producer = this.producer;
    this.producer = undefined;
    this.producerConnected = false;
    if (producer) {
      try {
        await producer.disconnect();
      } catch {
        // The producer may never have connected.
      }
    }
  }

  /** Publish one batch of unpublished outbox rows. Returns rows published. */
  async processPending(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.database.withTransaction(async (client) => {
        const rows = await this.repository.lockUnpublishedOutbox(
          client,
          BATCH_SIZE,
        );
        if (rows.length === 0) return 0;
        let published = 0;
        for (const row of rows) {
          try {
            const producer = await this.getProducer();
            await producer.send({
              topic: row.topic,
              messages: [
                {
                  key: row.event_key,
                  value: JSON.stringify(row.envelope),
                },
              ],
            });
            await this.repository.markOutboxPublished(client, row.id);
            published += 1;
          } catch (error) {
            await this.repository.incrementOutboxAttempts(client, row.id);
            this.logger.warn(
              `Outbox publish failed for ${row.id} (attempt ${
                row.attempts + 1
              }): ${error instanceof Error ? error.message : String(error)}`,
            );
            // Reset the producer so the next poll reconnects after an outage.
            // Remaining rows stay unpublished and are retried next poll.
            await this.resetProducer();
            break;
          }
        }
        return published;
      });
    } catch (error) {
      this.logger.warn(
        `Outbox publisher poll failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }
}
