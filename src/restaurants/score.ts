// The score that orders the admin's queue, and its reasons
// (specs/features/restaurant-curation.md, "Score"). A pure function of what was found.
import { matchKey } from './candidate.ts';
import type { Verdict } from './video-match.ts';

export type ScoredArticle = {
  readonly site: string;
  readonly title: string;
  // The admin's date, or else the model's suggestion when it names its basis (link, title or text)
  readonly date: string | null;
  readonly dateConfirmed: boolean;
};

export type ScoredVideo = {
  readonly publishedOn: string;
  readonly verdict: Verdict;
  readonly confirmed: boolean; // an admin confirmed an unconfirmed video
  readonly strongPaymentSign: boolean;
};

export type ScoreInput = {
  readonly rating: number | null;
  readonly ratingCount: number | null;
  readonly closed: boolean;
  readonly articles: readonly ScoredArticle[];
  readonly videos: readonly ScoredVideo[];
};

export type Score = {
  readonly customers: number | null;
  readonly sources: number;
  readonly total: number;
  readonly outOf: 50 | 100;
  readonly partial: boolean;
  readonly closed: boolean;
  readonly reasons: readonly string[];
};

const PART_MAX = 50;
const PRIOR_RATING = 4.0;
const PRIOR_RATINGS = 200;
const RATING_FOR_ZERO = 3.8;
const RATING_FOR_MAX = 4.6;
const SOURCE_POINTS = [0, 15, 35, 50];
const GROUP_DAYS = 13; // a source joins a group up to this many days after the group's first
const MISSING_PART_IN_QUEUE = 25;
const MS_PER_DAY = 86_400_000;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function customersPoints(rating: number, ratingCount: number): number {
  const pulled =
    (rating * ratingCount + PRIOR_RATING * PRIOR_RATINGS) / (ratingCount + PRIOR_RATINGS);
  const share = (pulled - RATING_FOR_ZERO) / (RATING_FOR_MAX - RATING_FOR_ZERO);
  return Math.round(Math.min(1, Math.max(0, share)) * PART_MAX);
}

