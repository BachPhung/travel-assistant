import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AIMessage, AIMessageChunk, ToolMessageChunk } from '@langchain/core/messages';
import type { BaseMessageChunk } from '@langchain/core/messages';
import {
  SECONDS_TO_MIDNIGHT,
  TRACE_ID,
  buildApp,
  fakes,
  finishedStatuses,
  guide,
  parseSse,
  resetFakes,
  streamOf,
  timeoutError,
  untilAborted,
  type GraphConfig,
  type StreamPart,
} from './support/chat-app.ts';

const app = await buildApp();
beforeEach(resetFakes);

const askStream = (payload: unknown, user?: string) =>
  app.inject({
    method: 'POST',
    url: '/chat/stream',
    payload: JSON.stringify(payload),
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
  });

const eventsOf = async (payload: unknown = { threadId: 't1', message: 'Hồ Gươm?' }) =>
  parseSse((await askStream(payload)).body);

const streaming = (parts: StreamPart[], failure?: Error) =>
  fakes.graph.stream.mock.mockImplementation(() => Promise.resolve(streamOf(parts, failure)));

const update = (node: string, value: unknown = {}): StreamPart => ['updates', { [node]: value }];
const fromNode = (node: string, chunk: BaseMessageChunk, round = 'answer_round:0'): StreamPart => [
  'messages',
  [chunk, { langgraph_node: node, tags: ['seq:step:1', round] }],
];
const written = (text: string, round?: string) =>
  fromNode('generate', new AIMessageChunk(text), round);
const weatherCall = (round?: string, args = '') =>
  fromNode(
    'generate',
    new AIMessageChunk({
      content: '',
      tool_call_chunks: [{ name: 'get_weather_forecast', args, index: 0, type: 'tool_call_chunk' }],
    }),
    round,
  );

const status = (code: string, label: string): StreamPart => ['status', { code, label }];
const token = (text: string): StreamPart => ['token', { text }];
const tokensOf = (events: StreamPart[]) => events.filter(([e]) => e === 'token');

/** Exactly one of done/error, and it is the last event */
function assertEndsWith(events: StreamPart[], last: 'done' | 'error') {
  assert.deepEqual(
    events.filter(([e]) => e === 'done' || e === 'error').map(([e]) => e),
    [last],
  );
  assert.equal(events.at(-1)?.[0], last);
}

const hanoi = guide('vietnam_hanoi.md', 'Hồ Gươm.\n\n[image:7]');
const photo = { id: 7, alt: 'Hồ Gươm' };

