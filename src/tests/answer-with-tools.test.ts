import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { ToolCall } from '@langchain/core/messages/tool';

type ModelCall = { messages: BaseMessage[]; tags: string[] | undefined };

const toolCall = (name: string, id?: string): ToolCall => ({ name, args: { place: 'Hà Nội' }, id });
const reply = (text: string) => new AIMessage({ content: text });
const askingFor = (...calls: ToolCall[]) => new AIMessage({ content: '', tool_calls: calls });

// The loop keeps appending to the array it passes in, so each call is copied as it was sent
const fakeModel = () => {
  const seen: ModelCall[] = [];
  let replies: AIMessage[] = [];
  const invoke = mock.fn((messages: BaseMessage[], options?: { tags?: string[] }) => {
    seen.push({ messages: [...messages], tags: options?.tags });
    const next = replies.shift() ?? reply('out of scripted replies');
    return Promise.resolve(next);
  });
  return {
    invoke,
    seen,
    script(...next: AIMessage[]) {
      replies = next;
      seen.length = 0;
      invoke.mock.resetCalls();
    },
  };
};

const withTools = fakeModel();
const withoutTools = fakeModel();

let forecastImpl = (call: ToolCall, _signal?: AbortSignal): Promise<ToolMessage> =>
  Promise.resolve(new ToolMessage({ tool_call_id: call.id ?? '', content: '{"highC":31}' }));
const forecast = mock.fn((call: ToolCall, config?: { signal?: AbortSignal }) =>
  forecastImpl(call, config?.signal),
);

mock.module('../llm.ts', {
  namedExports: {
    llm: { invoke: withoutTools.invoke },
    answerLlmWithTools: { invoke: withTools.invoke },
  },
});
mock.module('../tools/tools.ts', {
  namedExports: {
    toolsByName: { get_weather_forecast: { name: 'get_weather_forecast', invoke: forecast } },
  },
});

const { answerWithTools } = await import('../answer-with-tools.ts');

const prompt = [new HumanMessage('Weather in Hà Nội this weekend?')];

const reset = () => {
  forecast.mock.resetCalls();
  forecastImpl = (call) =>
    Promise.resolve(new ToolMessage({ tool_call_id: call.id ?? '', content: '{"highC":31}' }));
};

await test('a reply without tool calls is the answer, after one model call', async () => {
  reset();
  const answer = reply('Hà Nội is warm.');
  withTools.script(answer);
  withoutTools.script();

  assert.equal(await answerWithTools(prompt), answer);
  assert.equal(withTools.invoke.mock.callCount(), 1);
  assert.deepEqual(withTools.seen[0]?.tags, ['answer_round:0']);
  assert.equal(withoutTools.invoke.mock.callCount(), 0);
});

await test('the answer keeps its text, id and usage but not the thinking behind it', async () => {
  reset();
  const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
  withTools.script(
    new AIMessage({
      id: 'msg_1',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'text', text: 'Hà Nội is ' },
        { type: 'text', text: 'warm.' },
      ],
      usage_metadata: usage,
    }),
  );

  const answer = await answerWithTools(prompt);
  assert.equal(answer.content, 'Hà Nội is warm.');
  assert.equal(answer.id, 'msg_1');
  assert.deepEqual(answer.usage_metadata, usage);
});

await test('tool results follow the message that asked for them, then the model is asked again', async () => {
  reset();
  const ask = askingFor(toolCall('get_weather_forecast', 'call-1'));
  const answer = reply('Expect 31°C (Open-Meteo).');
  withTools.script(ask, answer);
  withoutTools.script();

  assert.equal(await answerWithTools(prompt), answer);
  const second = withTools.seen[1];
  assert.ok(second);
  assert.deepEqual(second.tags, ['answer_round:1']);
  assert.equal(second.messages.length, 3);
  assert.equal(second.messages[0], prompt[0]);
  assert.equal(second.messages[1], ask);
  const result = second.messages[2];
  assert.ok(result instanceof ToolMessage);
  assert.equal(result.tool_call_id, 'call-1');
  assert.equal(result.content, '{"highC":31}');
});

