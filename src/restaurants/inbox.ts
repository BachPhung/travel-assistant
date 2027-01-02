// The files on the worker's machine: candidates, runs and the spending record.
// What a request costs and what a day allows is counted in spending.ts.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export const time = z.iso.datetime({ offset: true });
const amount = z.number().nonnegative();
export const cityKey = z.string().regex(/^[a-z0-9_-]{1,80}$/, 'not a city key');

const ledgerEntrySchema = z.strictObject({
  id: z.string(),
  at: time,
  runId: z.string(),
  kind: z.enum(['claude', 'places', 'video']),
  usd: amount,
  units: amount, // searches, calls or minutes
  // Set aside before a request is sent; the real cost replaces it afterwards
  held: z.boolean(),
});

const foundSourceSchema = z.strictObject({
  url: z.string(),
  site: z.string(),
  title: z.string(),
  pageAge: z.string().nullable(),
  suggestedDate: z.iso.date().nullable(),
  dateBasis: z.enum(['link', 'title', 'text']).nullable(),
});

const foundShape = {
  city: cityKey,
  name: z.string(),
  address: z.string(),
  area: z.string(),
  dishes: z.string(),
  nameKey: z.string(),
  addressKey: z.string(),
  quote: z.string(),
  why: z.string(),
  catalogPlaceId: z.string().nullable(),
};

const foundCandidateSchema = z.strictObject({ ...foundShape, sources: z.array(foundSourceSchema) });

const waitingSchema = z.strictObject({
  ...foundShape,
  sources: z.array(foundSourceSchema.extend({ foundAt: time })),
  firstFoundAt: time,
  lastFoundAt: time,
  runIds: z.array(z.string()),
});

const namedPlaceSchema = z.strictObject({ name: z.string(), address: z.string() });

const leftOutSchema = z.strictObject({ name: z.string(), reason: z.string() });

const runSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  city: cityKey,
  mode: z.enum(['city', 'places']),
  startedAt: time,
  finishedAt: time.nullable(),
  state: z.enum(['running', 'stopped', 'done', 'failed']),
  reason: z.string().nullable(),
  // Fixed when the run starts, so that a resume sends exactly what is still missing
  plan: z.array(
    z.strictObject({
      key: z.string(),
      queries: z.array(z.string()),
      maxUses: amount,
      place: namedPlaceSchema.nullable(),
    }),
  ),
  requests: z.array(
    z.strictObject({
      key: z.string(),
      searches: amount,
      kept: z.array(foundCandidateSchema),
      leftOut: z.array(leftOutSchema),
    }),
  ),
  // Set with the summary, when the searches are merged into the waiting list
  candidates: z
    .array(
      z.strictObject({
        nameKey: z.string(),
        addressKey: z.string(),
        name: z.string(),
        address: z.string(),
        inCatalog: z.boolean(),
      }),
    )
    .default([]),
  summary: z
    .strictObject({
      kept: z.array(z.string()),
      leftOut: z.array(leftOutSchema),
      searches: amount,
      usd: amount,
    })
    .nullable(),
});

const dismissedSchema = z.array(
  z.strictObject({ city: cityKey, nameKey: z.string(), addressKey: z.string() }),
);

const snapshotSchema = z.strictObject({
  takenAt: time,
  database: z.string(),
  cities: z.array(
    z.strictObject({
      city: cityKey,
      on: z.boolean(),
      places: z.array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          address: z.string(),
          status: z.enum(['pending', 'listed', 'rejected', 'unlisted']),
          lastRefreshedAt: time.nullable(),
        }),
      ),
    }),
  ),
});

export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type FoundSource = z.infer<typeof foundSourceSchema>;
export type FoundCandidate = z.infer<typeof foundCandidateSchema>;
export type WaitingCandidate = z.infer<typeof waitingSchema>;
export type NamedPlace = z.infer<typeof namedPlaceSchema>;
export type LeftOut = z.infer<typeof leftOutSchema>;
export type RunRecord = z.infer<typeof runSchema>;
export type PlannedRequest = RunRecord['plan'][number];
export type CompletedRequest = RunRecord['requests'][number];
export type Dismissed = z.infer<typeof dismissedSchema>[number];
export type Snapshot = z.infer<typeof snapshotSchema>;
export type RunCandidate = RunRecord['candidates'][number];

export type Usage = {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens?: number | null | undefined;
  readonly cache_read_input_tokens?: number | null | undefined;
  readonly server_tool_use?:
    { readonly web_search_requests?: number | null | undefined } | null | undefined;
};

const isSamePlace = (a: FoundCandidate, b: FoundCandidate) =>
  a.city === b.city && a.nameKey === b.nameKey && a.addressKey === b.addressKey;

function addSighting(
  waiting: WaitingCandidate,
  found: FoundCandidate,
  runId: string,
  at: string,
): WaitingCandidate {
  const held = new Set(waiting.sources.map((source) => source.url));
  const added = found.sources.filter((source) => !held.has(source.url));
  return {
    ...waiting,
    area: waiting.area || found.area,
    dishes: waiting.dishes || found.dishes,
    quote: waiting.quote || found.quote,
    why: waiting.why || found.why,
    catalogPlaceId: found.catalogPlaceId ?? waiting.catalogPlaceId,
    sources: [...waiting.sources, ...added.map((source) => ({ ...source, foundAt: at }))],
    lastFoundAt: at,
    runIds: waiting.runIds.includes(runId) ? waiting.runIds : [...waiting.runIds, runId],
  };
}

