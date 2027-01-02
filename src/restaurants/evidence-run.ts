// One candidate through the evidence steps: what is asked, in which order, within which limits,
// and what is saved after each step (specs/features/restaurant-curation.md, "Gathering Evidence
// in a Run"). Every call that is limited or paid is in the spending record before it is sent.
import { randomUUID } from 'node:crypto';

import { cleanText } from './candidate.ts';
import type { FoundListing, VideoDetails, VideoHit } from './evidence.ts';
import {
  isRead,
  keptOf,
  type CandidateKey,
  type EvidenceRecord,
  type EvidenceStore,
  type ReadVideoEntry,
  type VideoEntry,
} from './evidence-store.ts';
import type { Inbox, LedgerEntry } from './inbox.ts';
import { resolvePlace, type Place } from './place-match.ts';
import type { Answer } from './provider.ts';
import {
  canSpend,
  claudeCostUsd,
  geminiCostUsd,
  MAX_REQUESTS,
  unitsLeftToday,
  VIDEO_REQUEST_RESERVE_USD,
  WARNINGS_RESERVE_USD,
  type Settings,
} from './spending.ts';
import { minutesRead, type VideoRead, type VideoReadResult } from './video.ts';
import { hasStrongPaymentSign, judgeVideo, keepReading, type HandledVideo } from './video-match.ts';
import { readWarnings, type SendWarnings, type Warning } from './warnings.ts';

/** The outside sources with their keys bound. Null: the key is not set. */
export type Sources = {
  readonly findListings: ((place: Place) => Promise<Answer<readonly FoundListing[]>>) | null;
  readonly youtube: {
    readonly findVideos: (place: Place, now: Date) => Promise<Answer<readonly VideoHit[]>>;
    readonly videoDetails: (videoId: string) => Promise<Answer<VideoDetails>>;
    readonly videoComments: (videoId: string) => Promise<Answer<readonly string[]>>;
  } | null;
  readonly readVideo:
    | ((place: Place, video: { videoId: string; description: string }) => Promise<VideoReadResult>)
    | null;
  readonly sendWarnings: SendWarnings;
};

export type EvidenceDeps = {
  readonly inbox: Inbox;
  readonly evidence: EvidenceStore;
  readonly sources: Sources;
  readonly now: () => Date;
  readonly settings: Settings;
};

export type GatheredCandidate = CandidateKey & { readonly name: string; readonly address: string };
export type Gathered =
  { readonly state: 'done' } | { readonly state: 'stopped'; readonly reason: string };

type RunRef = { readonly id: string; readonly city: string };
type Context = EvidenceDeps & { readonly run: RunRef; readonly place: Place };
type Stepped = { readonly record: EvidenceRecord } | { readonly stopped: string };
type Step = (record: EvidenceRecord, context: Context) => Promise<Stepped>;

const KEY_NOT_SET = 'key not set';
const TEXTS_DELETED = 'texts deleted';
const UNREADABLE_IN_A_ROW = 2;

const unavailable = (context: Context, reason: string) =>
  ({ state: 'unavailable', at: context.now().toISOString(), reason }) as const;

async function saved(record: EvidenceRecord, context: Context): Promise<Stepped> {
  await context.evidence.write(record);
  return { record };
}

/** Writes what a call may cost and count before it is sent, and returns the entry's id */
async function setAside(
  context: Context,
  kind: LedgerEntry['kind'],
  usd: number,
  units: number,
): Promise<string> {
  const id = randomUUID();
  const at = context.now().toISOString();
  await context.inbox.appendLedger({ id, at, runId: context.run.id, kind, usd, units, held: true });
  return id;
}

