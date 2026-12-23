import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { env } from '../env.ts';

type Env = typeof env;

// The developer's .env must not leak into these cases
mock.module('dotenv/config', { namedExports: {} });

const KEYS = [
  'DATABASE_URL',
  'PORT',
  'ANTHROPIC_API_KEY',
  'AUTH_ISSUER',
  'AUTH_CLIENT_ID',
  'DAILY_QUESTIONS_PER_USER',
  'DAILY_QUESTIONS_TOTAL',
  'PG_POOL_MAX',
  'PG_POOL_MAX_USES',
  'RUN_MIGRATIONS_ON_START',
  'ORIGIN_SECRET',
  'TRUSTED_PROXY_HOPS',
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

await test('startup fails without a database address', async () => {
  await assert.rejects(loadEnv(required), /DATABASE_URL/);
  await assert.rejects(loadEnv({ ...required, DATABASE_URL: '' }), /DATABASE_URL/);
});

await test('startup fails when the Anthropic key, issuer URL or client id is missing or malformed', async () => {
  const db = { DATABASE_URL: 'postgres://x' };
  const { ANTHROPIC_API_KEY: _key, ...withoutKey } = required;
  await assert.rejects(loadEnv({ ...withoutKey, ...db }));
  await assert.rejects(loadEnv({ ...required, ...db, ANTHROPIC_API_KEY: '' }));
  await assert.rejects(loadEnv({ ...required, ...db, AUTH_ISSUER: 'not a url' }));
  await assert.rejects(loadEnv({ ...required, ...db, AUTH_CLIENT_ID: '' }));
});

await test('defaults follow the specs: 20 questions per account, 100 in total, 90 s per answer', async () => {
  const env = await loadEnv({ ...required, DATABASE_URL: 'postgres://x' });
  assert.equal(env.DAILY_QUESTIONS_PER_USER, 20);
  assert.equal(env.DAILY_QUESTIONS_TOTAL, 100);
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

await test('the hosting settings default to local development and are read from strings', async () => {
  const base = { ...required, DATABASE_URL: 'postgres://x' };
  const local = await loadEnv(base);
  assert.equal(local.ORIGIN_SECRET, undefined);
  assert.equal(local.PG_POOL_MAX_USES, undefined);
  assert.equal(local.RUN_MIGRATIONS_ON_START, true);
  assert.equal(local.TRUSTED_PROXY_HOPS, 2);

  const hosted = await loadEnv({
    ...base,
    ORIGIN_SECRET: 's'.repeat(32),
    PG_POOL_MAX_USES: '1',
    RUN_MIGRATIONS_ON_START: 'false',
    TRUSTED_PROXY_HOPS: '1',
  });
  assert.equal(hosted.PG_POOL_MAX_USES, 1);
  assert.equal(hosted.RUN_MIGRATIONS_ON_START, false);
  assert.equal(hosted.TRUSTED_PROXY_HOPS, 1);
  await assert.rejects(loadEnv({ ...base, ORIGIN_SECRET: 'too short' }));
});
