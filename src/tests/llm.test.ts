import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { z } from 'zod';

// Runs the real LangChain clients against a fake Anthropic API: what is sent, and who answers
mock.module('dotenv/config', { namedExports: {} });
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.ANTHROPIC_MODEL;
delete process.env.ANTHROPIC_FAST_MODEL;

const SentBody = z.object({
  model: z.string(),
  thinking: z.object({ type: z.string() }).optional(),
  temperature: z.number().optional(),
  max_tokens: z.number(),
  output_config: z.object({ effort: z.string() }).optional(),
});
let sent: z.infer<typeof SentBody>[] = [];
let brokenModel = '';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

mock.method(globalThis, 'fetch', (_url: unknown, init?: RequestInit) => {
  const body = SentBody.parse(JSON.parse(z.string().parse(init?.body)));
  sent.push(body);
  if (body.model === brokenModel) {
    return Promise.resolve(
      json(404, { type: 'error', error: { type: 'not_found_error', message: 'no such model' } }),
    );
  }
  return Promise.resolve(
    json(200, {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'search_query', input: { query: 'phở' } }],
      stop_reason: 'tool_use',
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
});

const { answerLlmWithTools, fastStructured } = await import('../llm.ts');
const search = fastStructured(z.object({ query: z.string() }), { name: 'search_query' });

test.beforeEach(() => {
  sent = [];
  brokenModel = '';
});

await test('an internal step uses Haiku 5.5 with thinking off and no temperature', async () => {
  assert.deepEqual(await search.invoke('Phở ở đâu?'), { query: 'phở' });
  assert.deepEqual(sent, [
    { model: 'claude-haiku-5-5', thinking: { type: 'disabled' }, max_tokens: 512 },
  ]);
});

await test('when Haiku 5.5 fails, the backup model takes over an internal step', async () => {
  brokenModel = 'claude-haiku-5-5';
  assert.deepEqual(await search.invoke('Phở ở đâu?'), { query: 'phở' });
  assert.equal(sent.at(-1)?.model, 'claude-haiku-4-5');
});

await test('the answer uses Haiku 5.5 with low-effort thinking, and the backup when it fails', async () => {
  await answerLlmWithTools.invoke('Phở ở đâu?');
  assert.deepEqual(sent, [
    {
      model: 'claude-haiku-5-5',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      max_tokens: 4000,
    },
  ]);

  brokenModel = 'claude-haiku-5-5';
  await answerLlmWithTools.invoke('Phở ở đâu?');
  assert.equal(sent.at(-1)?.model, 'claude-haiku-4-5');
});
