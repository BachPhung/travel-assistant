import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { buildApp, fakes, resetFakes } from './support/chat-app.ts';

const app = await buildApp();
beforeEach(resetFakes);

const get = (url: string, user?: string) =>
  app.inject({ method: 'GET', url, headers: user ? { 'x-test-user': user } : {} });

const withState = (values: unknown) =>
  fakes.graph.getState.mock.mockImplementation(() => Promise.resolve({ values }));

const photo = (id: number) => ({ id, alt: `photo ${id}` });

await test('the thread list is the asking account’s own list', async () => {
  const threads = [
    { threadId: 't2', title: 'Huế', updatedAt: '2026-10-27T10:00:00.000Z' },
    { threadId: 't1', title: 'Hà Nội', updatedAt: '2026-10-26T10:00:00.000Z' },
  ];
  fakes.listThreads.mock.mockImplementation(() => Promise.resolve(threads));
  const res = await get('/threads', 'user-b');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), threads);
  assert.deepEqual(fakes.listThreads.mock.calls[0]?.arguments, ['user-b']);
});

await test('a reopened thread shows its questions and answers in order, with each answer’s images', async () => {
  withState({
    messages: [
      new HumanMessage('Hồ Gươm?'),
      new AIMessage({ content: 'Hồ Gươm [vietnam_hanoi.md].', id: 'ai-1' }),
      new HumanMessage('Còn Huế?'),
      new AIMessage({ content: 'Đại Nội [vietnam_hue.md].', id: 'ai-2' }),
    ],
    answerImages: { 'ai-1': [photo(7), photo(8)] },
  });
  const res = await get('/threads/t1');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), [
    { role: 'user', text: 'Hồ Gươm?' },
    { role: 'assistant', text: 'Hồ Gươm [vietnam_hanoi.md].', images: [photo(7), photo(8)] },
    { role: 'user', text: 'Còn Huế?' },
    { role: 'assistant', text: 'Đại Nội [vietnam_hue.md].', images: [] },
  ]);
});

await test('an unknown thread is an empty thread', async () => {
  withState({});
  const res = await get('/threads/never-used');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), []);
});

await test('a malformed checkpoint is read as an empty thread', async () => {
  for (const values of [
    undefined,
    null,
    { messages: 'not a list' },
    { messages: [{ text: 'x' }] },
  ]) {
    withState(values);
    assert.deepEqual((await get('/threads/t1')).json(), [], JSON.stringify(values));
  }
});

await test('the same thread id opened by two accounts reads two separate checkpoints', async () => {
  await get('/threads/shared-id', 'user-a');
  await get('/threads/shared-id', 'user-b');
  assert.deepEqual(
    fakes.graph.getState.mock.calls.map((c) => c.arguments[0].configurable.thread_id),
    ['user-a:shared-id', 'user-b:shared-id'],
  );
});

await test('a thread id longer than 100 characters is refused without reading any thread', async () => {
  assert.equal((await get(`/threads/${'t'.repeat(100)}`)).statusCode, 200);
  // Fastify's router already refuses a parameter over 100 characters (414) before the schema does
  const res = await get(`/threads/${'t'.repeat(101)}`);
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, String(res.statusCode));
  assert.equal(fakes.graph.getState.mock.callCount(), 1);
});

// Not in `after`: a top-level `after` runs as soon as the first awaited test ends
await app.close();
