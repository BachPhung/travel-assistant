import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

const instrument = () => ({
  record: mock.fn((_value: number, _attributes: Record<string, string>) => {}),
  add: mock.fn((_value: number, _attributes: Record<string, string>) => {}),
});
const m = {
  requestDuration: instrument(),
  timeToFirstToken: instrument(),
  docsRetrieved: instrument(),
  llmTokens: instrument(),
};

class FakeCallbackHandler {
  last_trace_id: string | undefined = undefined;
  constructor(readonly options: { userId: string; sessionId: string; tags: string[] }) {
    handlers.push(this);
  }
}
const handlers: FakeCallbackHandler[] = [];

mock.module('../telemetry.ts', { namedExports: { m, shutdownTelemetry: () => Promise.resolve() } });
mock.module('@langfuse/langchain', { namedExports: { CallbackHandler: FakeCallbackHandler } });

const { addUsage, startChatTrace } = await import('../chat-trace.ts');

const usage = (input: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
});

beforeEach(() => {
  handlers.length = 0;
  for (const i of Object.values(m)) {
    i.record.mock.resetCalls();
    i.add.mock.resetCalls();
  }
});

await test('usage summed from nothing equals the first part', () => {
  assert.deepEqual(addUsage(undefined, usage(10, 2)), usage(10, 2));
});

await test('usage accumulates across streamed parts', () => {
  assert.deepEqual(addUsage(addUsage(undefined, usage(10, 2)), usage(0, 40)), usage(10, 42));
});

await test('the request duration is recorded once with route and status, even if finished twice', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat' });
  trace.finish('ok');
  trace.finish('error');
  assert.equal(m.requestDuration.record.mock.callCount(), 1);
  const [seconds, attributes] = m.requestDuration.record.mock.calls[0]?.arguments ?? [];
  assert.equal(typeof seconds, 'number');
  assert.ok(Number(seconds) >= 0);
  assert.deepEqual(attributes, { route: '/chat', status: 'ok' });
});

await test('time to first token is recorded once per request', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat/stream' });
  trace.markFirstToken();
  trace.markFirstToken();
  assert.equal(m.timeToFirstToken.record.mock.callCount(), 1);
  assert.deepEqual(m.timeToFirstToken.record.mock.calls[0]?.arguments[1], {
    route: '/chat/stream',
  });
});

await test('an answer records the documents retrieved and the main model tokens', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat' });
  trace.recordAnswer({ docsCount: 4, usage: usage(120, 30) });
  assert.deepEqual(m.docsRetrieved.record.mock.calls[0]?.arguments, [4, { route: '/chat' }]);
  assert.deepEqual(
    m.llmTokens.add.mock.calls.map((c) => c.arguments),
    [
      [120, { model: 'main', direction: 'input' }],
      [30, { model: 'main', direction: 'output' }],
    ],
  );
});

await test('an answer without usage records zero tokens', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat' });
  trace.recordAnswer({ docsCount: 0 });
  assert.deepEqual(
    m.llmTokens.add.mock.calls.map((c) => c.arguments[0]),
    [0, 0],
  );
});

await test('/chat runs are named and tagged as chat', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat' });
  assert.equal(trace.runName, 'travel-chat');
  assert.deepEqual(handlers[0]?.options.tags, ['chat']);
  assert.equal(trace.callbacks.length, 1);
  assert.equal(trace.callbacks[0], handlers[0]);
});

await test('/chat/stream runs are named and tagged as a stream', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat/stream' });
  assert.equal(trace.runName, 'travel-chat-stream');
  assert.deepEqual(handlers[0]?.options.tags, ['chat', 'stream']);
});

await test('the trace belongs to the user, with the thread as its session', () => {
  startChatTrace({ userId: 'user-7', threadId: 'thread-3', route: '/chat' });
  assert.equal(handlers[0]?.options.userId, 'user-7');
  assert.equal(handlers[0]?.options.sessionId, 'thread-3');
});

await test('the trace id is read from the handler when asked, after the run set it', () => {
  const trace = startChatTrace({ userId: 'u1', threadId: 't1', route: '/chat' });
  const handler = handlers[0];
  assert.ok(handler);
  assert.equal(trace.traceId(), undefined);
  handler.last_trace_id = 'trace-abc';
  assert.equal(trace.traceId(), 'trace-abc');
});
