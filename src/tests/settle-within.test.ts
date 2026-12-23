import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleWithin } from '../settle-within.ts';

await test('it waits for every task', async () => {
  const done: string[] = [];
  await settleWithin(1000, [
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      done.push('slow');
    },
    () => Promise.resolve(done.push('fast')),
  ]);
  assert.deepEqual(done, ['fast', 'slow']);
});

await test('a task that hangs is given up on at the limit', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  await settleWithin(20, [() => new Promise(() => undefined)]);
  assert.match(String(log.mock.calls[0]?.arguments[0]), /longer than 20ms/);
});

await test('failures are logged, not thrown, and do not stop the others', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  let ran = false;
  await settleWithin(1000, [
    () => Promise.reject(new Error('rejected')),
    () => {
      throw new Error('thrown');
    },
    () => Promise.resolve((ran = true)),
  ]);
  assert.equal(log.mock.callCount(), 2);
  assert.equal(ran, true);
});
