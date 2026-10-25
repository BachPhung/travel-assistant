import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { retrieve } from '../src/rag.js';
import { closeVectorStore } from '../src/vector-store.js';

const CASES_FILE = 'data/eval/retrieval.jsonl';
const K = 5;
// Baseline 41/41 (2026-10-25). 0.95 tolerates ~2 misses, so a reworded doc doesn't fail CI
// but a broken embedding / chunking / MIN_SCORE change does.
const MIN_HIT_RATE = 0.95;

const Case = z.object({
  question: z.string().min(1),
  source: z.string().min(1),
  kind: z.string().min(1),
});
type Case = z.infer<typeof Case>;
type Result = Case & { rank: number };

function parseCase(line: string, lineNo: number): Case {
  const where = `${CASES_FILE}:${lineNo}`;
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch (err) {
    throw new Error(`${where}: invalid JSON`, { cause: err });
  }
  const parsed = Case.safeParse(json);
  if (!parsed.success) throw new Error(`${where}: ${parsed.error.message}`);
  return parsed.data;
}

async function loadCases(): Promise<Case[]> {
  const text = await readFile(CASES_FILE, 'utf8');
  const cases = text
    .split('\n')
    .map((line, i) => ({ line, lineNo: i + 1 }))
    .filter(({ line }) => line.trim())
    .map(({ line, lineNo }) => parseCase(line, lineNo));
  // An empty or truncated file would otherwise give hit rate NaN, which passes the threshold check
  if (!cases.length) throw new Error(`${CASES_FILE}: no cases`);
  return cases;
}

// 1-based rank of the expected source in the top K, or 0 if it is missing
async function rankOf(c: Case): Promise<number> {
  const hits = await retrieve(c.question, K);
  return hits.findIndex((h) => h.doc.metadata.source === c.source) + 1;
}

// Sequential on purpose: firing every query at once trips Voyage's rate limit
async function runCases(cases: Case[]): Promise<Result[]> {
  const results: Result[] = [];
  for (const c of cases) {
    results.push({ ...c, rank: await rankOf(c) });
  }
  return results;
}

const hitRate = (rs: Result[]) => rs.filter((r) => r.rank > 0).length / rs.length;
// Mean reciprocal rank: drops when the right doc slips from #1 to #3, even if hit@K stays 100%
const mrr = (rs: Result[]) => rs.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / rs.length;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function report(results: Result[]): void {
  results
    .filter((r) => r.rank !== 1)
    .forEach((r) => console.log(`${r.rank ? `#${r.rank}` : 'MISS'}\t${r.kind}\t${r.question}`));

  const kinds = [...new Set(results.map((r) => r.kind))];
  const byKind = kinds.map((kind) => {
    const rs = results.filter((r) => r.kind === kind);
    return `${kind} ${rs.filter((r) => r.rank > 0).length}/${rs.length}`;
  });
  const hits = results.filter((r) => r.rank > 0).length;

  console.log(
    `\nhit@${K} ${hits}/${results.length} (${pct(hitRate(results))}) · MRR ${mrr(results).toFixed(3)}`,
  );
  console.log(byKind.join(' · '));
}

let exitCode = 0;
try {
  const results = await runCases(await loadCases());
  report(results);
  if (hitRate(results) < MIN_HIT_RATE) {
    console.error(`FAIL: hit@${K} below the ${pct(MIN_HIT_RATE)} threshold`);
    exitCode = 1;
  }
} catch (err) {
  console.error('eval failed', err);
  exitCode = 1;
} finally {
  await closeVectorStore();
}
process.exit(exitCode);
