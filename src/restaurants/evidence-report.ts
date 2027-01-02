// What the gathered evidence says about a candidate: its score, and the lines a run prints
// (specs/features/restaurant-curation.md, "Gathering Evidence in a Run" and "Score"). Pure.
import { cleanText } from './candidate.ts';
import { isClosed } from './evidence.ts';
import { isRead, keptOf, type EvidenceRecord } from './evidence-store.ts';
import type { FoundSource, RunCandidate, WaitingCandidate } from './inbox.ts';
import { scoreCandidate, type ScoreInput } from './score.ts';

type Sourced = { readonly sources: readonly FoundSource[] };
export type CandidateLines = { readonly name: string; readonly lines: readonly string[] };

const takenListing = ({ google }: EvidenceRecord) =>
  google?.state === 'found'
    ? google.listings.find((listing) => listing.placeId === google.resolution.placeId)
    : undefined;

/** The score's input as code found it, before an admin confirmed a date or a video */
export function scoreInputOf(candidate: Sourced, record: EvidenceRecord): ScoreInput {
  const listing = takenListing(record);
  return {
    rating: listing?.rating ?? null,
    ratingCount: listing?.ratingCount ?? null,
    closed: listing !== undefined && isClosed(listing.status),
    // A date the model suggested without saying what it rests on is no date
    articles: candidate.sources.map(({ site, title, suggestedDate, dateBasis }) => ({
      site,
      title,
      date: dateBasis === null ? null : suggestedDate,
      dateConfirmed: false,
    })),
    videos: keptOf(record).map(({ publishedAt, verdict, strongPaymentSign }) => ({
      publishedOn: publishedAt,
      verdict,
      confirmed: false,
      strongPaymentSign,
    })),
  };
}

export const evidenceKey = (place: { readonly nameKey: string; readonly addressKey: string }) =>
  `${place.nameKey}|${place.addressKey}`;

/**
 * For each candidate whose taken listing another candidate of the city took too: the name of the
 * first other one. Joining them is the admin's decision, so this only tells.
 */
export function sameGooglePlaces(records: readonly EvidenceRecord[]): ReadonlyMap<string, string> {
  const taken = records.flatMap((record) => {
    const placeId = takenListing(record)?.placeId;
    return placeId === undefined ? [] : [{ record, placeId }];
  });
  return new Map(
    taken.flatMap(({ record, placeId }) => {
      const other = taken.find((t) => t.placeId === placeId && t.record !== record);
      return other ? [[evidenceKey(record), other.record.name] as const] : [];
    }),
  );
}

