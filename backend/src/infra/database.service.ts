import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient } from 'pg';
import { databaseConfigFromEnv } from '../config/database.config';
import type { EnvironmentVariables } from '../config/env.validation';

/**
 * PostgreSQL connection pool (primary). Feature modules use getPool() for
 * parameterized queries and withTransaction() for multi-statement work.
 *
 * A failed connection at startup is logged as a warning, not a crash. The
 * health endpoint reports the database as down until it becomes reachable.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;

  constructor(configService: ConfigService) {
    const env: EnvironmentVariables = {
      NODE_ENV: configService.get<string>('NODE_ENV') ?? 'development',
      PORT: configService.get<number>('PORT') ?? 3000,
      INSTANCE_ID: configService.get<string>('INSTANCE_ID') ?? 'local-dev',
      DB_HOST: configService.get<string>('DB_HOST') ?? 'localhost',
      DB_PORT: configService.get<number>('DB_PORT') ?? 5432,
      DB_USER: configService.get<string>('DB_USER') ?? 'lemonlink',
      DB_PASSWORD: configService.get<string>('DB_PASSWORD') ?? '',
      DB_NAME: configService.get<string>('DB_NAME') ?? 'lemonlink',
      DB_POOL_MAX: configService.get<number>('DB_POOL_MAX') ?? 10,
      DB_CONNECTION_TIMEOUT_MS:
        configService.get<number>('DB_CONNECTION_TIMEOUT_MS') ?? 2000,
      DB_SSL: configService.get<boolean>('DB_SSL') ?? false,
      DB_SSL_REJECT_UNAUTHORIZED:
        configService.get<boolean>('DB_SSL_REJECT_UNAUTHORIZED') ?? true,
      REDIS_HOST: configService.get<string>('REDIS_HOST') ?? 'localhost',
      REDIS_PORT: configService.get<number>('REDIS_PORT') ?? 6379,
      REDIS_PASSWORD: configService.get<string>('REDIS_PASSWORD'),
      KAFKA_BROKERS:
        configService.get<string>('KAFKA_BROKERS') ?? 'localhost:9092',
      KAFKA_CLIENT_ID:
        configService.get<string>('KAFKA_CLIENT_ID') ?? 'lemonlink-api',
      CORS_ORIGINS: configService.get<string>('CORS_ORIGINS') ?? '*',
      JWT_ACCESS_SECRET: configService.get<string>('JWT_ACCESS_SECRET') ?? '',
      JWT_ACCESS_TTL_SECONDS:
        configService.get<number>('JWT_ACCESS_TTL_SECONDS') ?? 900,
      JWT_REFRESH_TTL_SECONDS:
        configService.get<number>('JWT_REFRESH_TTL_SECONDS') ?? 2592000,
      MEDIA_DIR: configService.get<string>('MEDIA_DIR') ?? 'uploads',
    };

    this.pool = new Pool(databaseConfigFromEnv(env));

    this.pool.on('error', (error: Error) => {
      this.logger.error(`Idle PostgreSQL client error: ${error.message}`);
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.ping();
      this.logger.log('PostgreSQL connection established');
    } catch (error) {
      this.logger.warn(
        `PostgreSQL is not reachable at startup: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  getPool(): Pool {
    return this.pool;
  }

  /**
   * Run work inside a single transaction. Commits on success and rolls back
   * on any error before rethrowing it.
   */
  async withTransaction<T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        this.logger.error(
          `PostgreSQL rollback failed: ${
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError)
          }`,
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
