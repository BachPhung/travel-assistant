import pg from 'pg';
import DBMigrate from 'db-migrate';
import { env } from './env.js';

// Any fixed number works; every process that migrates must use the same one
export const ADVISORY_LOCK_ID = 7_340_219_001;

const SSL_MODES_THAT_VERIFY = new Set(['verify-ca', 'verify-full']);

type ConnectionOptions = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: false | { rejectUnauthorized: boolean };
};

// db-migrate's pg driver takes discrete fields, not a URL, so split DATABASE_URL once here
export function connectionOptionsFrom(databaseUrl: string): ConnectionOptions {
  // Not new URL() alone: its error prints the whole address, password included
  const url = URL.parse(databaseUrl);
  if (!url) throw new Error('DATABASE_URL is not a valid URL');
  const sslMode = url.searchParams.get('sslmode');
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl:
      sslMode && sslMode !== 'disable'
        ? { rejectUnauthorized: SSL_MODES_THAT_VERIFY.has(sslMode) }
        : false,
  };
}

/**
 * Applies pending db-migrate migrations from ./migrations.
 * Safe to call from several processes at once: a Postgres advisory lock makes
 * concurrent callers wait, and the ones that get the lock later find nothing left to run.
 */
export async function runMigrations(): Promise<void> {
  const connection = connectionOptionsFrom(env.DATABASE_URL);
  const client = new pg.Client(connection);
  let locked = false;

  try {
    await client.connect();
    console.log('Migrations: obtaining lock');
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    locked = true;
    console.log('Migrations: lock obtained');

    const dbm = DBMigrate.getInstance(true, {
      config: { 'sql-file': true, dynamic: { driver: 'pg', ...connection } },
      env: 'dynamic',
    });
    await dbm.up();

    console.log('Migrations: applied');
  } catch (err) {
    console.error('Migrations: failed', err);
    throw err;
  } finally {
    if (locked) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]);
      } catch (unlockErr) {
        console.error('Migrations: failed to release advisory lock', unlockErr);
      }
    }
    // Closing the session also releases the lock if the unlock above failed
    await client.end().catch((endErr: unknown) => {
      console.error('Migrations: failed to close connection', endErr);
    });
  }
}
