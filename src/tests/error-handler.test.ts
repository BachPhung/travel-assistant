import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { errorHandler } from '../error-handler.ts';
import { limitsPlugin } from '../rate-limits.ts';

async function buildApp() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  await limitsPlugin(app);
  app.post('/echo', (req) => req.body);
  app.get('/fails', () => {
    throw new Error('the password is hunter2');
  });
  app.get('/upstream', () => {
    throw Object.assign(new Error('invalid Voyage API key'), { statusCode: 401 });
  });
  return app;
}

await test('a request past the rate limit is answered 429 with the time to wait', async () => {
  const app = await buildApp();
  for (let i = 0; i < 100; i += 1) await app.inject({ method: 'POST', url: '/echo', payload: {} });
  const res = await app.inject({ method: 'POST', url: '/echo', payload: {} });
  assert.equal(res.statusCode, 429);
  assert.deepEqual(res.json(), { error: 'Too Many Requests' });
  assert.ok(Number(res.headers['retry-after']) > 0);
  await app.close();
});

await test('a body that is not JSON is the client’s mistake', async () => {
  const app = await buildApp();
  const res = await app.inject({
    method: 'POST',
    url: '/echo',
    headers: { 'content-type': 'application/json' },
    payload: '{',
  });
  assert.equal(res.statusCode, 400);
  await app.close();
});

await test('our own failure is a 500 that tells the client nothing about it', async () => {
  const app = await buildApp();
  const res = await app.inject({ method: 'GET', url: '/fails' });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'Internal server error' });
  await app.close();
});

await test('a 4xx from a service we call is our failure, not the client’s', async () => {
  const app = await buildApp();
  const res = await app.inject({ method: 'GET', url: '/upstream' });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'Internal server error' });
  await app.close();
});
