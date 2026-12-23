import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import {
  CHAT_TIMEOUT_MS,
  SECONDS_TO_MIDNIGHT,
  TRACE_ID,
  buildApp,
  fakes,
  finishedStatuses,
  guide,
  resetFakes,
  timeoutError,
  untilAborted,
} from './support/chat-app.ts';

const app = await buildApp();
beforeEach(resetFakes);

const ask = (payload: unknown, user?: string) =>
  app.inject({
    method: 'POST',
    url: '/chat',
    payload: JSON.stringify(payload),
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
  });

const answering = (text: string, docs: unknown[] = []) =>
  fakes.graph.invoke.mock.mockImplementation(() =>
    Promise.resolve({ messages: [new HumanMessage('q'), new AIMessage(text)], docs }),
  );

const lastInvokeConfig = () => {
  const call = fakes.graph.invoke.mock.calls.at(-1);
  assert.ok(call);
  return call.arguments[1];
};

await test('a question of 1 to 2000 characters with a 1 to 100 character thread id is answered', async () => {
  answering('Fine.');
  assert.equal(
    (await ask({ threadId: 't'.repeat(100), message: 'q'.repeat(2000) })).statusCode,
    200,
  );
  assert.equal((await ask({ threadId: 't', message: 'q' })).statusCode, 200);
});

await test('a malformed question is refused with 400 before it counts or reaches the graph', async () => {
  const bad = [
    { threadId: 't1', message: '' },
    { threadId: 't1', message: 'q'.repeat(2001) },
    { threadId: '', message: 'Hi' },
    { threadId: 't'.repeat(101), message: 'Hi' },
    { message: 'Hi' },
    { threadId: 't1' },
  ];
  for (const body of bad) {
    const res = await ask(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.json<{ error: string }>().error, 'Validation error');
  }
  assert.equal(fakes.consumeDailyQuestion.mock.callCount(), 0);
  assert.equal(fakes.graph.invoke.mock.callCount(), 0);
});

await test('the account limit refuses with 429, Retry-After until midnight UTC and its message', async () => {
  fakes.consumeDailyQuestion.mock.mockImplementation(() => Promise.resolve('user_limit'));
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['retry-after'], String(SECONDS_TO_MIDNIGHT));
  assert.deepEqual(res.json(), {
    error: 'user_limit',
    message: "You have reached today's question limit. It resets at 00:00 UTC.",
  });
  assert.equal(fakes.graph.invoke.mock.callCount(), 0);
});

await test('the total limit refuses with 429, Retry-After until midnight UTC and its message', async () => {
  fakes.consumeDailyQuestion.mock.mockImplementation(() => Promise.resolve('global_limit'));
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['retry-after'], String(SECONDS_TO_MIDNIGHT));
  assert.deepEqual(res.json(), {
    error: 'global_limit',
    message: 'The assistant is busy today. Please try again tomorrow.',
  });
  assert.equal(fakes.graph.invoke.mock.callCount(), 0);
});

await test('the quota is counted for the asking account', async () => {
  answering('Fine.');
  await ask({ threadId: 't1', message: 'Hi' }, 'user-b');
  assert.deepEqual(fakes.consumeDailyQuestion.mock.calls[0]?.arguments, ['user-b']);
});

await test('the thread is recorded with its question before the graph answers', async () => {
  let recordedBeforeAnswer = false;
  fakes.graph.invoke.mock.mockImplementation(() => {
    recordedBeforeAnswer = fakes.touchThread.mock.callCount() === 1;
    return Promise.resolve({ messages: [new AIMessage('Fine.')], docs: [] });
  });
  await ask({ threadId: 't1', message: 'Phở ở đâu ngon?' });
  assert.ok(recordedBeforeAnswer);
  assert.deepEqual(fakes.touchThread.mock.calls[0]?.arguments, ['user-a', 't1', 'Phở ở đâu ngon?']);
});

await test('a failure to record the thread does not stop the answer', async () => {
  fakes.touchThread.mock.mockImplementation(() => Promise.reject(new Error('db down')));
  answering('Still answered.');
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json<{ answer: string }>().answer, 'Still answered.');
});

await test('the question reaches the graph under the account-namespaced checkpoint', async () => {
  answering('Fine.');
  await ask({ threadId: 'shared-id', message: 'Hi' }, 'user-a');
  const first = lastInvokeConfig();
  await ask({ threadId: 'shared-id', message: 'Hi' }, 'user-b');
  const second = lastInvokeConfig();

  assert.deepEqual(first.configurable, { thread_id: 'user-a:shared-id', user_id: 'user-a' });
  assert.deepEqual(second.configurable, { thread_id: 'user-b:shared-id', user_id: 'user-b' });
  const input = fakes.graph.invoke.mock.calls[0]?.arguments[0];
  assert.ok(input);
  assert.equal(input.messages.length, 1);
  assert.ok(HumanMessage.isInstance(input.messages[0]));
  assert.equal(input.messages[0].text, 'Hi');
});

