// One find run: decide the requests, check the limit, send them, record, filter and merge,
// then gather evidence for what was kept. Only this file writes the state of a run.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { matchKey, parseCandidates } from './candidate.ts';
import { linesOf, type CandidateLines } from './evidence-report.ts';
import { gatherEvidence, type Sources } from './evidence-run.ts';
import type { EvidenceStore } from './evidence-store.ts';
import {
  mergeWaiting,
  type CompletedRequest,
  type Dismissed,
  type FoundCandidate,
  type Inbox,
  type LeftOut,
  type NamedPlace,
  type PlannedRequest,
  type RunCandidate,
  type RunRecord,
  type Snapshot,
} from './inbox.ts';
import {
  canSpend,
  MAX_REQUESTS,
  mayContinueTurn,
  runCostUsd,
  searchReserveUsd,
  turnCostUsd,
  unitsLeftToday,
  type Settings,
} from './spending.ts';
import { runSearchTurn, type SendMessage, type TurnResult } from './search.ts';
import { readAnswer, uniqueByUrl, type ReadAnswer } from './search-answer.ts';
import {
  cityName,
  isCatalogCity,
  newPlaceQueries,
  placeQuery,
  searchShares,
  userPrompt,
} from './search-queries.ts';

export type FindOptions = {
  readonly city: string;
  readonly places: readonly NamedPlace[] | null;
  readonly resume: boolean;
};

export type FindDeps<Block> = {
  readonly send: SendMessage<Block>;
  readonly inbox: Inbox;
  readonly evidence: EvidenceStore;
  readonly sources: Sources;
  readonly now: () => Date;
  readonly settings: Settings;
  /** Told before a run that may still be running elsewhere is continued */
  readonly warn: (message: string) => void;
};

export type FindResult = {
  readonly state: 'done' | 'failed' | 'stopped' | 'blocked';
  readonly reason: string | null;
  readonly runId: string | null;
  readonly kept: readonly string[];
  readonly leftOut: readonly LeftOut[];
  readonly evidence: readonly CandidateLines[];
};

type CatalogPlace = Snapshot['cities'][number]['places'][number];

// A request for one named place has this key and the place's position in the list
const NAMED_PLACE_KEY = 'place:';

const placesLineSchema = z.object({ city: z.string(), name: z.string(), address: z.string() });

/** A JSON-lines file of named places. Only name and address go on to the model */
export function parseNamedPlaces(text: string, city: string): NamedPlace[] {
  return text.split('\n').flatMap((line, index) => {
    if (line.trim() === '') return [];
    let entry: z.infer<typeof placesLineSchema>;
    try {
      entry = placesLineSchema.parse(JSON.parse(line));
    } catch (err) {
      throw new Error(`line ${index + 1}: needs city, name and address`, { cause: err });
    }
    if (entry.city !== city) {
      throw new Error(`line ${index + 1}: is of ${entry.city}, not ${city}`);
    }
    return [{ name: entry.name, address: entry.address }];
  });
}

const blocked = (reason: string, runId: string | null = null): FindResult => ({
  state: 'blocked',
  reason,
  runId,
  kept: [],
  leftOut: [],
  evidence: [],
});

/** The named places as the catalog would hold them, or why they cannot be searched */
function checkPlaces(
  city: string,
  places: readonly NamedPlace[],
  today: Date,
): { readonly places: NamedPlace[] } | { readonly reason: string } {
  if (places.length === 0) return { reason: 'the list of places is empty' };
  const parsed = parseCandidates(
    places.map(({ name, address }) => ({ city, name, address })),
    today,
  );
  if (!parsed.ok) {
    const errors = parsed.errors.map((e) => `place ${e.index + 1} ${e.path}: ${e.message}`);
    return { reason: errors.join('; ') };
  }
  return { places: parsed.candidates.map(({ name, address }) => ({ name, address })) };
}

const catalogPlaces = (snapshot: Snapshot | null, city: string): readonly CatalogPlace[] =>
  snapshot?.cities.find((entry) => entry.city === city)?.places ?? [];

const refreshedAt = (place: CatalogPlace) =>
  place.lastRefreshedAt === null ? 0 : Date.parse(place.lastRefreshedAt);

