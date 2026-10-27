import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { limitsPlugin } from '../rate-limits.ts';

const LIMIT_PER_MINUTE = 100;

async function buildApp() {
  const app = Fastify();
  // Stands in for authPlugin, registered first as in server.ts
  app.addHook('preHandler', (req, res, done) => {
    if (req.routeOptions.url !== '/health' && !req.headers.authorization) {
      void res.status(401).send({ error: 'unauthorized' });
      return;
    }
    done();
  });
  await limitsPlugin(app);
  app.get('/health', () => ({ ok: true }));
  app.get('/api/threads', () => []);
  return app;
}

function requestFrom(remoteAddress: string, headers: Record<string, string> = {}) {
  return { method: 'GET', url: '/api/threads', remoteAddress, headers } as const;
}

await test('the 101st request in a minute from one IP is refused, even without a token', async () => {
  const app = await buildApp();
  for (let i = 0; i < LIMIT_PER_MINUTE; i += 1) {
    const res = await app.inject(requestFrom('203.0.113.7'));
    assert.equal(res.statusCode, 401);
  }
  const limited = await app.inject(requestFrom('203.0.113.7'));
  assert.equal(limited.statusCode, 429);
  const withToken = await app.inject(requestFrom('203.0.113.7', { authorization: 'Bearer t' }));
  assert.equal(withToken.statusCode, 429);
  await app.close();
});

await test('requests within the limit reach the API', async () => {
  const app = await buildApp();
  for (let i = 0; i < LIMIT_PER_MINUTE; i += 1) {
    const res = await app.inject(requestFrom('203.0.113.8', { authorization: 'Bearer t' }));
    assert.equal(res.statusCode, 200);
  }
  await app.close();
});

await test('each IP has its own count', async () => {
  const app = await buildApp();
  for (let i = 0; i <= LIMIT_PER_MINUTE; i += 1) await app.inject(requestFrom('203.0.113.9'));
  assert.equal((await app.inject(requestFrom('203.0.113.9'))).statusCode, 429);
  const other = await app.inject(requestFrom('198.51.100.1', { authorization: 'Bearer t' }));
  assert.equal(other.statusCode, 200);
  await app.close();
});

await test('/health is never limited', async () => {
  const app = await buildApp();
  const health = { method: 'GET', url: '/health', remoteAddress: '203.0.113.10' } as const;
  for (let i = 0; i < LIMIT_PER_MINUTE * 2; i += 1) {
    assert.equal((await app.inject(health)).statusCode, 200);
  }
  for (let i = 0; i < LIMIT_PER_MINUTE; i += 1) {
    assert.equal((await app.inject(requestFrom('203.0.113.10'))).statusCode, 401);
  }
  assert.equal((await app.inject(requestFrom('203.0.113.10'))).statusCode, 429);
  assert.equal((await app.inject(health)).statusCode, 200);
  await app.close();
});
