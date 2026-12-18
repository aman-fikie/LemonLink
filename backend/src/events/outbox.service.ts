import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DbClient, runQuery } from '../common/database-client';
import {
  EVENT_TOPIC_BY_TYPE,
  type DomainEventType,
  type EventProducer,
  type OutboxEnvelope,
} from './events.constants';

export interface RecordEventInput {
  eventType: DomainEventType;
  /** Kafka message key: exchange id, conversation id, or sorted user pair. */
  key: string;
  producer: EventProducer;
  /** Ids and small metadata only. Never include message bodies or secrets. */
  payload: Record<string, unknown>;
}

/**
 * Writes domain events to the transactional outbox. Callers pass the
 * transaction client so the event commits or rolls back with the state change.
 *
 * The Kafka outbox publisher in notifications/outbox.publisher.ts publishes
 * these rows; the notifications worker consumes them.
 */
@Injectable()
export class OutboxService {
  async record(client: DbClient, input: RecordEventInput): Promise<string> {
    const eventId = randomUUID();
    const envelope: OutboxEnvelope = {
      eventId,
      eventType: input.eventType,
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      producer: input.producer,
      key: input.key,
      payload: input.payload,
    };

    const topic = EVENT_TOPIC_BY_TYPE[input.eventType];
    await runQuery(
      client,
      `INSERT INTO outbox_events (id, topic, event_key, envelope)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [eventId, topic, input.key, JSON.stringify(envelope)],
    );
    return eventId;
  }
}