const firstSighting = (found: FoundCandidate, runId: string, at: string): WaitingCandidate => ({
  ...found,
  sources: found.sources.map((source) => ({ ...source, foundAt: at })),
  firstFoundAt: at,
  lastFoundAt: at,
  runIds: [runId],
});

export function mergeWaiting(
  existing: readonly WaitingCandidate[],
  found: readonly FoundCandidate[],
  runId: string,
  now: Date,
): WaitingCandidate[] {
  const at = now.toISOString();
  return found.reduce<WaitingCandidate[]>(
    (list, candidate) =>
      list.some((waiting) => isSamePlace(waiting, candidate))
        ? list.map((waiting) =>
            isSamePlace(waiting, candidate) ? addSighting(waiting, candidate, runId, at) : waiting,
          )
        : [...list, firstSighting(candidate, runId, at)],
    [...existing],
  );
}

export type WriteText = (file: string, text: string) => Promise<void>;

export const writeFlushed: WriteText = (file, text) => writeFile(file, text, { flush: true });

/** Whole or not at all: a crash leaves the earlier version */
export async function replaceFile(file: string, text: string, write: WriteText): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await write(temporary, text);
    await rename(temporary, file);
  } catch (err) {
    await rm(temporary, { force: true });
    throw err;
  }
}

export const isMissing = (err: unknown) =>
  err instanceof Error && 'code' in err && err.code === 'ENOENT';

async function readIfThere(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

function parseText<T>(schema: z.ZodType<T>, text: string, file: string): T {
  try {
    return schema.parse(JSON.parse(text));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${file} cannot be read: ${detail}`, { cause: err });
  }
}

export async function readJson<T>(schema: z.ZodType<T>, file: string): Promise<T | null> {
  const text = await readIfThere(file);
  return text === null ? null : parseText(schema, text, file);
}

export async function listJsonFiles(folder: string): Promise<string[]> {
  try {
    const names = await readdir(folder);
    return names.filter((name) => name.endsWith('.json')).sort();
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
}

function ledgerFile(dir: string, write: WriteText) {
  const file = path.join(dir, 'ledger.jsonl');
  const readLedger = async (): Promise<LedgerEntry[]> => {
    const lines = ((await readIfThere(file)) ?? '').split('\n').filter((line) => line !== '');
    return lines.map((line) => parseText(ledgerEntrySchema, line, file));
  };
  const writeLedger = (entries: readonly LedgerEntry[]) =>
    replaceFile(file, entries.map((e) => `${JSON.stringify(e)}\n`).join(''), write);
  const appendLedger = async (entry: LedgerEntry) =>
    writeLedger([...(await readLedger()), ledgerEntrySchema.parse(entry)]);
  const held = async (id: string) => {
    const entries = await readLedger();
    if (!entries.some((entry) => entry.id === id)) throw new Error(`${file} has no entry ${id}`);
    return entries;
  };
  /** The real cost takes the place of the amount that was set aside */
  const settleLedger = async (id: string, usd: number, units: number) =>
    writeLedger(
      (await held(id)).map((entry) =>
        entry.id === id ? ledgerEntrySchema.parse({ ...entry, usd, units, held: false }) : entry,
      ),
    );
  /** For a request that is known to have cost nothing */
  const releaseLedger = async (id: string) =>
    writeLedger((await held(id)).filter((entry) => entry.id !== id));
  return { readLedger, appendLedger, settleLedger, releaseLedger };
}

export function openInbox(dir: string, write: WriteText = writeFlushed) {
  const runsFolder = path.join(dir, 'runs');
  const waitingFile = (city: string) => path.join(dir, 'candidates', `${cityKey.parse(city)}.json`);
  const writeJson = (file: string, value: unknown) =>
    replaceFile(file, `${JSON.stringify(value, null, 2)}\n`, write);

  return {
    ...ledgerFile(dir, write),
    async readRuns(): Promise<RunRecord[]> {
      const files = (await listJsonFiles(runsFolder)).map((name) => path.join(runsFolder, name));
      const runs = await Promise.all(files.map((file) => readJson(runSchema, file)));
      return runs.filter((run) => run !== null);
    },
    writeRun: (run: RunRecord) =>
      writeJson(path.join(runsFolder, `${run.id}.json`), runSchema.parse(run)),
    readWaiting: async (city: string): Promise<WaitingCandidate[]> =>
      (await readJson(z.array(waitingSchema), waitingFile(city))) ?? [],
    writeWaiting: async (city: string, waiting: readonly WaitingCandidate[]) =>
      writeJson(waitingFile(city), waiting),
    readDismissed: async (): Promise<Dismissed[]> =>
      (await readJson(dismissedSchema, path.join(dir, 'dismissed.json'))) ?? [],
    readSnapshot: () => readJson(snapshotSchema, path.join(dir, 'snapshot.json')),
  };
}

export type Inbox = ReturnType<typeof openInbox>;
