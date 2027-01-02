// One file per candidate with the evidence gathered for it, and the deletion of its texts
// (specs/features/restaurant-curation.md, "Gathering Evidence in a Run")
import { createHash } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import {
  cityKey,
  isMissing,
  listJsonFiles,
  readJson,
  replaceFile,
  time,
  writeFlushed,
  type WriteText,
} from './inbox.ts';
import { keptVideos } from './video-match.ts';

const TEXT_DAYS = 30;
const MS_PER_DAY = 86_400_000;

const unavailable = z.strictObject({
  state: z.literal('unavailable'),
  at: time,
  reason: z.string(),
});

const listingSchema = z.strictObject({
  placeId: z.string(),
  name: z.string(),
  address: z.string(),
  rating: z.number().nullable(),
  ratingCount: z.number().nullable(),
  status: z.string(),
  mapsUrl: z.string(),
  reviews: z.array(z.string()),
});

const googleSchema = z.union([
  z.strictObject({
    state: z.literal('found'),
    at: time,
    listings: z.array(listingSchema),
    textsDeleted: z.boolean(),
    resolution: z.strictObject({
      outcome: z.enum(['taken', 'to_admin']),
      placeId: z.string().nullable(), // of the taken listing
      reason: z.string().nullable(),
      detail: z.string(),
      marks: z.array(z.string()),
    }),
  }),
  unavailable,
]);

const hitShape = {
  videoId: z.string(),
  title: z.string(),
  channel: z.string(),
  publishedAt: z.string(),
};

const videoSearchSchema = z.union([
  z.strictObject({ state: z.literal('found'), at: time, hits: z.array(z.strictObject(hitShape)) }),
  unavailable,
]);

const commentsSchema = z.union([
  z.strictObject({
    state: z.literal('found'),
    at: time,
    texts: z.array(z.string()),
    textsDeleted: z.boolean(),
  }),
  unavailable,
]);

const readVideoSchema = z.strictObject({
  ...hitShape,
  state: z.literal('read'),
  at: time,
  seconds: z.number().nullable(),
  paidLabel: z.boolean().nullable(),
  description: z.string(),
  textsDeleted: z.boolean(),
  reading: z.strictObject({
    nameHeard: z.string(),
    streetHeard: z.string(),
    areaHeard: z.string(),
    areaFits: z.boolean(),
    mainlyOneEatery: z.boolean(),
  }),
  signs: z.strictObject({
    statedSponsorship: z.boolean(),
    discountOrBooking: z.boolean(),
    priceOrBillShown: z.boolean(),
  }),
  shown: z.strictObject({
    summary: z.string(),
    dishes: z.array(z.strictObject({ name: z.string(), price: z.string() })),
    positives: z.array(z.string()),
    negatives: z.array(z.string()),
    closureSigns: z.string(),
  }),
  verdict: z.enum(['yes', 'unconfirmed', 'no']),
  nameRelation: z.enum(['full', 'close', 'none', 'different']),
  judgeReason: z.string(),
  locationByAreaOnly: z.boolean(),
  strongPaymentSign: z.boolean(),
  comments: commentsSchema.nullable(), // null: not asked for
});

const videoSchema = z.union([
  readVideoSchema,
  z.strictObject({ ...hitShape, ...unavailable.shape }),
]);

const warningsSchema = z.union([
  z.strictObject({
    state: z.literal('read'),
    at: time,
    warnings: z.array(
      z.strictObject({
        kind: z.enum(['closed', 'moved', 'illness', 'overcharging', 'advertisement']),
        quote: z.string(),
      }),
    ),
    textsDeleted: z.boolean(),
  }),
  unavailable,
]);

const evidenceSchema = z.strictObject({
  city: cityKey,
  nameKey: z.string(),
  addressKey: z.string(),
  name: z.string(),
  address: z.string(),
  runId: z.string(),
  attempt: z.union([z.literal(1), z.literal(2)]),
  startedAt: time,
  finishedAt: time.nullable(),
  // null in each part below: not asked yet
  google: googleSchema.nullable(),
  videoSearch: videoSearchSchema.nullable(),
  videos: z.array(videoSchema), // by video id, in the order they were handled
  videoReading: z
    .union([z.strictObject({ state: z.literal('finished'), at: time }), unavailable])
    .nullable(),
  warnings: warningsSchema.nullable(),
});

export type EvidenceRecord = z.infer<typeof evidenceSchema>;
export type VideoEntry = EvidenceRecord['videos'][number];
export type ReadVideoEntry = z.infer<typeof readVideoSchema>;
export type CandidateKey = Pick<EvidenceRecord, 'city' | 'nameKey' | 'addressKey'>;

