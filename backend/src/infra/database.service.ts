import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

/**
 * PostgreSQL connection pool (primary). Feature modules use getPool() for
 * parameterized queries.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;

  constructor() {
    this.pool = new Pool({
      host: process.env.DB_HOST ?? 'localhost',
      port: Number(process.env.DB_PORT ?? 5432),
      user: process.env.DB_USER ?? 'lemonlink',
      password: process.env.DB_PASSWORD ?? 'lemonlink_dev',
      database: process.env.DB_NAME ?? 'lemonlink',
      max: Number(process.env.DB_POOL_MAX ?? 10),
      connectionTimeoutMillis: 2000,
      idleTimeoutMillis: 30000,
    });

    this.pool.on('error', (error: Error) => {
      this.logger.error(`Idle PostgreSQL client error: ${error.message}`);
    });
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  getPool(): Pool {
    return this.pool;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
