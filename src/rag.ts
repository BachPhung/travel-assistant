import { getVectorStore } from './vector-store.ts';

const MIN_SCORE = 0.6;

export async function retrieve(question: string, k = 5, filter?: Record<string, string>) {
  const store = await getVectorStore();
  const results = await store.similaritySearchWithScore(question, k, filter);
  return results
    .filter(([_, score]) => score >= MIN_SCORE)
    .map(([doc, score]) => ({
      doc,
      score,
    }));
}