await test('every tool call of one turn gets its result before the model is asked again', async () => {
  reset();
  withTools.script(
    askingFor(toolCall('get_weather_forecast', 'a'), toolCall('get_weather_forecast', 'b')),
    reply('done'),
  );
  withoutTools.script();

  await answerWithTools(prompt);
  const results = withTools.seen[1]?.messages.slice(2) ?? [];
  assert.deepEqual(
    results.map((m) => (m instanceof ToolMessage ? m.tool_call_id : null)),
    ['a', 'b'],
  );
});

await test('an unknown tool is answered as data and the loop goes on', async () => {
  reset();
  withTools.script(askingFor(toolCall('book_hotel', 'call-x')), reply('I cannot book hotels.'));
  withoutTools.script();

  const answer = await answerWithTools(prompt);
  assert.equal(answer.text, 'I cannot book hotels.');
  const result = withTools.seen[1]?.messages[2];
  assert.ok(result instanceof ToolMessage);
  assert.equal(result.tool_call_id, 'call-x');
  assert.equal(result.content, 'Unknown tool: book_hotel');
});

await test('a failing tool is reported to the model as an error, not thrown', async (t) => {
  reset();
  t.mock.method(console, 'warn', () => {});
  forecastImpl = () => Promise.reject(new Error('Open-Meteo is down'));
  withTools.script(
    askingFor(toolCall('get_weather_forecast', 'call-1')),
    reply('Live weather is unavailable.'),
  );
  withoutTools.script();

  const answer = await answerWithTools(prompt);
  assert.equal(answer.text, 'Live weather is unavailable.');
  const result = withTools.seen[1]?.messages[2];
  assert.ok(result instanceof ToolMessage);
  assert.equal(result.tool_call_id, 'call-1');
  assert.deepEqual(JSON.parse(result.text), { error: 'Error: Open-Meteo is down' });
});

await test('an abort while a tool runs ends the answer without calling the model again', async () => {
  reset();
  const controller = new AbortController();
  forecastImpl = () => {
    controller.abort();
    return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
  };
  withTools.script(askingFor(toolCall('get_weather_forecast', 'call-1')), reply('never sent'));
  withoutTools.script();

  await assert.rejects(answerWithTools(prompt, controller.signal), { name: 'AbortError' });
  assert.equal(withTools.invoke.mock.callCount(), 1);
  assert.equal(withoutTools.invoke.mock.callCount(), 0);
});

await test('after 3 tool rounds the model answers without tools, with everything it looked up', async () => {
  reset();
  withTools.script(
    askingFor(toolCall('get_weather_forecast', 'r0')),
    askingFor(toolCall('get_weather_forecast', 'r1')),
    askingFor(toolCall('get_weather_forecast', 'r2')),
    askingFor(toolCall('get_weather_forecast', 'r3')),
  );
  const final = reply('Here is what I found.');
  withoutTools.script(final);

  assert.equal(await answerWithTools(prompt), final);
  assert.deepEqual(
    withTools.seen.map((c) => c.tags),
    [['answer_round:0'], ['answer_round:1'], ['answer_round:2']],
  );
  assert.equal(forecast.mock.callCount(), 3);
  assert.equal(withoutTools.invoke.mock.callCount(), 1);
  const last = withoutTools.seen[0];
  assert.ok(last);
  assert.deepEqual(last.tags, ['answer_round:final']);
  assert.equal(last.messages.length, 1 + 3 * 2);
});

await test('an already aborted request calls no model', async () => {
  reset();
  withTools.script(reply('never sent'));
  withoutTools.script();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(answerWithTools(prompt, controller.signal));
  assert.equal(withTools.invoke.mock.callCount(), 0);
  assert.equal(withoutTools.invoke.mock.callCount(), 0);
});

await test('a tool call without an id is answered under the tool name', async () => {
  reset();
  withTools.script(askingFor(toolCall('get_weather_forecast')), reply('ok'));
  withoutTools.script();

  await answerWithTools(prompt);
  assert.equal(forecast.mock.calls[0]?.arguments[0].id, 'get_weather_forecast');
});

await test('an unknown tool called without an id is answered under its name', async () => {
  reset();
  withTools.script(askingFor(toolCall('book_hotel')), reply('ok'));
  withoutTools.script();

  await answerWithTools(prompt);
  const result = withTools.seen[1]?.messages[2];
  assert.ok(result instanceof ToolMessage);
  assert.equal(result.tool_call_id, 'book_hotel');
});