/** Days since 1970 of "2026-09-01" or "2026-09-01T10:00:00Z"; null when it is not a date */
function dayOf(date: string | null): number | null {
  const ms = Date.parse(`${(date ?? '').slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(ms) ? null : Math.floor(ms / MS_PER_DAY);
}

type Source = {
  readonly label: string;
  readonly day: number | null;
  readonly unconfirmedDate: boolean;
};

type Website = {
  readonly sites: readonly string[];
  readonly titles: readonly string[];
  readonly articles: readonly ScoredArticle[];
};

const sharesSource = (website: Website, site: string, title: string) =>
  website.sites.includes(site) || (title !== '' && website.titles.includes(title));

/** Articles of one website, or with one title on several websites, are one source */
function addArticle(websites: readonly Website[], article: ScoredArticle): readonly Website[] {
  const title = matchKey(article.title);
  const same = websites.filter((website) => sharesSource(website, article.site, title));
  const others = websites.filter((website) => !same.includes(website));
  const merged: Website = {
    sites: [...same.flatMap((website) => website.sites), article.site],
    titles: [...same.flatMap((website) => website.titles), title],
    articles: [...same.flatMap((website) => website.articles), article],
  };
  return [...others, merged];
}

function websiteSource({ articles }: Website): Source {
  const dated = articles
    .flatMap((article) => {
      const day = dayOf(article.date);
      return day === null ? [] : [{ day, article }];
    })
    .sort(
      (a, b) => a.day - b.day || Number(b.article.dateConfirmed) - Number(a.article.dateConfirmed),
    );
  const label = [...new Set(articles.map((article) => article.site))].sort().join(', ');
  const [earliest] = dated;
  if (earliest === undefined) return { label, day: null, unconfirmedDate: false };
  return { label, day: earliest.day, unconfirmedDate: !earliest.article.dateConfirmed };
}

const aboutThePlace = (video: ScoredVideo) =>
  video.verdict === 'yes' || (video.verdict === 'unconfirmed' && video.confirmed);

function videoSources(videos: readonly ScoredVideo[]): readonly Source[] {
  const counting = videos.filter((video) => aboutThePlace(video) && !video.strongPaymentSign);
  if (counting.length === 0) return [];
  const days = counting.flatMap((video) => dayOf(video.publishedOn) ?? []);
  const day = days.length > 0 ? Math.min(...days) : null;
  return [{ label: 'videos', day, unconfirmedDate: false }];
}

/** Sizes of the groups: a burst of sources within two weeks is one group */
function groupSizes(sources: readonly Source[]): { dated: readonly number[]; undated: number } {
  const days = sources.flatMap((source) => source.day ?? []).sort((a, b) => a - b);
  const groups = days.reduce<readonly { first: number; size: number }[]>((found, day) => {
    const current = found.at(-1);
    if (current === undefined || day - current.first > GROUP_DAYS) {
      return [...found, { first: day, size: 1 }];
    }
    return [...found.slice(0, -1), { ...current, size: current.size + 1 }];
  }, []);
  return { dated: groups.map((group) => group.size), undated: sources.length - days.length };
}

function videoReasons(videos: readonly ScoredVideo[]): readonly string[] {
  const paid = videos.filter((video) => aboutThePlace(video) && video.strongPaymentSign).length;
  const waiting = videos.filter((video) => video.verdict === 'unconfirmed' && !video.confirmed);
  return [
    ...(paid > 0
      ? [`${plural(paid, 'video')} with a strong sign of payment counts as no source`]
      : []),
    ...(waiting.length > 0
      ? [
          `${plural(waiting.length, 'unconfirmed video')} counts as no source until an admin confirms it`,
        ]
      : []),
  ];
}

function customersPart(input: ScoreInput): { points: number | null; reason: string } {
  const { rating, ratingCount } = input;
  if (rating === null || ratingCount === null || ratingCount <= 0) {
    return { points: null, reason: `No Google rating: partial score, out of ${PART_MAX}` };
  }
  const points = customersPoints(rating, ratingCount);
  const count = ratingCount.toLocaleString('en-US');
  return { points, reason: `Customers ${points} of ${PART_MAX}: ${rating} from ${count} ratings` };
}

function sourcesPart(input: ScoreInput): { points: number; reasons: readonly string[] } {
  const websites = input.articles.reduce(addArticle, []).map(websiteSource);
  const sources = [...websites, ...videoSources(input.videos)];
  const { dated, undated } = groupSizes(sources);
  const counted = dated.length + (undated > 0 ? 1 : 0);
  const points = SOURCE_POINTS[Math.min(counted, SOURCE_POINTS.length - 1)] ?? 0;
  const reasons = [
    `Sources ${points} of ${PART_MAX}: ${counted} counted`,
    ...dated
      .filter((size) => size > 1)
      .map((size) => `${size} sources within ${GROUP_DAYS + 1} days, counted as 1`),
    ...(undated > 1 ? [`${undated} undated sources, counted as 1`] : []),
    ...sources
      .filter((source) => source.unconfirmedDate)
      .map((source) => `The date of ${source.label} is the model's suggestion, unconfirmed`)
      .sort(),
    ...videoReasons(input.videos),
  ];
  return { points, reasons };
}

export function scoreCandidate(input: ScoreInput): Score {
  const customers = customersPart(input);
  const sources = sourcesPart(input);
  const partial = customers.points === null;
  return {
    customers: customers.points,
    sources: sources.points,
    total: (customers.points ?? 0) + sources.points,
    outOf: partial ? PART_MAX : 100,
    partial,
    closed: input.closed,
    reasons: [
      ...(input.closed ? ['Google reports this place as closed'] : []),
      customers.reason,
      ...sources.reasons,
    ],
  };
}

const queueValue = (score: Score) => score.total + (score.partial ? MISSING_PART_IN_QUEUE : 0);

/** For Array.sort: open places first, then the highest score, a full score before a partial one */
export function queueOrder(a: Score, b: Score): number {
  return (
    Number(a.closed) - Number(b.closed) ||
    queueValue(b) - queueValue(a) ||
    Number(a.partial) - Number(b.partial)
  );
}
