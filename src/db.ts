import { Pool } from 'pg';
import { env } from './env.ts';

// Shared by every pool in the process (this one and the LangGraph store's)
export const POOL_TIMEOUTS = {
  connectionTimeoutMillis: 5_000, // waiting for a free connection or a new one
  statement_timeout: 15_000, // server cancels any single query running longer
  idleTimeoutMillis: 30_000,
  // Client-side limit, for a connection that died silently: the server can't cancel on it
  query_timeout: 20_000,
};

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.PG_POOL_MAX,
  maxUses: env.PG_POOL_MAX_USES,
  ...POOL_TIMEOUTS,
});

// An idle connection can drop at any time (the database suspends or restarts). The pool replaces it;
// without a listener the event would end the process.
pool.on('error', (err) => {
  // The message only: the error also carries the whole client
  console.error('idle database connection lost:', err.message);
});
