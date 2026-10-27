import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

// rowCount 1 means the count was taken, 0 means the key was already at its limit
let rowCounts: number[] = [];
const query = mock.fn((_sql: string, _params: unknown[]) =>
  Promise.resolve({ rowCount: rowCounts.shift() ?? 1 }),
);

mock.module('../db.ts', { namedExports: { pool: { query }, POOL_TIMEOUTS: {} } });
mock.module('../env.ts', {
  namedExports: { env: { DAILY_QUESTIONS_PER_USER: 3, DAILY_QUESTIONS_TOTAL: 7 } },
});

const { consumeDailyQuestion, secondsUntilUtcMidnight } = await import('../quota.ts');

const paramsOf = (call: number) => query.mock.calls[call]?.arguments[1];

beforeEach(() => {
  rowCounts = [];
  query.mock.resetCalls();
});

await test('a question within both limits is counted for the user, then for the total', async () => {
  assert.equal(await consumeDailyQuestion('user-1'), 'ok');
  assert.equal(query.mock.callCount(), 2);
  assert.deepEqual(paramsOf(0), ['user-1', 3]);
  assert.deepEqual(paramsOf(1), ['*', 7]);
});

await test('a question refused by the user limit does not count towards the total', async () => {
  rowCounts = [0];
  assert.equal(await consumeDailyQuestion('user-1'), 'user_limit');
  assert.equal(query.mock.callCount(), 1);
  assert.deepEqual(paramsOf(0), ['user-1', 3]);
});

await test('a question refused by the total limit reports the global limit', async () => {
  rowCounts = [1, 0];
  assert.equal(await consumeDailyQuestion('user-1'), 'global_limit');
  assert.deepEqual(paramsOf(1), ['*', 7]);
});

await test('checking and counting are one statement that only increments below the limit', async () => {
  await consumeDailyQuestion('user-1');
  const sql = query.mock.calls[0]?.arguments[0];
  assert.ok(sql);
  assert.match(sql, /ON CONFLICT \(user_id, day\)/);
  assert.match(sql, /WHERE usage_daily\.questions < \$2/);
});

await test('Retry-After counts the seconds left until 00:00 UTC', () => {
  assert.equal(secondsUntilUtcMidnight(new Date('2026-10-27T12:00:00.000Z')), 43_200);
});

await test('a partial second before midnight rounds up to one second', () => {
  assert.equal(secondsUntilUtcMidnight(new Date('2026-10-27T23:59:59.500Z')), 1);
});

await test('exactly midnight waits for the next whole day', () => {
  assert.equal(secondsUntilUtcMidnight(new Date('2026-10-27T00:00:00.000Z')), 86_400);
});

await test('the reset time is UTC midnight whatever offset the time was given in', () => {
  // 23:00 at +02:00 is 21:00 UTC: three hours left, not one
  assert.equal(secondsUntilUtcMidnight(new Date('2026-10-27T23:00:00+02:00')), 10_800);
});