await test('the stream is served as uncached, unbuffered server-sent events', async () => {
  const res = await askStream({ threadId: 't1', message: 'Hi' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-cache, no-transform');
  assert.equal(res.headers['x-accel-buffering'], 'no');
});

await test('an answer streams progress, the images, the text, then the sources and trace id', async () => {
  fakes.allowlistFor.mock.mockImplementation(() => Promise.resolve([photo]));
  const graded = [hanoi, guide('vietnam_hue.md'), guide('vietnam_hanoi.md')];
  streaming([
    update('rewrite_query', { query: 'Hồ Gươm Hà Nội' }),
    update('retrieve', { docs: graded }),
    update('grade', { docs: graded }),
    written('Hồ Gươm '),
    written('[vietnam_hanoi.md].'),
    update('generate', { messages: [new AIMessage('Hồ Gươm [vietnam_hanoi.md].')] }),
  ]);

  assert.deepEqual(await eventsOf(), [
    status('reading_question', 'Reading your question...'),
    status('searching_guides', 'Searching the travel guides…'),
    status('picking_passages', 'Picking the relevant passages…'),
    ['images', { images: [photo] }],
    status('writing_answer', 'Writing the answer…'),
    token('Hồ Gươm '),
    token('[vietnam_hanoi.md].'),
    ['done', { sources: ['vietnam_hanoi.md', 'vietnam_hue.md'], traceId: TRACE_ID }],
  ]);
  assert.deepEqual(fakes.allowlistFor.mock.calls[0]?.arguments, [graded]);
  assert.deepEqual(finishedStatuses(), ['ok']);
});

await test('when grading keeps no passage the label says no guide matches yet', async () => {
  streaming([update('rewrite_query'), update('retrieve'), update('grade', { docs: [] })]);
  const events = await eventsOf();
  assert.deepEqual(events.slice(3), [
    ['images', { images: [] }],
    status('no_matching_guides', 'No matching guides yet…'),
    ['done', { sources: [], traceId: TRACE_ID }],
  ]);
});

await test('when the images cannot be loaded the answer still streams, without images', async () => {
  fakes.allowlistFor.mock.mockImplementation(() => Promise.reject(new Error('db down')));
  streaming([update('grade', { docs: [hanoi] }), written('Hồ Gươm.')]);
  const events = await eventsOf();
  assert.deepEqual(events.slice(1), [
    ['images', { images: [] }],
    status('writing_answer', 'Writing the answer…'),
    token('Hồ Gươm.'),
    ['done', { sources: ['vietnam_hanoi.md'], traceId: TRACE_ID }],
  ]);
});

await test('only the answer step streams text, and tool results never do', async () => {
  streaming([
    fromNode('rewrite_query', new AIMessageChunk('Hanoi weather December')),
    fromNode('grade', new AIMessageChunk('[0, 2]')),
    fromNode('generate', new ToolMessageChunk({ content: '{"tempC": 21}', tool_call_id: 'c1' })),
    written('Ấm áp.'),
  ]);
  assert.deepEqual(tokensOf(await eventsOf()), [token('Ấm áp.')]);
});

await test('text written before a weather call is withdrawn, and the next reply streams', async () => {
  streaming([
    update('grade', { docs: [hanoi] }),
    written('Let me check ', 'answer_round:0'),
    weatherCall('answer_round:0'),
    weatherCall('answer_round:0', '{"city": "Hanoi"}'),
    written('the weather.', 'answer_round:0'),
    written('Sunny, 24°C.', 'answer_round:1'),
  ]);
  const events = await eventsOf();
  assert.deepEqual(events.slice(3), [
    token('Let me check '),
    ['reset', {}],
    status('checking_weather', 'Checking the weather…'),
    token('Sunny, 24°C.'),
    ['done', { sources: ['vietnam_hanoi.md'], traceId: TRACE_ID }],
  ]);
});

await test('a weather call before any text withdraws nothing', async () => {
  streaming([weatherCall('answer_round:0'), written('Sunny.', 'answer_round:1')]);
  const events = await eventsOf();
  assert.deepEqual(events.slice(1, -1), [
    status('checking_weather', 'Checking the weather…'),
    token('Sunny.'),
  ]);
});

await test('a timeout ends the stream with the timeout message instead of done', async () => {
  streaming([update('rewrite_query'), written('Hồ ')], timeoutError());
  const events = await eventsOf();
  assertEndsWith(events, 'error');
  assert.deepEqual(events.at(-1), [
    'error',
    { code: 'timeout', message: 'This is taking too long, please try again' },
  ]);
  assert.deepEqual(finishedStatuses(), ['timeout']);
});

await test('an answer that runs past the time limit is stopped with the timeout message', async () => {
  fakes.graph.stream.mock.mockImplementation((_input, config) =>
    Promise.resolve(waitForAbort(config)),
  );
  const events = await eventsOf();
  assertEndsWith(events, 'error');
  assert.deepEqual(events.at(-1), [
    'error',
    { code: 'timeout', message: 'This is taking too long, please try again' },
  ]);
});

async function* waitForAbort(config: GraphConfig): AsyncGenerator<StreamPart> {
  yield update('rewrite_query');
  await untilAborted(config);
}

await test('any other failure ends the stream with a generic message instead of done', async () => {
  streaming([update('rewrite_query'), written('Hồ ')], new Error('secret connection string'));
  const events = await eventsOf();
  assertEndsWith(events, 'error');
  assert.deepEqual(events.at(-1), [
    'error',
    { code: 'failed', message: 'Something went wrong, please try again' },
  ]);
  assert.deepEqual(finishedStatuses(), ['error']);
});

await test('a graph that fails to start still ends the stream with the generic message', async () => {
  fakes.graph.stream.mock.mockImplementation(() => Promise.reject(new Error('boom')));
  const events = await eventsOf();
  assert.deepEqual(events, [
    status('reading_question', 'Reading your question...'),
    ['error', { code: 'failed', message: 'Something went wrong, please try again' }],
  ]);
});

await test('a successful stream ends with done as its only final event', async () => {
  streaming([update('grade', { docs: [hanoi] }), written('Hồ Gươm.')]);
  assertEndsWith(await eventsOf(), 'done');
});

await test('traces are sent after the last event and before the stream closes, failures included', async () => {
  const order: string[] = [];
  fakes.flushTelemetry.mock.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push('flushed');
  });
  for (const failure of [undefined, new Error('boom'), timeoutError()]) {
    order.length = 0;
    streaming([written('Hi')], failure);
    const res = await askStream({ threadId: 't1', message: 'Hi' });
    order.push('closed');
    assert.deepEqual(order, ['flushed', 'closed']);
    assert.equal(parseSse(res.body).at(-1)?.[0], failure ? 'error' : 'done');
  }
});