export const isRead = (video: VideoEntry): video is ReadVideoEntry => video.state === 'read';

/** The videos of a record that are kept: every "yes", or else the one unconfirmed video */
export const keptOf = (record: EvidenceRecord): readonly ReadVideoEntry[] =>
  keptVideos(record.videos.filter(isRead));

type TextPart = { readonly at: string; readonly textsDeleted: boolean };
/** Whether a part's texts are due to go: only a part that still holds a text is ever marked */
type Due = (part: TextPart, hasText: boolean) => boolean;

function withoutReviews(google: EvidenceRecord['google'], due: Due): EvidenceRecord['google'] {
  if (google?.state !== 'found') return google;
  const hasText = google.listings.some((listing) => listing.reviews.length > 0);
  if (!due(google, hasText)) return google;
  const listings = google.listings.map((listing) => ({ ...listing, reviews: [] }));
  return { ...google, textsDeleted: true, listings };
}

function withoutVideoTexts(video: VideoEntry, due: Due): VideoEntry {
  if (!isRead(video)) return video;
  const { comments } = video;
  const commentsDue = comments?.state === 'found' && due(comments, comments.texts.length > 0);
  const descriptionDue = due(video, video.description !== '');
  if (!commentsDue && !descriptionDue) return video;
  return {
    ...video,
    ...(descriptionDue ? { description: '', textsDeleted: true } : {}),
    comments:
      comments?.state === 'found' && commentsDue
        ? { ...comments, texts: [], textsDeleted: true }
        : comments,
  };
}

function withoutQuotes(warnings: EvidenceRecord['warnings'], due: Due): EvidenceRecord['warnings'] {
  if (warnings?.state !== 'read') return warnings;
  const hasText = warnings.warnings.some((warning) => warning.quote !== '');
  if (!due(warnings, hasText)) return warnings;
  const kinds = warnings.warnings.map(({ kind }) => ({ kind, quote: '' }));
  return { ...warnings, textsDeleted: true, warnings: kinds };
}

/**
 * The record without the texts that were fetched 30 days ago or earlier: reviews, descriptions,
 * comments and the sentences of warnings. The same object comes back when nothing is that old.
 */
export function withoutOldTexts(record: EvidenceRecord, now: Date): EvidenceRecord {
  const isOld = (at: string) => now.getTime() - Date.parse(at) >= TEXT_DAYS * MS_PER_DAY;
  const due: Due = (part, hasText) => hasText && !part.textsDeleted && isOld(part.at);
  const google = withoutReviews(record.google, due);
  const videos = record.videos.map((video) => withoutVideoTexts(video, due));
  const warnings = withoutQuotes(record.warnings, due);
  const unchanged =
    google === record.google &&
    warnings === record.warnings &&
    videos.every((video, index) => video === record.videos[index]);
  return unchanged ? record : { ...record, google, videos, warnings };
}

const fileName = ({ nameKey, addressKey }: CandidateKey) =>
  `${createHash('sha256').update(`${nameKey}|${addressKey}`).digest('hex').slice(0, 16)}.json`;

async function listFolders(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
}

export function openEvidenceStore(dir: string, write: WriteText = writeFlushed) {
  const root = path.join(dir, 'evidence');
  const cityFolder = (city: string) => path.join(root, cityKey.parse(city));
  const fileOf = (key: CandidateKey) => path.join(cityFolder(key.city), fileName(key));

  const readCity = async (city: string): Promise<EvidenceRecord[]> => {
    const folder = cityFolder(city);
    const files = await listJsonFiles(folder);
    const records = await Promise.all(
      files.map((name) => readJson(evidenceSchema, path.join(folder, name))),
    );
    return records.filter((record) => record !== null);
  };
  const writeRecord = (record: EvidenceRecord) =>
    replaceFile(
      fileOf(record),
      `${JSON.stringify(evidenceSchema.parse(record), null, 2)}\n`,
      write,
    );

  return {
    read: (key: CandidateKey) => readJson(evidenceSchema, fileOf(key)),
    write: writeRecord,
    readCity,
    remove: (key: CandidateKey) => rm(fileOf(key), { force: true }),
    /** Deletes the texts that are 30 days old or older, in every city. Returns how many records changed. */
    async deleteOldTexts(now: Date): Promise<number> {
      const cities = await listFolders(root);
      const records = (await Promise.all(cities.map(readCity))).flat();
      const changed = records
        .map((record) => ({ before: record, after: withoutOldTexts(record, now) }))
        .filter(({ before, after }) => after !== before);
      await Promise.all(changed.map(({ after }) => writeRecord(after)));
      return changed.length;
    },
  };
}

export type EvidenceStore = ReturnType<typeof openEvidenceStore>;