const googleStep: Step = async (record, context) => {
  if (record.google !== null) return { record };
  const { findListings } = context.sources;
  if (!findListings)
    return saved({ ...record, google: unavailable(context, KEY_NOT_SET) }, context);
  const ledger = await context.inbox.readLedger();
  if (unitsLeftToday(ledger, 'places', context.now(), context.settings) < MAX_REQUESTS) {
    return { stopped: 'daily allowance: Google lookups' };
  }
  const holdId = await setAside(context, 'places', 0, MAX_REQUESTS);
  const found = await findListings(context.place);
  await (found.requests === 0
    ? context.inbox.releaseLedger(holdId)
    : context.inbox.settleLedger(holdId, 0, found.requests));
  if (!found.ok) return saved({ ...record, google: unavailable(context, found.reason) }, context);
  const resolution = resolvePlace(context.place, found.value);
  const taken = resolution.outcome === 'taken';
  const google = {
    state: 'found' as const,
    at: context.now().toISOString(),
    listings: found.value.map((listing) => ({ ...listing, reviews: [...listing.reviews] })),
    textsDeleted: false,
    resolution: {
      outcome: resolution.outcome,
      placeId: taken ? resolution.listing.placeId : null,
      reason: taken ? null : resolution.reason,
      detail: taken ? '' : resolution.detail,
      marks: taken ? [...resolution.marks] : [],
    },
  };
  return saved({ ...record, google }, context);
};

const videoSearchStep: Step = async (record, context) => {
  if (record.videoSearch !== null) return { record };
  const { youtube } = context.sources;
  if (!youtube)
    return saved({ ...record, videoSearch: unavailable(context, KEY_NOT_SET) }, context);
  const found = await youtube.findVideos(context.place, context.now());
  const videoSearch = found.ok
    ? { state: 'found' as const, at: context.now().toISOString(), hits: [...found.value] }
    : unavailable(context, found.reason);
  return saved({ ...record, videoSearch }, context);
};

/** A video as the reading rules see it. One that could not be read is "no". */
const handled = (video: VideoEntry): HandledVideo =>
  isRead(video) ? video : { verdict: 'no', nameRelation: 'none', strongPaymentSign: false };

/** What a read leaves in the spending record: its real cost, nothing, or the amount set aside */
async function settleRead(
  context: Context,
  holdId: string,
  read: VideoReadResult,
  minutes: number,
): Promise<void> {
  if (!read.ok && read.refused) return context.inbox.releaseLedger(holdId);
  const cost = geminiCostUsd(read.usage);
  if (cost === null) return; // nobody knows what it cost: it stays at the amount set aside
  return context.inbox.settleLedger(holdId, cost * read.requests, minutes * read.requests);
}

type ReadNext = { readonly entry: VideoEntry } | { readonly stopped: string };

async function readNext(hit: VideoHit, context: Context): Promise<ReadNext> {
  const { youtube, readVideo } = context.sources;
  const failed = (reason: string): ReadNext => ({
    entry: { ...hit, ...unavailable(context, reason) },
  });
  if (!youtube || !readVideo) return failed(KEY_NOT_SET);
  const details = await youtube.videoDetails(hit.videoId);
  if (!details.ok) return failed(details.reason);
  const { seconds, description } = details.value;
  const minutes = minutesRead(seconds);
  const ledger = await context.inbox.readLedger();
  const { settings } = context;
  if (unitsLeftToday(ledger, 'video', context.now(), settings) < minutes * MAX_REQUESTS) {
    return { stopped: 'daily allowance: video minutes' };
  }
  const reserve = VIDEO_REQUEST_RESERVE_USD * MAX_REQUESTS;
  if (!canSpend(ledger, context.now(), reserve, settings)) return { stopped: 'monthly limit' };
  const holdId = await setAside(context, 'video', reserve, minutes * MAX_REQUESTS);
  const read = await readVideo(context.place, { videoId: hit.videoId, description });
  await settleRead(context, holdId, read, minutes);
  if (!read.ok) return failed(read.reason);
  return { entry: readEntry(hit, details.value, read.value, context) };
}