const watchUrl = (videoId: string) =>
  `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;

// Names, addresses and reasons come from outside: cleanText keeps each on one line and takes
// control characters out, so that nothing can redraw the terminal

function googleLines(record: EvidenceRecord): string[] {
  const { google } = record;
  if (google === null) return [];
  if (google.state === 'unavailable') return [`Google unavailable: ${cleanText(google.reason)}`];
  const listing = takenListing(record);
  const { reason, detail, marks } = google.resolution;
  if (!listing) {
    const why = [reason, detail].filter(Boolean).join(': ');
    return [`Google: to the admin (${why}), ${google.listings.length} listings suggested`];
  }
  const rated =
    listing.rating === null ? 'no rating' : `${listing.rating} from ${listing.ratingCount}`;
  const marked = marks.length > 0 ? ` [${marks.join(', ')}]` : '';
  const closed = isClosed(listing.status) ? ', closed according to Google' : '';
  const named = `${cleanText(listing.name)}, ${cleanText(listing.address)}`;
  return [`Google: ${named} (${rated})${marked}${closed}`];
}

function keptVideoLines(record: EvidenceRecord): string[] {
  return keptOf(record).flatMap((video) => {
    const paid = video.strongPaymentSign ? ', strong sign of payment' : '';
    const line = `video ${video.verdict}${paid}: ${watchUrl(video.videoId)} (${video.judgeReason})`;
    const { comments } = video;
    return comments?.state === 'unavailable'
      ? [line, `  comments unavailable: ${cleanText(comments.reason)}`]
      : [line];
  });
}

function videoLines(record: EvidenceRecord): string[] {
  const { videoSearch, videoReading } = record;
  if (videoSearch === null) return [];
  if (videoSearch.state === 'unavailable') {
    return [`video search unavailable: ${cleanText(videoSearch.reason)}`];
  }
  const kept = keptVideoLines(record);
  if (videoReading?.state === 'unavailable') {
    // The results nobody judged stay links for the admin to open
    const read = new Set(record.videos.filter(isRead).map((video) => video.videoId));
    const links = videoSearch.hits
      .filter((hit) => !read.has(hit.videoId))
      .map((hit) => `  video link, unjudged: ${watchUrl(hit.videoId)}`);
    return [...kept, `videos unavailable: ${cleanText(videoReading.reason)}`, ...links];
  }
  return kept.length > 0 ? kept : [`no video kept, of ${record.videos.length} handled`];
}

/** Whether there was any review or comment that warnings could be read from */
function hadTexts(record: EvidenceRecord): boolean {
  const { google } = record;
  const listing = takenListing(record);
  // Only a taken listing's reviews are ever read: those of a suggestion do not count
  const reviewsThere =
    listing !== undefined &&
    (listing.reviews.length > 0 || (google?.state === 'found' && google.textsDeleted));
  const commentsThere = keptOf(record).some(
    ({ comments }) =>
      comments?.state === 'found' && (comments.texts.length > 0 || comments.textsDeleted),
  );
  return reviewsThere || commentsThere;
}

function warningLines(record: EvidenceRecord): string[] {
  const { warnings } = record;
  if (warnings === null) return [];
  if (warnings.state === 'unavailable') {
    return [`warnings unavailable: ${cleanText(warnings.reason)}`];
  }
  const kinds = warnings.warnings.map((warning) => warning.kind);
  if (kinds.length > 0) return [`warnings: ${kinds.join(', ')}`];
  return [hadTexts(record) ? 'no warnings' : 'no texts to read for warnings'];
}

/** The lines a run prints for one candidate. No score while the evidence is not finished. */
export function describeEvidence(
  candidate: Sourced,
  record: EvidenceRecord | null,
  sameGooglePlaceAs: string | null,
): string[] {
  if (record === null) return ['evidence not finished: no score'];
  const same =
    sameGooglePlaceAs === null ? [] : [`same Google place as ${cleanText(sameGooglePlaceAs)}`];
  const lines = [...googleLines(record), ...same, ...videoLines(record), ...warningLines(record)];
  if (record.finishedAt === null) return [...lines, 'evidence not finished: no score'];
  const score = scoreCandidate(scoreInputOf(candidate, record));
  const partial = score.partial ? ', partial' : '';
  const reasons = score.reasons.map((reason) => `  ${cleanText(reason)}`);
  return [...lines, `score ${score.total} of ${score.outOf}${partial}`, ...reasons];
}

/** The lines for every candidate of a run, in the run's order */
export function linesOf(
  candidates: readonly RunCandidate[],
  waiting: readonly WaitingCandidate[],
  records: readonly EvidenceRecord[],
): CandidateLines[] {
  const same = sameGooglePlaces(records);
  return candidates.map((candidate) => {
    const key = evidenceKey(candidate);
    const name = cleanText(candidate.name);
    if (candidate.inCatalog)
      return { name, lines: ['already in the catalog: no evidence gathered'] };
    const sources = waiting.find((w) => evidenceKey(w) === key)?.sources ?? [];
    const record = records.find((r) => evidenceKey(r) === key) ?? null;
    return { name, lines: describeEvidence({ sources }, record, same.get(key) ?? null) };
  });
}
