// The files on the worker's machine, and the only place that counts money and daily allowances
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const time = z.iso.datetime({ offset: true });
const amount = z.number().nonnegative();
const cityKey = z.string().regex(/^[a-z0-9_-]{1,80}$/, 'not a city key');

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

export type Usage = {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens?: number | null | undefined;
  readonly cache_read_input_tokens?: number | null | undefined;
  readonly server_tool_use?:
    { readonly web_search_requests?: number | null | undefined } | null | undefined;
};

export type Settings = {
  readonly monthlyLimitUsd: number;
  readonly dailyPlacesCalls: number;
  readonly dailyVideoMinutes: number;
};

export const DEFAULT_SETTINGS: Settings = {
  monthlyLimitUsd: 8,
  dailyPlacesCalls: 30,
  dailyVideoMinutes: 400,
};

const override = z.coerce.number().positive().optional();
const environmentSchema = z.object({
  RESTAURANT_MONTHLY_LIMIT_USD: override,
  RESTAURANT_DAILY_PLACES_CALLS: override,
  RESTAURANT_DAILY_VIDEO_MINUTES: override,
});

export function readSettings(env: Readonly<Record<string, string | undefined>>): Settings {
  const result = environmentSchema.safeParse(env);
  if (!result.success) {
    throw new Error(
      `Invalid setting, a positive number is needed: ${z.prettifyError(result.error)}`,
    );
  }
  const { data } = result;
  return {
    monthlyLimitUsd: data.RESTAURANT_MONTHLY_LIMIT_USD ?? DEFAULT_SETTINGS.monthlyLimitUsd,
    dailyPlacesCalls: data.RESTAURANT_DAILY_PLACES_CALLS ?? DEFAULT_SETTINGS.dailyPlacesCalls,
    dailyVideoMinutes: data.RESTAURANT_DAILY_VIDEO_MINUTES ?? DEFAULT_SETTINGS.dailyVideoMinutes,
  };
}

// Haiku 5.5, dollars per million tokens; a long prompt is billed at the higher price
const SHORT_PROMPT_TOKENS = 100_000;
const SHORT_PRICES = { input: 0.1, output: 0.5 };
const LONG_PRICES = { input: 0.5, output: 2.5 };
const USD_PER_SEARCH = 0.01;
// Tokens of one turn: its searches add their results to the prompt, and a continuation sends it again
const RESERVED_TOKENS_USD = 0.5;

/** What one request cost. Cache tokens are priced as input */
export function claudeCostUsd(usage: Usage): number {
  const prompt =
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  const prices = prompt > SHORT_PROMPT_TOKENS ? LONG_PRICES : SHORT_PRICES;
  const tokens = prompt * prices.input + usage.output_tokens * prices.output;
  return tokens / 1_000_000 + (usage.server_tool_use?.web_search_requests ?? 0) * USD_PER_SEARCH;
}

export const searchReserveUsd = (maxUses: number) => maxUses * USD_PER_SEARCH + RESERVED_TOKENS_USD;

const sum = (numbers: readonly number[]) => numbers.reduce((total, value) => total + value, 0);

export const turnCostUsd = (usages: readonly Usage[]) => sum(usages.map(claudeCostUsd));

/** A continuation sends the whole turn again, so it is expected to cost up to twice the last request */
export function mayContinueTurn(usages: readonly Usage[], reserveUsd: number): boolean {
  const last = usages.at(-1);
  return turnCostUsd(usages) + (last ? 2 * claudeCostUsd(last) : 0) <= reserveUsd;
}
const utcMonth = (date: Date) => date.toISOString().slice(0, 7);

export function monthSpendUsd(ledger: readonly LedgerEntry[], now: Date): number {
  const month = utcMonth(now);
  return sum(ledger.filter((e) => utcMonth(new Date(e.at)) === month).map((e) => e.usd));
}

export const runCostUsd = (ledger: readonly LedgerEntry[], runId: string) =>
  sum(ledger.filter((entry) => entry.runId === runId).map((entry) => entry.usd));

export function canSpend(
  ledger: readonly LedgerEntry[],
  now: Date,
  reserveUsd: number,
  settings: Settings,
): boolean {
  return monthSpendUsd(ledger, now) + reserveUsd <= settings.monthlyLimitUsd;
}

// Google's quota day starts at midnight Pacific
const pacificDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const pacificDate = (now: Date) => pacificDay.format(now);

export function unitsLeftToday(
  ledger: readonly LedgerEntry[],
  kind: 'places' | 'video',
  now: Date,
  settings: Settings,
): number {
  const today = pacificDate(now);
  const used = ledger.filter((e) => e.kind === kind && pacificDate(new Date(e.at)) === today);
  const limit = kind === 'places' ? settings.dailyPlacesCalls : settings.dailyVideoMinutes;
  return Math.max(0, limit - sum(used.map((e) => e.units)));
}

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

const writeFlushed: WriteText = (file, text) => writeFile(file, text, { flush: true });

/** Whole or not at all: a crash leaves the earlier version */
async function replaceFile(file: string, text: string, write: WriteText): Promise<void> {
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

const isMissing = (err: unknown) => err instanceof Error && 'code' in err && err.code === 'ENOENT';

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

async function readJson<T>(schema: z.ZodType<T>, file: string): Promise<T | null> {
  const text = await readIfThere(file);
  return text === null ? null : parseText(schema, text, file);
}

async function listRunFiles(folder: string): Promise<string[]> {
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
      const files = (await listRunFiles(runsFolder)).map((name) => path.join(runsFolder, name));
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
