import 'dotenv/config';
import { z } from 'zod';

const raw = z
  .object({
    DATABASE_URL: z.string().optional(), // local: set in .env
    PGHOST: z.string().optional(), // AWS: passed in by ECS
    PGPORT: z.string().default('5432'),
    PGUSER: z.string().optional(),
    PGPASSWORD: z.string().optional(), // AWS: from Secret Manager
    PGDATABASE: z.string().optional(),
    PORT: z.coerce.number().default(3000),
    ANTHROPIC_API_KEY: z.string().min(1),
    AUTH_ISSUER: z.url(),
    AUTH_CLIENT_ID: z.string().min(1),
    // Rate limit config
    DAILY_QUESTIONS_PER_USER: z.coerce.number().int().positive().default(20),
    DAILY_QUESTIONS_TOTAL: z.coerce.number().int().positive().default(500),
  })
  .parse(process.env);

function databaseUrl(): string {
  if (raw.DATABASE_URL) return raw.DATABASE_URL;
  if (!raw.PGHOST || !raw.PGUSER || !raw.PGDATABASE) {
    throw new Error('Set DATABASE_URL, or PGHOST + PGUSER + PGPASSWORD + PGDATABASE');
  }
  const password = encodeURIComponent(raw.PGPASSWORD ?? '');
  return `postgres://${raw.PGUSER}:${password}@${raw.PGHOST}:${raw.PGPORT}/${raw.PGDATABASE}?sslmode=verify-full`;
}

export const env = { ...raw, DATABASE_URL: databaseUrl() };
