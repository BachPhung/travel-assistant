import 'dotenv/config';
import { z } from 'zod';

export const env = z
  .object({
    // Neon in production: its direct address, not the pooled one, which breaks the session locks of
    // migrations and ingest (src/migrate.ts, src/ingest.ts)
    DATABASE_URL: z.string().min(1),
    PORT: z.coerce.number().default(3000),
    ANTHROPIC_API_KEY: z.string().min(1),
    AUTH_ISSUER: z.url(),
    AUTH_CLIENT_ID: z.string().min(1),
    // Rate limit config
    DAILY_QUESTIONS_PER_USER: z.coerce.number().int().positive().default(20),
    DAILY_QUESTIONS_TOTAL: z.coerce.number().int().positive().default(100),

    // Pool connection
    PG_POOL_MAX: z.coerce.number().int().positive().default(8),
    PG_POOL_MAX_USES: z.coerce.number().int().positive().optional(), // unset: a connection is reused without limit
    RUN_MIGRATIONS_ON_START: z.stringbool().default(true), // off on Lambda: they run at deploy

    // Set in production: requests without it did not come through CloudFront (src/origin-guard.ts)
    ORIGIN_SECRET: z.string().min(32).optional(),
    TRUSTED_PROXY_HOPS: z.coerce.number().int().nonnegative().default(2),

    // Upper bound for one chat request (the whole graph run)
    CHAT_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
  })
  .parse(process.env);