function planCityRequests(
  city: string,
  places: readonly CatalogPlace[],
  today: Date,
): PlannedRequest[] {
  const name = cityName(city);
  const listed = places.filter((place) => place.status === 'listed');
  const shares = searchShares(listed.length);
  const queries = newPlaceQueries(name, today, shares.newPlaces);
  const refresh = [...listed]
    .sort((a, b) => refreshedAt(a) - refreshedAt(b))
    .slice(0, shares.refresh)
    .map((place) => placeQuery(place.name, place.address, name));
  const request = (key: string, list: string[]) => ({
    key,
    queries: list,
    maxUses: list.length,
    place: null,
  });
  return [request('new', queries), ...(refresh.length > 0 ? [request('refresh', refresh)] : [])];
}

const planPlaceRequests = (city: string, places: readonly NamedPlace[]): PlannedRequest[] =>
  places.map((place, index) => ({
    key: `${NAMED_PLACE_KEY}${index}`,
    queries: [placeQuery(place.name, place.address, cityName(city))],
    maxUses: 1,
    place,
  }));

/**
 * One candidate for a named place, under the list's spelling, with or without sources.
 * It takes only what the answer says about that place: a search can also bring other places.
 */
function namedCandidate(city: string, place: NamedPlace, answer: ReadAnswer): FoundCandidate {
  const nameKey = matchKey(place.name);
  const named = answer.reported.filter((reported) => reported.nameKey === nameKey);
  // A single reported place is the one that was asked for, under the page's spelling
  const mine = named.length > 0 || answer.reported.length !== 1 ? named : answer.reported;
  const details = mine.find((reported) => reported.place)?.place;
  return {
    city,
    name: place.name,
    address: place.address,
    nameKey,
    addressKey: matchKey(place.address),
    area: details?.area ?? '',
    dishes: details?.dishes ?? '',
    quote: details?.quote ?? '',
    why: details?.why ?? '',
    sources: uniqueByUrl(mine.flatMap((reported) => reported.sources)),
    catalogPlaceId: null,
  };
}

function completedRequest(
  city: string,
  request: PlannedRequest,
  searches: number,
  answer: ReadAnswer,
): CompletedRequest {
  const { key, place } = request;
  if (place) return { key, searches, kept: [namedCandidate(city, place, answer)], leftOut: [] };
  const kept = answer.kept.map((found) => ({
    ...found,
    sources: [...found.sources],
    catalogPlaceId: null,
  }));
  return { key, searches, kept, leftOut: [...answer.leftOut] };
}

const searchesOf = (turn: TurnResult) =>
  turn.usages.reduce(
    (total, usage) => total + (usage.server_tool_use?.web_search_requests ?? 0),
    0,
  );

/** The real cost replaces the amount set aside, unless nobody knows what the request cost */
async function settle(inbox: Inbox, holdId: string, turn: TurnResult): Promise<void> {
  if (!turn.ok && !turn.costKnown) return;
  if (turn.usages.length === 0) return inbox.releaseLedger(holdId);
  return inbox.settleLedger(holdId, turnCostUsd(turn.usages), searchesOf(turn));
}

/** Sends one request. What it may cost is in the ledger before it is sent */
async function sendRequest<Block>(
  run: RunRecord,
  request: PlannedRequest,
  reserveUsd: number,
  deps: FindDeps<Block>,
): Promise<{ readonly completed: CompletedRequest } | { readonly reason: string }> {
  const holdId = randomUUID();
  const at = deps.now().toISOString();
  const { maxUses } = request;
  await deps.inbox.appendLedger({
    id: holdId,
    at,
    runId: run.id,
    kind: 'claude',
    usd: reserveUsd,
    units: maxUses,
    held: true,
  });
  const prompt = userPrompt(cityName(run.city), request.queries, request.key !== 'new');
  const mayResume = (usages: Parameters<typeof mayContinueTurn>[0]) =>
    mayContinueTurn(usages, reserveUsd);
  const turn = await runSearchTurn(deps.send, { prompt, maxUses, mayResume });
  await settle(deps.inbox, holdId, turn);
  const searches = searchesOf(turn);
  if (!turn.ok) return { reason: turn.reason };
  const answer = readAnswer(turn.text, turn.pages, run.city, deps.now());
  if (!answer) return { reason: 'the answer is unreadable' };
  return { completed: completedRequest(run.city, request, searches, answer) };
}

