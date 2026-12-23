import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { InMemoryStore, MemorySaver } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { Document } from '@langchain/core/documents';
import type { ImageInfo } from '../images.ts';

type Hit = { doc: Document; score: number };
type Memory = { key: string; fact: string };

class TestSaver extends MemorySaver {
  constructor(_pool: unknown) {
    super();
  }
  setup() {
    return Promise.resolve();
  }
}

class TestStore extends InMemoryStore {
  constructor(_options: unknown) {
    super();
  }
  setup() {
    return Promise.resolve();
  }
  override stop() {
    return Promise.resolve();
  }
}

const guide = (source: string, text: string): Hit => ({
  doc: new Document({ pageContent: text, metadata: { source } }),
  score: 0.8,
});

// What the fake models and search return in the current run
type Scene = {
  query: string;
  language: string;
  hits: () => Promise<Hit[]>;
  relevant: () => number[];
  memories: Memory[];
  answer: string;
  images: ImageInfo[];
};
let scene: Scene = {
  query: 'street food Hà Nội',
  language: 'English',
  hits: () => Promise.resolve([]),
  relevant: () => [],
  memories: [],
  answer: 'An answer.',
  images: [],
};

const rewrites = mock.fn((_messages: BaseMessage[]) =>
  Promise.resolve({ query: scene.query, language: scene.language }),
);
const grades = mock.fn((_question: string) => Promise.resolve({ relevant: scene.relevant() }));
const extractions = mock.fn((_messages: BaseMessage[]) =>
  Promise.resolve({ memories: scene.memories }),
);
const retrieve = mock.fn((_query: string, _k?: number) => scene.hits());
const prompts: BaseMessage[][] = [];
const answerWithTools = mock.fn((messages: BaseMessage[], _signal?: AbortSignal) => {
  prompts.push(messages);
  return Promise.resolve(new AIMessage({ content: scene.answer, id: `ai-${randomUUID()}` }));
});
const findImages = mock.fn((ids: number[]) =>
  Promise.resolve(scene.images.filter((i) => ids.includes(i.id))),
);

const structuredBy = (name: string) => {
  if (name === 'search_query') return { invoke: rewrites };
  if (name === 'save_memories') return { invoke: extractions };
  return { invoke: grades };
};

mock.module('@langchain/langgraph-checkpoint-postgres', {
  namedExports: { PostgresSaver: TestSaver },
});
mock.module('@langchain/langgraph-checkpoint-postgres/store', {
  namedExports: { PostgresStore: TestStore },
});
mock.module('../env.ts', { namedExports: { env: { DATABASE_URL: 'postgres://unused' } } });
mock.module('../db.ts', { namedExports: { pool: {}, POOL_TIMEOUTS: {} } });
mock.module('../llm.ts', {
  namedExports: {
    fastStructured: (_schema: unknown, opts: { name: string }) => structuredBy(opts.name),
  },
});
mock.module('../rag.ts', { namedExports: { retrieve } });
mock.module('../answer-with-tools.ts', { namedExports: { answerWithTools } });
mock.module('../images.ts', { namedExports: { findImages } });

const { buildGraph } = await import('../graph.ts');
const { graph } = await buildGraph();

const ask = async (question: string, userId: string, next: Partial<Scene> = {}) => {
  scene = { ...scene, hits: () => Promise.resolve([]), relevant: () => [], memories: [], ...next };
  for (const fn of [rewrites, grades, extractions, retrieve, answerWithTools, findImages]) {
    fn.mock.resetCalls();
  }
  prompts.length = 0;
  const state = await graph.invoke(
    { messages: [new HumanMessage(question)], attempts: 0 },
    { configurable: { thread_id: randomUUID(), user_id: userId } },
  );
  return { state, system: systemPromptOf(prompts.at(-1)) };
};

const systemPromptOf = (prompt: BaseMessage[] | undefined) => {
  const first = prompt?.[0];
  assert.ok(first, 'the answer model was not called');
  return first.text;
};
const userInfoIn = (system: string) => /User info: \n([\s\S]*?)\n\n<documents>/.exec(system)?.[1];
const documentsIn = (system: string) => /<documents>\n([\s\S]*?)\n<\/documents>/.exec(system)?.[1];

await test('the search runs on the rewritten query, and the answer sees only the passages the grader kept', async () => {
  const pho = guide('vietnam_hanoi.md', 'Phở Thìn on Lò Đúc serves beef phở.');
  const museum = guide('vietnam_hanoi.md', 'The Hỏa Lò museum opens at 8.');
  const banhMi = guide('vietnam_hoi_an.md', 'Bánh mì Phượng is the famous one.');
  const { system } = await ask('món ăn đường phố ngon ở Hà Nội?', 'user-happy', {
    query: 'best street food in Hà Nội',
    language: 'Vietnamese',
    hits: () => Promise.resolve([pho, museum, banhMi]),
    relevant: () => [0, 2],
  });

  assert.deepEqual(retrieve.mock.calls[0]?.arguments, ['best street food in Hà Nội', 6]);
  assert.match(grades.mock.calls[0]?.arguments[0] ?? '', /Question: best street food in Hà Nội/);
  const documents = documentsIn(system) ?? '';
  assert.match(
    documents,
    /<doc source="vietnam_hanoi.md">\nPhở Thìn on Lò Đúc serves beef phở.\n<\/doc>/,
  );
  assert.match(
    documents,
    /<doc source="vietnam_hoi_an.md">\nBánh mì Phượng is the famous one.\n<\/doc>/,
  );
  assert.doesNotMatch(documents, /Hỏa Lò/);
  assert.match(system, /Write the whole answer in Vietnamese\./);
});

