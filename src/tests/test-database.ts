// For *.dbtest.ts: a real Postgres that may be emptied. Nothing here loads the settings or connects
// before the database name has passed the guard.
import pg from 'pg';

/** The database name, if tests may destroy what is in it */
export function assertTestDatabaseUrl(databaseUrl: string | undefined): string {
  const url = URL.parse(databaseUrl ?? '');
  // Only this form: pg reads others differently, e.g. the database of a socket: address from ?db
  const isPostgresUrl = url?.protocol === 'postgres:' || url?.protocol === 'postgresql:';
  const name = url && isPostgresUrl ? decodeURIComponent(url.pathname.slice(1)) : '';
  // The name only: the address holds the password
  if (!name.endsWith('_test')) {
    throw new Error(`database tests need a database whose name ends in _test, not "${name}"`);
  }
  return name;
}

async function createIfMissing(databaseUrl: string, name: string) {
  const server = new URL(databaseUrl);
  server.pathname = '/postgres';
  const client = new pg.Client({ connectionString: server.href });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount === 0) await client.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }
}

export async function prepareTestDatabase() {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  await createIfMissing(databaseUrl, assertTestDatabaseUrl(databaseUrl));
  const { runMigrations } = await import('../migrate.ts');
  await runMigrations();
}

/** Empties the catalog. The cities stay: a migration seeds them. */
export async function resetCatalog() {
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  const { pool } = await import('../db.ts');
  await pool.query(
    'TRUNCATE restaurant_links, restaurants, moderation_decisions RESTART IDENTITY CASCADE',
  );
}
