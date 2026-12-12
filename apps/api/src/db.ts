import { Pool, types } from 'pg';
import type { PoolClient } from 'pg';

// PostgreSQL DATE is a calendar value, not a browser-local timestamp.
types.setTypeParser(types.builtins.DATE, (value: string) => value);

export function createDatabase(connectionString: string) {
  return new Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 30_000,
  });
}

export async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  let damaged = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      damaged = true;
    }
    throw error;
  } finally {
    client.release(damaged);
  }
}