await test('quota refusals are HTTP 429 answers before any stream opens', async () => {
  const refusals = [
    ['user_limit', "You have reached today's question limit. It resets at 00:00 UTC."],
    ['global_limit', 'The assistant is busy today. Please try again tomorrow.'],
  ];
  for (const [error, message] of refusals) {
    fakes.consumeDailyQuestion.mock.mockImplementation(() => Promise.resolve(error));
    const res = await askStream({ threadId: 't1', message: 'Hi' });
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers['retry-after'], String(SECONDS_TO_MIDNIGHT));
    assert.match(String(res.headers['content-type']), /^application\/json/);
    assert.deepEqual(res.json(), { error, message });
  }
  assert.equal(fakes.graph.stream.mock.callCount(), 0);
});

await test('a malformed question is refused with 400 before any stream opens', async () => {
  for (const body of [
    { threadId: 't1', message: '' },
    { threadId: 't1', message: 'q'.repeat(2001) },
    { threadId: 't'.repeat(101), message: 'Hi' },
  ]) {
    const res = await askStream(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.match(String(res.headers['content-type']), /^application\/json/);
  }
  assert.equal(fakes.consumeDailyQuestion.mock.callCount(), 0);
  assert.equal(fakes.graph.stream.mock.callCount(), 0);
});

await test('the thread is recorded before streaming, and its failure does not stop the answer', async () => {
  let recordedBeforeAnswer = false;
  fakes.touchThread.mock.mockImplementation(() => Promise.reject(new Error('db down')));
  fakes.graph.stream.mock.mockImplementation(() => {
    recordedBeforeAnswer = fakes.touchThread.mock.callCount() === 1;
    return Promise.resolve(streamOf([written('Fine.')]));
  });
  const events = await eventsOf({ threadId: 't1', message: 'Hi' });
  assert.ok(recordedBeforeAnswer);
  assert.deepEqual(fakes.touchThread.mock.calls[0]?.arguments, ['user-a', 't1', 'Hi']);
  assertEndsWith(events, 'done');
});

await test('two accounts streaming in the same thread id use separate checkpoints', async () => {
  await askStream({ threadId: 'shared-id', message: 'Hi' }, 'user-a');
  await askStream({ threadId: 'shared-id', message: 'Hi' }, 'user-b');
  assert.deepEqual(
    fakes.graph.stream.mock.calls.map((c) => c.arguments[1].configurable),
    [
      { thread_id: 'user-a:shared-id', user_id: 'user-a' },
      { thread_id: 'user-b:shared-id', user_id: 'user-b' },
    ],
  );
});

await test('a client that disconnects mid-answer stops the answer', async () => {
  const listening = await buildApp();
  const finished = new Promise((resolve) => {
    fakes.metrics.requestDuration.record.mock.mockImplementation((_seconds, attributes) => {
      resolve(attributes?.status);
      return undefined;
    });
  });
  fakes.graph.stream.mock.mockImplementation((_input, config) =>
    Promise.resolve(waitForAbort(config)),
  );
  await listening.listen({ host: '127.0.0.1', port: 0 });
  const address = listening.server.address();
  assert.ok(address !== null && typeof address === 'object');

  const req = http.request({
    host: '127.0.0.1',
    port: address.port,
    path: '/chat/stream',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
  });
  req.on('error', () => undefined); // the disconnect below is the point of the test
  req.on('response', (res) => {
    res.on('error', () => undefined);
    res.once('data', () => req.destroy());
  });
  req.end(JSON.stringify({ threadId: 't1', message: 'Hi' }));

  assert.equal(await finished, 'aborted');
  assert.equal(fakes.graph.stream.mock.calls[0]?.arguments[1].signal?.aborted, true);
  await listening.close();
});

// Not in `after`: a top-level `after` runs as soon as the first awaited test ends
await app.close();