/** A video that was read, with what the rules make of it */
function readEntry(
  hit: VideoHit,
  { seconds, description, paidLabel }: VideoDetails,
  { reading, signs, shown }: VideoRead,
  context: Context,
): ReadVideoEntry {
  const judgement = judgeVideo(context.place, reading);
  return {
    ...hit,
    state: 'read',
    at: context.now().toISOString(),
    seconds,
    paidLabel,
    description,
    textsDeleted: false,
    reading,
    signs,
    shown: {
      ...shown,
      dishes: [...shown.dishes],
      positives: [...shown.positives],
      negatives: [...shown.negatives],
    },
    verdict: judgement.verdict,
    nameRelation: judgement.nameRelation,
    judgeReason: judgement.reason,
    locationByAreaOnly: judgement.locationByAreaOnly,
    strongPaymentSign: hasStrongPaymentSign({ ...signs, paidPromotionLabel: paidLabel ?? false }),
    comments: null,
  };
}

/** Why no further video is read, or null when the next one is */
function readingEnd(record: EvidenceRecord, context: Context, next: VideoHit | undefined) {
  const lastOnes = record.videos.slice(-UNREADABLE_IN_A_ROW);
  const [last] = lastOnes.slice(-1);
  const inARow = lastOnes.length === UNREADABLE_IN_A_ROW && lastOnes.every((v) => !isRead(v));
  if (inARow && last && !isRead(last)) return unavailable(context, last.reason);
  if (!next || !keepReading(record.videos.map(handled))) {
    return { state: 'finished' as const, at: context.now().toISOString() };
  }
  return null;
}

const videosStep: Step = async (record, context) => {
  if (record.videoReading !== null) return { record };
  const close = (videoReading: EvidenceRecord['videoReading']) =>
    saved({ ...record, videoReading }, context);
  if (record.videoSearch?.state !== 'found') return close(unavailable(context, 'no video search'));
  if (!context.sources.readVideo) return close(unavailable(context, KEY_NOT_SET));
  const seen = new Set(record.videos.map((video) => video.videoId));
  const next = record.videoSearch.hits.find((hit) => !seen.has(hit.videoId));
  const end = readingEnd(record, context, next);
  if (end !== null || next === undefined) return close(end);
  const read = await readNext(next, context);
  if ('stopped' in read) return read;
  const advanced = await saved({ ...record, videos: [...record.videos, read.entry] }, context);
  return 'record' in advanced ? videosStep(advanced.record, context) : advanced;
};

const commentsStep: Step = async (record, context) => {
  const waiting = keptOf(record).find((video) => video.comments === null);
  if (waiting === undefined) return { record };
  const { youtube } = context.sources;
  const found = youtube ? await youtube.videoComments(waiting.videoId) : null;
  const at = context.now().toISOString();
  const comments =
    found === null
      ? unavailable(context, KEY_NOT_SET)
      : found.ok
        ? { state: 'found' as const, at, texts: [...found.value], textsDeleted: false }
        : unavailable(context, found.reason);
  const videos = record.videos.map((video) =>
    video.videoId === waiting.videoId && isRead(video) ? { ...video, comments } : video,
  );
  const advanced = await saved({ ...record, videos }, context);
  return 'record' in advanced ? commentsStep(advanced.record, context) : advanced;
};

/** The texts warnings are read from, or null when one of them was deleted */
function warningTexts(record: EvidenceRecord) {
  const { google } = record;
  const taken = google?.state === 'found' ? google.resolution.placeId : null;
  const listing =
    google?.state === 'found' ? google.listings.find((l) => l.placeId === taken) : undefined;
  const comments = keptOf(record).flatMap((video) =>
    video.comments?.state === 'found' ? [video.comments] : [],
  );
  const deleted =
    (listing !== undefined && google?.state === 'found' && google.textsDeleted) ||
    comments.some((part) => part.textsDeleted);
  if (deleted) return null;
  return { reviews: listing?.reviews ?? [], comments: comments.flatMap((part) => part.texts) };
}