/** Sends what the run still misses. The returned run is running when nothing is missing */
async function sendMissing<Block>(run: RunRecord, deps: FindDeps<Block>): Promise<RunRecord> {
  let current = run;
  const answered = new Set(run.requests.map((done) => done.key));
  for (const request of run.plan.filter((planned) => !answered.has(planned.key))) {
    const ledger = await deps.inbox.readLedger();
    const reserve = searchReserveUsd(request.maxUses);
    if (!canSpend(ledger, deps.now(), reserve, deps.settings)) {
      return { ...current, state: 'stopped', reason: 'monthly limit' };
    }
    const outcome = await sendRequest(current, request, reserve, deps);
    if ('reason' in outcome) return { ...current, state: 'failed', reason: outcome.reason };
    current = { ...current, requests: [...current.requests, outcome.completed] };
    await deps.inbox.writeRun(current);
  }
  return current;
}

type Decided = { readonly candidate: FoundCandidate } | { readonly leftOut: LeftOut };

/** What the admin already decided, applied to one found candidate. Named places are all kept */
function decide(
  candidate: FoundCandidate,
  request: CompletedRequest,
  places: readonly CatalogPlace[],
  dismissed: readonly Dismissed[],
): Decided {
  const { city, name, nameKey, addressKey } = candidate;
  const leftOut = (reason: string) => ({ leftOut: { name, reason } });
  const held = places.find(
    (place) => matchKey(place.name) === nameKey && matchKey(place.address) === addressKey,
  );
  const kept = { candidate: { ...candidate, catalogPlaceId: held?.id ?? null } };
  if (request.key.startsWith(NAMED_PLACE_KEY)) return kept;
  const isDismissed = dismissed.some(
    (d) => d.city === city && d.nameKey === nameKey && d.addressKey === addressKey,
  );
  if (isDismissed) return leftOut('dismissed by an admin');
  if (held && request.key === 'new') return leftOut('already in the catalog');
  if (held?.status === 'rejected') return leftOut('rejected in the catalog');
  return kept;
}

/** One entry per place, also when two requests found it */
function runCandidates(found: readonly FoundCandidate[]): RunCandidate[] {
  const byPlace = new Map(found.map((c) => [`${c.nameKey}|${c.addressKey}`, c]));
  return [...byPlace.values()].map(({ nameKey, addressKey, name, address, catalogPlaceId }) => ({
    nameKey,
    addressKey,
    name,
    address,
    inCatalog: catalogPlaceId !== null,
  }));
}

/** Applies the admin's decisions, merges into the waiting list, and records who is gathered for */
async function finishSearch<Block>(run: RunRecord, deps: FindDeps<Block>): Promise<RunRecord> {
  const places = catalogPlaces(await deps.inbox.readSnapshot(), run.city);
  const dismissed = await deps.inbox.readDismissed();
  const decided = run.requests.flatMap((request) =>
    request.kept.map((candidate) => decide(candidate, request, places, dismissed)),
  );
  const found = decided.flatMap((d) => ('candidate' in d ? [d.candidate] : []));
  const leftOut = [
    ...run.requests.flatMap((request) => request.leftOut),
    ...decided.flatMap((d) => ('leftOut' in d ? [d.leftOut] : [])),
  ];
  const waiting = await deps.inbox.readWaiting(run.city);
  await deps.inbox.writeWaiting(run.city, mergeWaiting(waiting, found, run.id, deps.now()));
  const candidates = runCandidates(found);
  const summary = {
    kept: candidates.map((candidate) => candidate.name),
    leftOut,
    searches: run.requests.reduce((total, request) => total + request.searches, 0),
    usd: runCostUsd(await deps.inbox.readLedger(), run.id),
  };
  const searched = { ...run, candidates, summary };
  // Before the first evidence call: a summary means "the searches are merged", also after a crash
  await deps.inbox.writeRun(searched);
  return searched;
}

/** Evidence for every candidate of the run that the catalog does not hold, until a limit stops it */
async function gatherAll<Block>(run: RunRecord, deps: FindDeps<Block>): Promise<RunRecord> {
  for (const candidate of run.candidates.filter((c) => !c.inCatalog)) {
    const gathered = await gatherEvidence(run, { ...candidate, city: run.city }, deps);
    if (gathered.state === 'stopped') return { ...run, state: 'stopped', reason: gathered.reason };
  }
  return { ...run, state: 'done' };
}

const STILL_RUNNING_WARNING =
  'This run did not end properly. Continue it only when the command that started it is no longer running: two commands on one run would count and pay twice.';
const NO_LOOKUPS_LEFT =
  'fewer than two Google lookups are left for today (the day ends at midnight Pacific time): nothing was started';

