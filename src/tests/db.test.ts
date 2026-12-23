import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.VOYAGE_API_KEY = 'test-key';
mock.module('dotenv/config', { namedExports: {} });
mock.module('../env.ts', {
  namedExports: { env: { DATABASE_URL: 'postgres://unused', PG_POOL_MAX: 4, PG_POOL_MAX_USES: 1 } },
});

const { pool } = await import('../db.ts');
const { getVectorStore, closeVectorStore } = await import('../vector-store.ts');

await test('losing an idle connection is logged and does not end the process', (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  pool.emit('error', new Error('terminating connection'), Object.create(null));
  assert.equal(log.mock.callCount(), 1);
});

await test('the pool takes its limits from the settings', () => {
  assert.equal(pool.options.max, 4);
  assert.equal(pool.options.maxUses, 1);
});

await test('the vector store holds no connection of its own', async (t) => {
  t.mock.method(pool, 'query', () => Promise.resolve({ rows: [] }));
  const connect = t.mock.method(pool, 'connect', () => Promise.reject(new Error('checked out')));
  const store = await getVectorStore();
  assert.equal(await getVectorStore(), store);
  assert.equal(connect.mock.callCount(), 0);
  await closeVectorStore();
});
