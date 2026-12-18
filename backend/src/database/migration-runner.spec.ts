import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { MIGRATION_LOCK_ID, runMigrations } from './migration-runner';

interface RecordedQuery {
  text: string;
  values?: unknown[];
}

function makeClient(applied: string[] = [], failOn?: string) {
  const queries: RecordedQuery[] = [];
  const query = jest.fn(
    async (text: string, values?: unknown[]): Promise<{ rows: unknown[] }> => {
      queries.push({ text, values });
      if (text.includes('SELECT version FROM schema_migrations')) {
        return { rows: applied.map((version) => ({ version })) };
      }
      if (failOn && text.includes(failOn)) {
        throw new Error('syntax error at or near "BROKEN"');
      }
      return { rows: [] };
    },
  );
  const release = jest.fn();
  return { client: { query, release }, queries };
}

function asPool(client: ReturnType<typeof makeClient>['client']): Pool {
  return {
    connect: jest.fn().mockResolvedValue(client),
  } as unknown as Pool;
}

async function withMigrationsDir(
  files: Record<string, string>,
  work: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'lemonlink-migrations-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content, 'utf8');
    }
    await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('runMigrations', () => {
  it('applies pending migration files in order and records them', async () => {
    await withMigrationsDir(
      {
        '002_second.sql': 'CREATE TABLE second (id int);',
        '001_first.sql': 'CREATE TABLE first (id int);',
        'README.md': 'not a migration',
      },
      async (migrationsDir) => {
        const { client, queries } = makeClient();
        const result = await runMigrations(asPool(client), {
          migrationsDir,
        });

        expect(result.applied).toEqual(['001_first.sql', '002_second.sql']);
        expect(result.skipped).toEqual([]);

        const texts = queries.map((q) => q.text);
        expect(texts[0]).toContain('pg_advisory_lock');
        expect(
          texts.some((t) =>
            t.includes('CREATE TABLE IF NOT EXISTS schema_migrations'),
          ),
        ).toBe(true);

        const inserts = queries.filter((q) =>
          q.text.startsWith('INSERT INTO schema_migrations'),
        );
        expect(inserts.map((q) => q.values?.[0])).toEqual([
          '001_first.sql',
          '002_second.sql',
        ]);

        const starts = texts.filter((t) => t === 'BEGIN');
        const commits = texts.filter((t) => t === 'COMMIT');
        expect(starts).toHaveLength(2);
        expect(commits).toHaveLength(2);

        expect(queries.some((q) => q.text.includes('pg_advisory_unlock'))).toBe(
          true,
        );
        expect(client.release).toHaveBeenCalledTimes(1);
        expect(queries[0].values?.[0]).toBe(MIGRATION_LOCK_ID);
      },
    );
  });

  it('skips migrations that are already applied', async () => {
    await withMigrationsDir(
      {
        '001_first.sql': 'CREATE TABLE first (id int);',
        '002_second.sql': 'CREATE TABLE second (id int);',
      },
      async (migrationsDir) => {
        const { client, queries } = makeClient(['001_first.sql']);
        const result = await runMigrations(asPool(client), {
          migrationsDir,
        });

        expect(result.applied).toEqual(['002_second.sql']);
        expect(result.skipped).toEqual(['001_first.sql']);
        const inserts = queries.filter((q) =>
          q.text.startsWith('INSERT INTO schema_migrations'),
        );
        expect(inserts).toHaveLength(1);
        expect(queries.some((q) => q.text.includes('CREATE TABLE first'))).toBe(
          false,
        );
      },
    );
  });

  it('rolls back the failing migration and unlocks the client', async () => {
    await withMigrationsDir(
      {
        '001_first.sql': 'CREATE TABLE first (id int);',
        '002_broken.sql': 'BROKEN SQL',
      },
      async (migrationsDir) => {
        const { client, queries } = makeClient([], 'BROKEN SQL');
        await expect(
          runMigrations(asPool(client), { migrationsDir }),
        ).rejects.toThrow(/Migration 002_broken\.sql failed/);

        expect(queries.some((q) => q.text === 'ROLLBACK')).toBe(true);
        expect(queries.some((q) => q.text.includes('pg_advisory_unlock'))).toBe(
          true,
        );
        expect(client.release).toHaveBeenCalledTimes(1);

        const inserts = queries.filter((q) =>
          q.text.startsWith('INSERT INTO schema_migrations'),
        );
        expect(inserts.map((q) => q.values?.[0])).toEqual(['001_first.sql']);
      },
    );
  });

  it('releases the client when the database connection fails', async () => {
    const client = {
      query: jest.fn().mockRejectedValue(new Error('connection refused')),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn().mockResolvedValue(client),
    } as unknown as Pool;

    await expect(runMigrations(pool)).rejects.toThrow('connection refused');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
