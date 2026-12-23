import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { limitsPlugin } from '../rate-limits.ts';
import { ORIGIN_SECRET_HEADER, originGuard } from '../origin-guard.ts';

const SECRET = 'a'.repeat(32);

async function buildApp(secret: string | undefined) {
  const app = Fastify();
  originGuard(app, secret);
  await limitsPlugin(app);
  app.get('/api/threads', () => []);
  return app;
}
const request = (headers: Record<string, string> = {}) =>
  ({ method: 'GET', url: '/api/threads', headers }) as const;

await test('only a request carrying the secret of the delivery network reaches the API', async () => {
  const app = await buildApp(SECRET);
  assert.equal((await app.inject(request())).statusCode, 403);
  assert.equal((await app.inject(request({ [ORIGIN_SECRET_HEADER]: 'wrong' }))).statusCode, 403);
  assert.equal((await app.inject(request({ [ORIGIN_SECRET_HEADER]: SECRET }))).statusCode, 200);
  await app.close();
});

await test('a refused request does not count towards the rate limit', async () => {
  const app = await buildApp(SECRET);
  for (let i = 0; i < 150; i += 1) {
    assert.equal((await app.inject(request())).statusCode, 403);
  }
  assert.equal((await app.inject(request({ [ORIGIN_SECRET_HEADER]: SECRET }))).statusCode, 200);
  await app.close();
});

await test('without a secret (local development) every request passes', async () => {
  const app = await buildApp(undefined);
  assert.equal((await app.inject(request())).statusCode, 200);
  await app.close();
});
