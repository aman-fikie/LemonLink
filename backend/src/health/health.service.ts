import { Injectable } from '@nestjs/common';
import { withTimeout } from '../common/with-timeout';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import type {
  CheckResultDto,
  HealthReportDto,
  ReadinessReportDto,
  ReplicaStatusDto,
  ReplicationReportDto,
} from './dto/health.dto';

export type {
  CheckResultDto as CheckResult,
  HealthReportDto as HealthReport,
} from './dto/health.dto';

const CHECK_TIMEOUT_MS = 2500;
const MAX_REPLICATION_LAG_BYTES = 16 * 1024 * 1024;

interface ReplicationRow {
  application_name: string;
  client_addr: string | null;
  state: string;
  sync_state: string;
  lag_bytes: string | number | null;
  replay_lag_ms: string | number | null;
}

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly kafka: KafkaService,
  ) {}

  /**
   * Full readiness report. `ok` only when PostgreSQL, Redis, and Kafka are up.
   */
  async check(): Promise<HealthReportDto> {
    const [database, redis, kafka] = await Promise.all([
      this.runCheck(() => this.database.ping(), 'DATABASE_UNREACHABLE'),
      this.runCheck(() => this.redis.ping(), 'REDIS_UNREACHABLE'),
      this.runCheck(() => this.kafka.ping(), 'KAFKA_UNREACHABLE'),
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

  /**
   * Service readiness: the API is ready to serve requests that need the
   * database. Cache and event dependencies are reported by /health.
   */
  async readiness(): Promise<ReadinessReportDto> {
    const database = await this.runCheck(
      () => this.database.ping(),
      'DATABASE_UNREACHABLE',
    );

    return {
      status: database.status === 'up' ? 'ok' : 'not_ready',
      instance: process.env.INSTANCE_ID ?? 'unknown',
      timestamp: new Date().toISOString(),
      checks: { database },
    };
  }

  /**
   * Streaming replica status and lag from PostgreSQL primary.
   * Read-only monitoring: it never changes replication state.
   */
  async replication(): Promise<ReplicationReportDto> {
    const base = {
      instance: process.env.INSTANCE_ID ?? 'unknown',
      timestamp: new Date().toISOString(),
      maxAllowedLagBytes: MAX_REPLICATION_LAG_BYTES,
    };
    try {
      const result = await withTimeout(
        this.database.getPool().query<ReplicationRow>(
          `SELECT application_name,
                  COALESCE(client_addr::text, '') AS client_addr,
                  state,
                  sync_state,
                  COALESCE(
                    GREATEST(0, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)),
                    0
                  )::bigint AS lag_bytes,
                  CASE
                    WHEN replay_lag IS NULL THEN NULL
                    ELSE GREATEST(
                      0,
                      FLOOR(EXTRACT(EPOCH FROM replay_lag) * 1000)
                    )::bigint
                  END AS replay_lag_ms
           FROM pg_stat_replication
           ORDER BY application_name`,
        ),
        CHECK_TIMEOUT_MS,
      );
      const replicas: ReplicaStatusDto[] = result.rows.map((row) => ({
        applicationName: row.application_name,
        clientAddr: row.client_addr ?? '',
        state: row.state,
        syncState: row.sync_state,
        lagBytes: Number(row.lag_bytes ?? 0),
        replayLagMs:
          row.replay_lag_ms === null || row.replay_lag_ms === undefined
            ? null
            : Number(row.replay_lag_ms),
      }));
      const streamingReplicas = replicas.filter(
        (replica) => replica.state === 'streaming',
      ).length;
      const maxLagBytes = replicas.reduce(
        (max, replica) => Math.max(max, replica.lagBytes),
        0,
      );
      const healthy =
        streamingReplicas > 0 && maxLagBytes <= MAX_REPLICATION_LAG_BYTES;
      return {
        ...base,
        status: healthy ? 'ok' : 'degraded',
        streamingReplicas,
        maxLagBytes,
        replicas,
        ...(healthy
          ? {}
          : {
              code:
                streamingReplicas === 0
                  ? 'NO_STREAMING_REPLICA'
                  : 'REPLICATION_LAGGING',
            }),
      };
    } catch {
      return {
        ...base,
        status: 'degraded',
        streamingReplicas: 0,
        maxLagBytes: 0,
        replicas: [],
        code: 'DATABASE_UNREACHABLE',
      };
    }
  }

  private async runCheck(
    action: () => Promise<void>,
    code: string,
  ): Promise<CheckResultDto> {
    const startedAt = Date.now();
    try {
      await withTimeout(action(), CHECK_TIMEOUT_MS);
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch {
      // Return a stable code, not the raw driver error, so hosts and
      // credentials are not exposed. The detail stays in server logs.
      return {
        status: 'down',
        latencyMs: Date.now() - startedAt,
        code,
      };
    }
  }
}
