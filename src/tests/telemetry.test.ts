import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

// Nothing real is sent: the developer's keys stay out, and nothing listens on port 9
mock.module('dotenv/config', { namedExports: {} });
mock.method(console, 'error', () => undefined);
for (const key of Object.keys(process.env))
  if (key.startsWith('LANGFUSE_')) delete process.env[key];
process.env.OTEL_COLLECTOR_URL = 'http://127.0.0.1:9';

type Flush = (alsoFlush: () => Promise<unknown>) => Promise<void>;
const hasFlush = (mod: unknown): mod is { flushTelemetry: Flush } =>
  typeof mod === 'object' && mod !== null && 'flushTelemetry' in mod;

/** telemetry.ts as it loads with this function name: Lambda sets one, nothing else does */
async function loadFlush(functionName: string | undefined): Promise<Flush> {
  if (functionName === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  else process.env.AWS_LAMBDA_FUNCTION_NAME = functionName;
  const mod: unknown = await import(`../telemetry.ts?function=${functionName ?? 'none'}`);
  assert.ok(hasFlush(mod));
  return mod.flushTelemetry;
}

await test('on Lambda telemetry is sent before the response ends', async () => {
  const flushTelemetry = await loadFlush('travel-api');
  const flushScores = mock.fn(() => Promise.resolve());
  await flushTelemetry(flushScores);
  assert.equal(flushScores.mock.callCount(), 1);
});

await test('anywhere else a response never waits for telemetry', async () => {
  const flushTelemetry = await loadFlush(undefined);
  const flushScores = mock.fn(() => Promise.resolve());
  await flushTelemetry(flushScores);
  assert.equal(flushScores.mock.callCount(), 0);
});
