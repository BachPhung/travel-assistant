import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { SSMClient } from '@aws-sdk/client-ssm';

// If lambda-boot.ts loaded env.ts, the developer's .env must not hide it
mock.module('dotenv/config', { namedExports: {} });
const REQUIRED_BY_ENV = ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'AUTH_ISSUER', 'AUTH_CLIENT_ID'];
for (const key of [...REQUIRED_BY_ENV, 'ORIGIN_SECRET']) delete process.env[key];

const { boot, loadSecrets } = await import('../lambda-boot.ts'); // throws here if it needs env.ts

const secrets = {
  DATABASE_URL: 'postgres://secret-db',
  ANTHROPIC_API_KEY: 'secret-anthropic',
  VOYAGE_API_KEY: 'secret-voyage',
  LANGFUSE_PUBLIC_KEY: 'secret-public',
  LANGFUSE_SECRET_KEY: 'secret-secret',
  OTEL_COLLECTOR_URL: 'https://otlp.example.com',
  OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=secret-header',
};

/** SSM answering with these pages, one per call */
function ssmWith(...pages: Record<string, string>[]) {
  const client = new SSMClient({ region: 'eu-north-1' });
  let call = 0;
  const send = mock.method(client, 'send', () => {
    const page = pages[call] ?? {};
    call += 1;
    return Promise.resolve({
      Parameters: Object.entries(page).map(([k, Value]) => ({ Name: `/travel/api/${k}`, Value })),
      NextToken: call < pages.length ? `page-${call}` : undefined,
    });
  });
  return { client, send };
}

await test('secrets are collected over every page', async () => {
  const { DATABASE_URL, ...rest } = secrets;
  const { client, send } = ssmWith({ DATABASE_URL }, rest);
  assert.deepEqual(await loadSecrets(client, '/travel/api'), secrets);
  assert.equal(send.mock.callCount(), 2);
});

await test('a missing secret is named, and no value appears in the error', async () => {
  const { VOYAGE_API_KEY: _voyage, ...rest } = secrets;
  await assert.rejects(loadSecrets(ssmWith(rest).client, '/travel/api'), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /VOYAGE_API_KEY/);
    assert.doesNotMatch(err.message, /secret-/);
    return true;
  });
});

await test('the server never starts without the origin secret', async () => {
  const start = mock.fn(() => Promise.resolve());
  await assert.rejects(
    boot(() => Promise.resolve(secrets), start),
    /ORIGIN_SECRET/,
  );
  assert.equal(start.mock.callCount(), 0);
});

await test('the secrets are in the environment before the server loads', async () => {
  process.env.ORIGIN_SECRET = 'x'.repeat(32);
  let seen: string | undefined;
  await boot(
    () => Promise.resolve(secrets),
    () => Promise.resolve((seen = process.env.DATABASE_URL)),
  );
  assert.equal(seen, secrets.DATABASE_URL);
});
