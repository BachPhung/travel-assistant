import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { env } from '../env.ts';

type Env = typeof env;

// The developer's .env must not leak into these cases
mock.module('dotenv/config', { namedExports: {} });

const KEYS = [
  'DATABASE_URL',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PORT',
  'ANTHROPIC_API_KEY',
  'AUTH_ISSUER',
  'AUTH_CLIENT_ID',
  'DAILY_QUESTIONS_PER_USER',
  'DAILY_QUESTIONS_TOTAL',
  'PG_POOL_MAX',
  'CHAT_TIMEOUT_MS',
];

const required = {
  ANTHROPIC_API_KEY: 'sk-test',
  AUTH_ISSUER: 'https://cognito-idp.eu-north-1.amazonaws.com/pool',
  AUTH_CLIENT_ID: 'client-1',
};

function useOnly(vars: Record<string, string | undefined>) {
  for (const key of KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value !== undefined) process.env[key] = value;
  }
}

function isEnvModule(mod: unknown): mod is { env: Env } {
  return typeof mod === 'object' && mod !== null && 'env' in mod;
}

let importCount = 0;
// A new query string gives a fresh module instance, so each case parses process.env again
async function loadEnv(vars: Record<string, string>): Promise<Env> {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  useOnly(vars);
  importCount += 1;
  try {
    const mod: unknown = await import(`../env.ts?case=${importCount}`);
    assert.ok(isEnvModule(mod));
    return mod.env;
  } finally {
    useOnly(saved);
  }
}

await test('DATABASE_URL wins over the PG* parts', async () => {
  const env = await loadEnv({
    ...required,
    DATABASE_URL: 'postgres://local:pw@localhost:5432/travel',
    PGHOST: 'rds.example.com',
    PGUSER: 'app',
    PGDATABASE: 'travel',
  });
  assert.equal(env.DATABASE_URL, 'postgres://local:pw@localhost:5432/travel');
});

await test('the PG* parts build a URL with an encoded password and full TLS verification', async () => {
  const env = await loadEnv({
    ...required,
    PGHOST: 'rds.example.com',
    PGPORT: '6543',
    PGUSER: 'app',
    PGPASSWORD: 'p@ss/w:rd?#',
    PGDATABASE: 'travel',
  });
  assert.equal(
    env.DATABASE_URL,
    'postgres://app:p%40ss%2Fw%3Ard%3F%23@rds.example.com:6543/travel?sslmode=verify-full',
  );
});

await test('the PG* parts default to port 5432', async () => {
  const env = await loadEnv({ ...required, PGHOST: 'db', PGUSER: 'app', PGDATABASE: 'travel' });
  assert.equal(env.DATABASE_URL, 'postgres://app:@db:5432/travel?sslmode=verify-full');
});

await test('startup fails without a database location', async () => {
  await assert.rejects(loadEnv(required), /Set DATABASE_URL/);
  await assert.rejects(loadEnv({ ...required, PGHOST: 'db', PGUSER: 'app' }), /Set DATABASE_URL/);
});

await test('startup fails when the Anthropic key, issuer URL or client id is missing or malformed', async () => {
  const db = { DATABASE_URL: 'postgres://x' };
  const { ANTHROPIC_API_KEY: _key, ...withoutKey } = required;
  await assert.rejects(loadEnv({ ...withoutKey, ...db }));
  await assert.rejects(loadEnv({ ...required, ...db, ANTHROPIC_API_KEY: '' }));
  await assert.rejects(loadEnv({ ...required, ...db, AUTH_ISSUER: 'not a url' }));
  await assert.rejects(loadEnv({ ...required, ...db, AUTH_CLIENT_ID: '' }));
});

await test('defaults follow the specs: 20 questions per account, 500 in total, 90 s per answer', async () => {
  const env = await loadEnv({ ...required, DATABASE_URL: 'postgres://x' });
  assert.equal(env.DAILY_QUESTIONS_PER_USER, 20);
  assert.equal(env.DAILY_QUESTIONS_TOTAL, 500);
  assert.equal(env.CHAT_TIMEOUT_MS, 90_000);
});

await test('numeric settings are read from strings and must be positive whole numbers', async () => {
  const base = { ...required, DATABASE_URL: 'postgres://x' };
  const env = await loadEnv({ ...base, DAILY_QUESTIONS_PER_USER: '5', PORT: '8080' });
  assert.equal(env.DAILY_QUESTIONS_PER_USER, 5);
  assert.equal(env.PORT, 8080);
  await assert.rejects(loadEnv({ ...base, DAILY_QUESTIONS_TOTAL: '0' }));
  await assert.rejects(loadEnv({ ...base, DAILY_QUESTIONS_PER_USER: '2.5' }));
});
