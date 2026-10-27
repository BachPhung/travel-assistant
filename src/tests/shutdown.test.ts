import { afterEach, mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { onShutdown } from '../shutdown.ts';

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;
const listenersBefore = new Map(SIGNALS.map((s) => [s, process.listeners(s)]));

class ProcessExit extends Error {}

afterEach(() => {
  for (const signal of SIGNALS) {
    const before = listenersBefore.get(signal) ?? [];
    for (const listener of process.listeners(signal)) {
      if (!before.includes(listener)) process.removeListener(signal, listener);
    }
  }
});

/** Fakes process.exit and the deadline timer; `exitThrows` models that a real exit never returns */
const setUp = (t: TestContext, cleanup: () => Promise<void>, exitThrows = false) => {
  const exits: unknown[] = [];
  t.mock.method(process, 'exit', (code?: number) => {
    exits.push(code);
    if (exitThrows) throw new ProcessExit();
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cleanupFn = mock.fn(cleanup);
  const log = { info: mock.fn((_msg: string) => {}), error: mock.fn((_msg: string) => {}) };
  onShutdown(cleanupFn, log);
  return { exits, cleanupFn, log };
};

const never = () => new Promise<void>(() => {});

await test('SIGTERM runs cleanup once, then exits 0', async (t) => {
  const { exits, cleanupFn } = setUp(t, () => Promise.resolve());
  process.emit('SIGTERM');
  await settle();
  assert.equal(cleanupFn.mock.callCount(), 1);
  assert.deepEqual(exits, [0]);
});

await test('SIGINT shuts down the same way as SIGTERM', async (t) => {
  const { exits, cleanupFn } = setUp(t, () => Promise.resolve());
  process.emit('SIGINT');
  await settle();
  assert.equal(cleanupFn.mock.callCount(), 1);
  assert.deepEqual(exits, [0]);
});

await test('a failed cleanup exits 1 and logs why', async (t) => {
  const { exits, log } = setUp(t, () => Promise.reject(new Error('pool would not close')));
  process.emit('SIGTERM');
  await settle();
  assert.deepEqual(exits, [1]);
  assert.ok(
    log.error.mock.calls.some((c) => c.arguments[0].includes('pool would not close')),
    'the failure reason is logged',
  );
});

await test('a second signal during cleanup exits 1 at once without running cleanup again', (t) => {
  const { exits, cleanupFn } = setUp(t, never, true);
  process.emit('SIGTERM');
  assert.deepEqual(exits, []);
  assert.throws(() => process.emit('SIGINT'), ProcessExit);
  assert.deepEqual(exits, [1]);
  assert.equal(cleanupFn.mock.callCount(), 1);
});

await test('a cleanup that never settles is abandoned with exit 1 after 25 seconds', (t) => {
  const { exits, log } = setUp(t, never);
  process.emit('SIGTERM');
  t.mock.timers.tick(24_999);
  assert.deepEqual(exits, []);
  t.mock.timers.tick(1);
  assert.deepEqual(exits, [1]);
  assert.equal(log.error.mock.callCount(), 1);
});