const warningsStep: Step = async (record, context) => {
  if (record.warnings !== null) return { record };
  const texts = warningTexts(record);
  if (texts === null) {
    return saved({ ...record, warnings: unavailable(context, TEXTS_DELETED) }, context);
  }
  const read = (warnings: readonly Warning[]) =>
    saved(
      {
        ...record,
        warnings: {
          state: 'read' as const,
          at: context.now().toISOString(),
          warnings: [...warnings],
          textsDeleted: false,
        },
      },
      context,
    );
  if (![...texts.reviews, ...texts.comments].some((text) => cleanText(text) !== ''))
    return read([]);
  const ledger = await context.inbox.readLedger();
  if (!canSpend(ledger, context.now(), WARNINGS_RESERVE_USD, context.settings)) {
    return { stopped: 'monthly limit' };
  }
  const holdId = await setAside(context, 'claude', WARNINGS_RESERVE_USD, 0);
  const result = await readWarnings(texts, context.sources.sendWarnings);
  if (result.usage !== null) {
    await context.inbox.settleLedger(holdId, claudeCostUsd(result.usage), 0);
  } else if (result.ok || result.costKnown) {
    await context.inbox.releaseLedger(holdId);
  }
  if (!result.ok)
    return saved({ ...record, warnings: unavailable(context, result.reason) }, context);
  return read(result.warnings);
};

const STEPS: readonly Step[] = [
  googleStep,
  videoSearchStep,
  videosStep,
  commentsStep,
  warningsStep,
];

/** A source that did not answer, as opposed to one video or to texts that were deleted */
export function hasUnavailableSource(record: EvidenceRecord): boolean {
  const { google, videoSearch, videoReading, warnings } = record;
  const parts = [
    google,
    videoSearch,
    videoReading,
    ...keptOf(record).map((video) => video.comments),
  ];
  if (parts.some((part) => part?.state === 'unavailable')) return true;
  return warnings?.state === 'unavailable' && warnings.reason !== TEXTS_DELETED;
}

const allKeysSet = ({ findListings, youtube, readVideo }: Sources) =>
  findListings !== null && youtube !== null && readVideo !== null;

function fresh(context: Context, candidate: GatheredCandidate, attempt: 1 | 2): EvidenceRecord {
  const { city, nameKey, addressKey, name, address } = candidate;
  return {
    city,
    nameKey,
    addressKey,
    name,
    address,
    runId: context.run.id,
    attempt,
    startedAt: context.now().toISOString(),
    finishedAt: null,
    google: null,
    videoSearch: null,
    videos: [],
    videoReading: null,
    warnings: null,
  };
}

/** The record this run works on, or null when what is there is to be left alone */
async function openRecord(
  candidate: GatheredCandidate,
  context: Context,
): Promise<EvidenceRecord | null> {
  const existing = await context.evidence.read(candidate);
  const { id } = context.run;
  if (existing?.runId === id) return existing;
  const opened = ((): EvidenceRecord | null => {
    if (existing === null) return fresh(context, candidate, 1);
    if (existing.runId > id) return null; // a newer run owns it
    if (existing.finishedAt === null) return { ...existing, runId: id };
    const again = hasUnavailableSource(existing) && existing.attempt === 1;
    return again && allKeysSet(context.sources) ? fresh(context, candidate, 2) : null;
  })();
  if (opened !== null) await context.evidence.write(opened);
  return opened;
}

/** Gathers what is still missing for one candidate. Stops when a limit has no room. */
export async function gatherEvidence(
  run: RunRef,
  candidate: GatheredCandidate,
  deps: EvidenceDeps,
): Promise<Gathered> {
  const { city, name, address } = candidate;
  const context: Context = { ...deps, run, place: { city, name, address } };
  const opened = await openRecord(candidate, context);
  if (opened === null || opened.finishedAt !== null) return { state: 'done' };
  let record = opened;
  for (const step of STEPS) {
    const stepped = await step(record, context);
    if ('stopped' in stepped) return { state: 'stopped', reason: stepped.stopped };
    record = stepped.record;
  }
  await deps.evidence.write({ ...record, finishedAt: deps.now().toISOString() });
  return { state: 'done' };
}