/**
 * Of the city's runs whose searches were merged, the newest one, when it ended unexpectedly. An
 * older one is not taken up again once a later run got that far: it would start spending on
 * candidates nobody was asking about any more. A later run that never merged closes no window.
 */
function interruptedRun(runs: readonly RunRecord[], city: string): RunRecord | undefined {
  const [newest] = runs
    .filter((run) => run.city === city && run.summary !== null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return newest?.state === 'running' ? newest : undefined;
}

/** A new run, the stopped one to continue, or why neither may happen */
async function claimRun<Block>(
  options: FindOptions,
  deps: FindDeps<Block>,
): Promise<{ readonly run: RunRecord } | { readonly refused: FindResult }> {
  const { city, places, resume } = options;
  if (!isCatalogCity(city)) return { refused: blocked(`unknown city: ${city}`) };
  const runs = await deps.inbox.readRuns();
  const stopped = runs.find((run) => run.state === 'stopped');
  if (resume) {
    if (stopped && stopped.city !== city) {
      return { refused: blocked(`the stopped run is for ${stopped.city}`, stopped.id) };
    }
    const toContinue = stopped ?? interruptedRun(runs, city);
    if (!toContinue) return { refused: blocked('there is no stopped run to resume') };
    if (toContinue.state === 'running') deps.warn(STILL_RUNNING_WARNING);
    return { run: { ...toContinue, state: 'running', reason: null } };
  }
  if (stopped) {
    const reason = `a run for ${stopped.city} is stopped: continue it with --resume`;
    return { refused: blocked(reason, stopped.id) };
  }
  const today = deps.now();
  if (deps.sources.findListings !== null) {
    const ledger = await deps.inbox.readLedger();
    if (unitsLeftToday(ledger, 'places', today, deps.settings) < MAX_REQUESTS) {
      return { refused: blocked(NO_LOOKUPS_LEFT) };
    }
  }
  const checked = places ? checkPlaces(city, places, today) : null;
  if (checked && 'reason' in checked) return { refused: blocked(checked.reason) };
  const plan = checked
    ? planPlaceRequests(city, checked.places)
    : planCityRequests(city, catalogPlaces(await deps.inbox.readSnapshot(), city), today);
  const run: RunRecord = {
    id: `${today.toISOString().replace(/\D/g, '')}-${randomUUID().slice(0, 8)}`,
    city,
    mode: checked ? 'places' : 'city',
    startedAt: today.toISOString(),
    finishedAt: null,
    state: 'running',
    reason: null,
    plan,
    requests: [],
    candidates: [],
    summary: null,
  };
  return { run };
}

/** A broken file is found before money is spent, not after */
async function checkInboxFiles(city: string, inbox: Inbox): Promise<void> {
  await Promise.all([inbox.readWaiting(city), inbox.readDismissed(), inbox.readSnapshot()]);
}

/** The searches that are still missing, then the merge. A run that has its summary did both. */
async function search<Block>(run: RunRecord, deps: FindDeps<Block>): Promise<RunRecord> {
  if (run.summary !== null) return run;
  const sent = await sendMissing(run, deps);
  return sent.state === 'running' ? finishSearch(sent, deps) : sent;
}

export async function runFind<Block>(
  options: FindOptions,
  deps: FindDeps<Block>,
): Promise<FindResult> {
  // First of all, and whatever happens to this run: texts older than 30 days go, in every city
  await deps.evidence.deleteOldTexts(deps.now());
  const claim = await claimRun(options, deps);
  if ('refused' in claim) return claim.refused;
  await checkInboxFiles(claim.run.city, deps.inbox);
  await deps.inbox.writeRun(claim.run);
  const searched = await search(claim.run, deps);
  const ended = searched.state === 'running' ? await gatherAll(searched, deps) : searched;
  const finishedAt = ended.state === 'stopped' ? null : deps.now().toISOString();
  // Written again at the end, so that the run's record holds the cost of its evidence too
  const usd = runCostUsd(await deps.inbox.readLedger(), ended.id);
  const summary = ended.summary && { ...ended.summary, usd };
  await deps.inbox.writeRun({ ...ended, finishedAt, summary });
  const state = ended.state === 'running' ? 'failed' : ended.state;
  return {
    state,
    reason: ended.reason,
    runId: ended.id,
    kept: summary?.kept ?? [],
    leftOut: summary?.leftOut ?? [],
    evidence: linesOf(
      ended.candidates,
      await deps.inbox.readWaiting(ended.city),
      await deps.evidence.readCity(ended.city),
    ),
  };
}
