import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Pool } from 'pg';

/** Fixed advisory lock id so only one migration run is active at a time. */
export const MIGRATION_LOCK_ID = 741852963;

/** Migration files are numbered SQL files, for example 001_auth_foundation.sql. */
export const MIGRATION_FILE_PATTERN = /^(\d{3})_[a-z0-9_]+\.sql$/;

// Works from both src/database (ts-node) and dist/database (compiled).
export const DEFAULT_MIGRATIONS_DIR = resolve(__dirname, '../../migrations');

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export interface RunMigrationsOptions {
  migrationsDir?: string;
  log?: (message: string) => void;
}

interface MigrationRow {
  version: string;
}

interface QueryResultLike<Row> {
  rows: Row[];
}

interface MigrationClient {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResultLike<Row>>;
  release(): void;
}

interface MigrationPool {
  connect(): Promise<MigrationClient>;
}

/**
 * Apply pending SQL migrations in file-name order.
 *
 * - Uses a PostgreSQL advisory lock so two instances cannot migrate at once.
 * - Tracks applied files in schema_migrations (version = file name).
 * - Runs each migration in its own transaction; a failure rolls back that file
 *   and stops the run.
 */
export async function runMigrations(
  pool: Pool | MigrationPool,
  options: RunMigrationsOptions = {},
): Promise<MigrationResult> {
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const log = options.log ?? (() => undefined);

  const entries = await readdir(migrationsDir);
  const files = entries
    .filter((name) => MIGRATION_FILE_PATTERN.test(name))
    .sort((a, b) => a.localeCompare(b));

  const client = await (pool as MigrationPool).connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`,
    );

    const appliedRows = await client.query<MigrationRow>(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    const alreadyApplied = new Set(appliedRows.rows.map((row) => row.version));

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const file of files) {
      if (alreadyApplied.has(file)) {
        skipped.push(file);
        continue;
      }

      const sql = await readFile(join(migrationsDir, file), 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1)',
          [file],
        );
        await client.query('COMMIT');
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // The transaction may already be aborted by a lost connection.
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Migration ${file} failed: ${reason}`, {
          cause: error,
        });
      }

      applied.push(file);
      log(`Applied migration ${file}`);
    }

    return { applied, skipped };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
    } catch {
      // Connection may be gone; the session lock ends with the connection.
    }
    client.release();
  }
}
