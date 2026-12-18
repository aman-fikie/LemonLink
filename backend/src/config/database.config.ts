import type { PoolConfig } from 'pg';
import { EnvironmentVariables } from './env.validation';

/**
 * Build the pg pool options from a validated environment. Shared by the
 * application pool and the migration CLI.
 */
export function databaseConfigFromEnv(env: EnvironmentVariables): PoolConfig {
  return {
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    max: env.DB_POOL_MAX,
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: 30000,
    ssl: env.DB_SSL
      ? { rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED }
      : undefined,
  };
}
