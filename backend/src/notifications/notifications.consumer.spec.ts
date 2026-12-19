import type { OutboxEnvelope } from '../events/events.constants';
import { MESSAGING_EVENTS_TOPIC } from '../events/events.constants';
import type { KafkaService } from '../infra/kafka.service';
import { NotificationEventsService } from './notification-events.service';
import { NotificationKafkaConsumer } from './notifications.consumer';

function envelope(): OutboxEnvelope {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    eventType: 'message.created',
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    producer: 'messaging',
    key: 'conversation-1',
    payload: { conversationId: 'conversation-1' },
  };
}

function makeConsumer(events: jest.Mocked<NotificationEventsService>) {
  const send = jest.fn().mockResolvedValue(undefined);
  const connect = jest.fn().mockResolvedValue(undefined);
  const disconnect = jest.fn().mockResolvedValue(undefined);
  const producer = { connect, send, disconnect };
  const fakeKafka = {
    kafkaClient: () => ({ producer: () => producer }),
  } as unknown as KafkaService;
  const consumer = new NotificationKafkaConsumer(fakeKafka, events);
  return { consumer, producer, connect, send, disconnect };
}

describe('Notification Kafka consumer reliability', () => {
  const originalAttempts = process.env.KAFKA_CONSUMER_MAX_ATTEMPTS;
  const originalRetry = process.env.KAFKA_CONSUMER_RETRY_BASE_MS;

  beforeEach(() => {
    process.env.KAFKA_CONSUMER_MAX_ATTEMPTS = '2';
    process.env.KAFKA_CONSUMER_RETRY_BASE_MS = '1';
  });

  afterEach(() => {
    if (originalAttempts === undefined) {
      delete process.env.KAFKA_CONSUMER_MAX_ATTEMPTS;
    } else {
      process.env.KAFKA_CONSUMER_MAX_ATTEMPTS = originalAttempts;
    }
    if (originalRetry === undefined) {
      delete process.env.KAFKA_CONSUMER_RETRY_BASE_MS;
    } else {
      process.env.KAFKA_CONSUMER_RETRY_BASE_MS = originalRetry;
    }
  });

  it('processes a valid event once', async () => {
    const processEnvelope = jest.fn().mockResolvedValue({
      processed: true,
      duplicate: false,
      notificationIds: [],
    });
    const events = {
      processEnvelope,
    } as unknown as jest.Mocked<NotificationEventsService>;
    const { consumer, producer } = makeConsumer(events);

    await consumer.handleMessage(MESSAGING_EVENTS_TOPIC, {
      value: Buffer.from(JSON.stringify(envelope())),
    });

    expect(processEnvelope).toHaveBeenCalledTimes(1);
    expect(processEnvelope.mock.calls[0][0]).toMatchObject({
      eventId: envelope().eventId,
    });
    expect(producer.send).not.toHaveBeenCalled();
    await consumer.onModuleDestroy();
  });

  it('retries a transient failure and succeeds without touching the DLQ', async () => {
    const processEnvelope = jest
      .fn()
      .mockRejectedValueOnce(new Error('database connection lost'))
      .mockResolvedValue({
        processed: true,
        duplicate: false,
        notificationIds: [],
      });
    const events = {
      processEnvelope,
    } as unknown as jest.Mocked<NotificationEventsService>;
    const { consumer, producer } = makeConsumer(events);

    await consumer.handleMessage(MESSAGING_EVENTS_TOPIC, {
      value: Buffer.from(JSON.stringify(envelope())),
    });

    expect(processEnvelope).toHaveBeenCalledTimes(2);
    expect(producer.send).not.toHaveBeenCalled();
    await consumer.onModuleDestroy();
  });

  it('sends a poison event to the topic DLQ after the retry limit', async () => {
    const processEnvelope = jest
      .fn()
      .mockRejectedValue(new Error('invalid event'));
    const events = {
      processEnvelope,
    } as unknown as jest.Mocked<NotificationEventsService>;
    const { consumer, connect, send } = makeConsumer(events);

    await consumer.handleMessage(MESSAGING_EVENTS_TOPIC, {
      key: Buffer.from('conversation-1'),
      value: Buffer.from(JSON.stringify(envelope())),
    });

    expect(processEnvelope).toHaveBeenCalledTimes(2);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    const published = send.mock.calls[0][0] as {
      topic: string;
      messages: Array<{ key: string; value: string }>;
    };
    expect(published.topic).toBe(`${MESSAGING_EVENTS_TOPIC}.dlq`);
    expect(published.messages[0].key).toBe('conversation-1');
    const dlq = JSON.parse(published.messages[0].value) as Record<
      string,
      unknown
    >;
    expect(dlq).toMatchObject({
      sourceTopic: MESSAGING_EVENTS_TOPIC,
      error: 'invalid event',
      attempts: 2,
    });
    await consumer.onModuleDestroy();
  });

  it('sends malformed events to the DLQ without calling the processor', async () => {
    const processEnvelope = jest.fn();
    const events = {
      processEnvelope,
    } as unknown as jest.Mocked<NotificationEventsService>;
    const { consumer, send } = makeConsumer(events);

    await consumer.handleMessage(MESSAGING_EVENTS_TOPIC, {
      value: Buffer.from('{not json'),
    });

    expect(processEnvelope).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0][0] as { topic: string }).topic).toBe(
      `${MESSAGING_EVENTS_TOPIC}.dlq`,
    );
    await consumer.onModuleDestroy();
  });

  it('throws when the DLQ publish fails so Kafka redelivers the event', async () => {
    const processEnvelope = jest
      .fn()
      .mockRejectedValue(new Error('invalid event'));
    const events = {
      processEnvelope,
    } as unknown as jest.Mocked<NotificationEventsService>;
    const { consumer, send, disconnect } = makeConsumer(events);
    send.mockRejectedValueOnce(new Error('Kafka unavailable'));

    await expect(
      consumer.handleMessage(MESSAGING_EVENTS_TOPIC, {
        value: Buffer.from(JSON.stringify(envelope())),
      }),
    ).rejects.toThrow('Kafka unavailable');
    expect(disconnect).toHaveBeenCalledTimes(1);
    await consumer.onModuleDestroy();
  });
});