await test('the answer is told the weekday with the date, so "this weekend" lands on the right days', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-23T23:30:00Z') });
  const { system } = await ask('weather in Tampere this weekend?', 'user-weekend');
  assert.match(system, /Today is Wednesday 2026-12-23 \(UTC\)\./);
});

await test("the answer sees the account's remembered facts in a later thread, the newest per topic", async () => {
  await ask('I am vegetarian, where to eat in Huế?', 'user-veg', {
    memories: [
      { key: 'diet', fact: 'Vegetarian' },
      { key: 'travel_with', fact: 'Travels with two kids' },
    ],
  });
  const later = await ask('Cafés in Đà Lạt?', 'user-veg');
  assert.equal(userInfoIn(later.system), '- Vegetarian\n- Travels with two kids');

  await ask('I eat fish now, where in Huế?', 'user-veg', {
    memories: [{ key: 'diet', fact: 'Pescatarian' }],
  });
  const latest = await ask('Bakeries in Đà Lạt?', 'user-veg');
  assert.match(userInfoIn(latest.system) ?? '', /- Pescatarian/);
  assert.doesNotMatch(userInfoIn(latest.system) ?? '', /Vegetarian/);
});

await test("one account's facts never reach another account's answer", async () => {
  await ask('I travel with my dog, hotels in Hội An?', 'user-a', {
    memories: [{ key: 'travel_with', fact: 'Travels with a dog' }],
  });
  const other = await ask('Hotels in Hội An?', 'user-b');
  assert.equal(userInfoIn(other.system), "(Don't have)");
  assert.doesNotMatch(other.system, /dog/);
});

await test('when the grader keeps nothing the query is rewritten once with broader keywords, then the answer has no passages', async () => {
  const off = guide('finland_tampere.md', 'Saunas in Tampere.');
  const { system } = await ask('Is there a night market in Cần Thơ?', 'user-retry', {
    hits: () => Promise.resolve([off]),
    relevant: () => [],
  });

  assert.equal(retrieve.mock.callCount(), 2);
  assert.equal(rewrites.mock.callCount(), 2);
  const [first, second] = rewrites.mock.calls.map((c) => c.arguments[0][0]?.text ?? '');
  assert.doesNotMatch(first ?? '', /more general keywords/);
  assert.match(second ?? '', /more general keywords/);
  assert.equal(documentsIn(system), "(Don't have)");
});

await test('a failed search is not retried and the answer is told the guides are unavailable', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { system } = await ask('Beaches near Nha Trang?', 'user-outage', {
    hits: () => Promise.reject(new Error('connection refused')),
  });

  assert.equal(retrieve.mock.callCount(), 1);
  assert.equal(rewrites.mock.callCount(), 1);
  assert.match(documentsIn(system) ?? '', /temporarily unavailable/);
  assert.match(documentsIn(system) ?? '', /Do not answer from general knowledge/);
});

await test('the images an answer shows are frozen under its id: only offered ones, at most 2, in answer order', async () => {
  const info = (id: number): ImageInfo => ({
    id,
    hash: `hash${id}`,
    version: 'v1',
    alt: `photo ${id}`,
    width: 1200,
    height: 800,
  });
  const passage = guide(
    'vietnam_hanoi.md',
    'Lake\n\n[image:7]\n\nPhoto: Hồ Gươm\n\n[image:8] [image:9]',
  );
  const { state } = await ask('What does Hoàn Kiếm look like?', 'user-images', {
    hits: () => Promise.resolve([passage]),
    relevant: () => [0],
    images: [info(5), info(7), info(8), info(9)],
    answer: 'Look:\n[image:5]\n[image:9]\n[image:7]\n[image:8]',
  });

  const answer = state.messages.at(-1);
  assert.ok(answer instanceof AIMessage);
  assert.ok(answer.id);
  assert.deepEqual(state.answerImages, { [answer.id]: [info(9), info(7)] });
});

await test('a run without the account id is refused', async () => {
  await assert.rejects(
    graph.invoke(
      { messages: [new HumanMessage('Where is Tampere?')], attempts: 0 },
      { configurable: { thread_id: randomUUID() } },
    ),
    /user_id/,
  );
});

await test.todo("facts are read from the thread's latest question, not its first");