await test('an answer that runs past the time limit is stopped and answered 504', async () => {
  fakes.graph.invoke.mock.mockImplementation((_input, config) => untilAborted(config));
  const started = performance.now();
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 504);
  assert.ok(performance.now() - started >= CHAT_TIMEOUT_MS - 50);
  assert.equal(lastInvokeConfig().signal?.aborted, true);
});

await test('the answer comes without image markers, with its distinct guide keys and trace id', async () => {
  answering('Hồ Gươm [vietnam_hanoi.md].\n\n[image:7]\n\nĐẹp lắm.', [
    guide('vietnam_hanoi.md'),
    guide('vietnam_hue.md'),
    guide('vietnam_hanoi.md'),
    guide(undefined),
  ]);
  const res = await ask({ threadId: 't1', message: 'Hồ Gươm?' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), {
    answer: 'Hồ Gươm [vietnam_hanoi.md].\n\nĐẹp lắm.',
    sources: ['vietnam_hanoi.md', 'vietnam_hue.md'],
    traceId: TRACE_ID,
  });
  assert.deepEqual(finishedStatuses(), ['ok']);
});

await test('a timeout answers 504 with the timeout message', async () => {
  fakes.graph.invoke.mock.mockImplementation(() => Promise.reject(timeoutError()));
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 504);
  assert.deepEqual(res.json(), {
    error: 'timeout',
    message: 'This is taking too long, please try again',
  });
  assert.deepEqual(finishedStatuses(), ['timeout']);
});

await test('any other failure answers 500 without its details', async () => {
  fakes.graph.invoke.mock.mockImplementation(() =>
    Promise.reject(new Error('secret connection string')),
  );
  const res = await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'Internal server error' });
  assert.deepEqual(finishedStatuses(), ['error']);
});

const rate = (payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/feedback',
    payload: JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });

await test('a thumbs up is stored on the trace and counted as up', async () => {
  const res = await rate({ traceId: 'trace-9', value: 1, comment: 'Useful' });
  assert.equal(res.statusCode, 204);
  assert.deepEqual(fakes.scoreCreate.mock.calls[0]?.arguments, [
    { traceId: 'trace-9', name: 'user_feedback', value: 1, comment: 'Useful' },
  ]);
  assert.deepEqual(fakes.metrics.feedback.add.mock.calls[0]?.arguments, [1, { value: 'up' }]);
});

await test('a thumbs down without a comment is stored and counted as down', async () => {
  const res = await rate({ traceId: 'trace-9', value: 0 });
  assert.equal(res.statusCode, 204);
  assert.deepEqual(fakes.scoreCreate.mock.calls[0]?.arguments, [
    { traceId: 'trace-9', name: 'user_feedback', value: 0, comment: undefined },
  ]);
  assert.deepEqual(fakes.metrics.feedback.add.mock.calls[0]?.arguments, [1, { value: 'down' }]);
});

await test('a comment may be up to 1000 characters', async () => {
  assert.equal((await rate({ traceId: 't', value: 1, comment: 'c'.repeat(1000) })).statusCode, 204);
});

await test('a rating other than 0 or 1, a longer comment or no trace id is refused with 400', async () => {
  const bad = [
    { traceId: 't', value: 2 },
    { traceId: 't', value: '1' },
    { traceId: 't', value: 1, comment: 'c'.repeat(1001) },
    { value: 1 },
  ];
  for (const body of bad) {
    assert.equal((await rate(body)).statusCode, 400, JSON.stringify(body));
  }
  assert.equal(fakes.scoreCreate.mock.callCount(), 0);
  assert.equal(fakes.metrics.feedback.add.mock.callCount(), 0);
});

await test('traces and queued ratings are sent before a response ends, timeouts included', async () => {
  let flushed = false;
  fakes.flushTelemetry.mock.mockImplementation(async (alsoFlush) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    await alsoFlush();
    flushed = true;
  });

  answering('Fine.');
  await ask({ threadId: 't1', message: 'Hi' });
  assert.equal(flushed, true);

  flushed = false;
  fakes.graph.invoke.mock.mockImplementation(() => Promise.reject(timeoutError()));
  assert.equal((await ask({ threadId: 't1', message: 'Hi' })).statusCode, 504);
  assert.equal(flushed, true);

  flushed = false;
  fakes.langfuseFlush.mock.resetCalls();
  const rated = await app.inject({
    method: 'POST',
    url: '/feedback',
    payload: { traceId: TRACE_ID, value: 1 },
  });
  assert.equal(rated.statusCode, 204);
  assert.equal(flushed, true);
  assert.equal(fakes.langfuseFlush.mock.callCount(), 1);
});

await test('closing the app closes the graph and sends the queued ratings', async () => {
  const other = await buildApp();
  await other.close();
  assert.equal(fakes.closeGraph.mock.callCount(), 1);
  assert.equal(fakes.langfuseFlush.mock.callCount(), 1);
});

// Not in `after`: a top-level `after` runs as soon as the first awaited test ends
await app.close();
