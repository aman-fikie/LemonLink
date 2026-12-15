import { Injectable } from '@nestjs/common';
import { withTimeout } from '../common/with-timeout';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';

export type CheckStatus = 'up' | 'down';

export interface CheckResult {
  status: CheckStatus;
  latencyMs: number;
  error?: string;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  instance: string;
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    database: CheckResult;
    redis: CheckResult;
    kafka: CheckResult;
  };
}

const CHECK_TIMEOUT_MS = 2500;

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly kafka: KafkaService,
  ) {}

  async check(): Promise<HealthReport> {
    const [database, redis, kafka] = await Promise.all([
      this.runCheck(() => this.database.ping()),
      this.runCheck(() => this.redis.ping()),
      this.runCheck(() => this.kafka.ping()),
    ]);

    const allUp =
      database.status === 'up' &&
      redis.status === 'up' &&
      kafka.status === 'up';

    return {
      status: allUp ? 'ok' : 'degraded',
      instance: process.env.INSTANCE_ID ?? 'unknown',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      checks: { database, redis, kafka },
    };
  }

  private async runCheck(action: () => Promise<void>): Promise<CheckResult> {
    const startedAt = Date.now();
    try {
      await withTimeout(action(), CHECK_TIMEOUT_MS);
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
