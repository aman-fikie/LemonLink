import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

/** A connection pool or an open transaction client. */
export type DbClient = Pool | PoolClient;

/** Run one parameterized query on a pool or a transaction client. */
export function runQuery<T extends QueryResultRow>(
  client: DbClient,
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return (client as PoolClient).query<T>(text, values);
}
