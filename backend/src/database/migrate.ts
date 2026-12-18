import 'dotenv/config';
import { Pool } from 'pg';
import { databaseConfigFromEnv } from '../config/database.config';
import { validateEnv } from '../config/env.validation';
import { runMigrations } from './migration-runner';

/**
 * CLI: npm run migrate
 * Reads backend/.env (when present) or the process environment, validates it,
 * and applies pending SQL files from backend/migrations.
 */
async function main(): Promise<void> {
  const env = validateEnv(process.env);
  const pool = new Pool(databaseConfigFromEnv(env));

  try {
    const result = await runMigrations(pool, {
      log: (message) => console.log(message),
    });
    console.log(
      `Migrations complete: ${result.applied.length} applied, ${result.skipped.length} already applied.`,
    );
    if (result.applied.length === 0 && result.skipped.length === 0) {
      console.log('No migration files found.');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `Migration failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
