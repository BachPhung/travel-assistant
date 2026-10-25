import { Pool } from 'pg';
import { env } from './env.ts';

// Shared by every pool in the process (this one and the LangGraph store's)
export const POOL_TIMEOUTS = {
  connectionTimeoutMillis: 5_000, // waiting for a free connection or a new one
  statement_timeout: 15_000, // server cancels any single query running longer
  idleTimeoutMillis: 30_000,
};

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.PG_POOL_MAX,
  ...POOL_TIMEOUTS,
});
