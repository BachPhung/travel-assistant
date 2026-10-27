import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Document } from '@langchain/core/documents';

const passage = (text: string) => new Document({ pageContent: text, metadata: { source: 'x.md' } });

let results: [Document, number][] = [];
const similaritySearchWithScore = mock.fn(
  (_question: string, _k: number, _filter?: Record<string, string>) => Promise.resolve(results),
);

mock.module('../vector-store.ts', {
  namedExports: { getVectorStore: () => Promise.resolve({ similaritySearchWithScore }) },
});

const { retrieve } = await import('../rag.ts');

await test('the question, k and filter reach the vector search unchanged', async () => {
  similaritySearchWithScore.mock.resetCalls();
  results = [];
  await retrieve('phở in Hà Nội', 6, { country: 'vietnam' });
  assert.deepEqual(similaritySearchWithScore.mock.calls[0]?.arguments, [
    'phở in Hà Nội',
    6,
    { country: 'vietnam' },
  ]);
});

await test('without k, 5 passages are asked for', async () => {
  similaritySearchWithScore.mock.resetCalls();
  results = [];
  await retrieve('saunas in Tampere');
  assert.equal(similaritySearchWithScore.mock.calls[0]?.arguments[1], 5);
});

await test('passages at similarity 0.6 are kept and those below it dropped', async () => {
  const atLimit = passage('at the limit');
  const below = passage('just below');
  results = [
    [atLimit, 0.6],
    [below, 0.5999],
  ];
  const hits = await retrieve('q');
  assert.deepEqual(hits, [{ doc: atLimit, score: 0.6 }]);
});

await test('kept passages stay in the order the search returned them', async () => {
  const [a, b, c, d] = [passage('a'), passage('b'), passage('c'), passage('d')];
  results = [
    [a, 0.7],
    [b, 0.2],
    [c, 0.95],
    [d, 0.61],
  ];
  const hits = await retrieve('q');
  assert.deepEqual(
    hits.map((h) => h.doc.pageContent),
    ['a', 'c', 'd'],
  );
  assert.deepEqual(
    hits.map((h) => h.score),
    [0.7, 0.95, 0.61],
  );
});
