import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Admin, Kafka } from 'kafkajs';

/**
 * Kafka client and admin connection. Feature modules will use kafka() to
 * create producers and consumers for asynchronous event processing.
 */
@Injectable()
export class KafkaService implements OnModuleDestroy {
  private readonly kafka: Kafka;
  private admin?: Admin;
  private connected = false;

  constructor() {
    this.kafka = new Kafka({
      clientId: process.env.KAFKA_CLIENT_ID ?? 'lemonlink-api',
      brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
        .split(',')
        .map((broker) => broker.trim())
        .filter(Boolean),
      connectionTimeout: 2000,
      requestTimeout: 3000,
      retry: { retries: 1 },
    });
  }

  kafkaClient(): Kafka {
    return this.kafka;
  }

  async ping(): Promise<void> {
    try {
      const admin = await this.ensureAdmin();
      await admin.describeCluster();
    } catch (error) {
      await this.resetAdmin();
      throw error;
    }
  }

  private async ensureAdmin(): Promise<Admin> {
    if (!this.admin) {
      this.admin = this.kafka.admin();
    }
    if (!this.connected) {
      await this.admin.connect();
      this.connected = true;
    }
    return this.admin;
  }

  private async resetAdmin(): Promise<void> {
    const admin = this.admin;
    this.admin = undefined;
    this.connected = false;
    if (admin) {
      try {
        await admin.disconnect();
      } catch {
        // The admin client may never have connected; nothing to clean up.
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.resetAdmin();
  }
}
