// What an entry for the restaurant catalog must look like (specs/concepts/restaurant.md)
import { z } from 'zod';

export type LinkKind = 'article' | 'video';

export type CandidateLink = {
  readonly kind: LinkKind;
  readonly url: string;
  readonly site: string;
  readonly publishedOn: string | null;
};

export type Candidate = {
  readonly city: string;
  readonly name: string;
  readonly address: string;
  readonly nameKey: string;
  readonly addressKey: string;
  readonly area: string;
  readonly dishes: string;
  readonly note: string;
  readonly openedOn: string | null;
  readonly links: readonly CandidateLink[];
};

export type CandidateError = {
  readonly index: number; // -1 when the file as a whole is wrong
  readonly path: string;
  readonly message: string;
};

export type ParsedCandidates =
  | { readonly ok: true; readonly candidates: readonly Candidate[] }
  | { readonly ok: false; readonly errors: readonly CandidateError[] };

const VIDEO_HOSTS = [
  'tiktok.com',
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'fb.watch',
  'instagram.com',
];
// Before a two-letter country ending, these belong to the ending: tuoitre.com.vn
const SHARED_SECOND_LEVELS = new Set([
  'com',
  'net',
  'org',
  'edu',
  'gov',
  'co',
  'ac',
  'info',
  'biz',
]);
const MAX_LINKS = 20;
const MAX_URL_LENGTH = 500;
// Named labels under a lettered ending: no empty label ("a..com"), no IP address, no "localhost"
const PUBLIC_HOST = /^([a-z0-9_-]+\.)+[a-z][a-z0-9-]*$/;
const EARLIEST_DATE = '1900-01-01'; // well before any place here opened, and a date Postgres accepts

// \p{Cf}: soft hyphens, zero-width spaces and direction overrides, which nobody sees or means
export function cleanText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[<>[\]\p{Cf}]/gu, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
}

/** "Chả Cá Lã Vọng" → "cha ca la vong": what two spellings of one place have in common */
export function matchKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .replace(/[đð]/g, 'd') // ð: Icelandic Ð is often typed for Đ
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** "dulich.vnexpress.net" → "vnexpress.net" */
export function websiteOf(hostname: string): string {
  const labels = hostname.split('.');
  const [second = '', last = ''] = labels.slice(-2);
  const sharedEnding = last.length === 2 && SHARED_SECOND_LEVELS.has(second);
  return labels.slice(sharedEnding ? -3 : -2).join('.');
}

export const isVideoHost = (hostname: string) =>
  VIDEO_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));

function isTracking(queryPair: string): boolean {
  const [name = ''] = new URLSearchParams(queryPair).keys();
  return name.startsWith('utm_') || name === 'fbclid' || name === 'gclid';
}

/** The address as the catalog stores it, or null when it may not be linked to */
function normaliseUrl(text: string): URL | null {
  const url = URL.parse(text);
  if (!url || url.protocol !== 'https:' || url.username || url.password) return null;
  // Checked before it is assigned: the setter silently ignores an empty host
  const host = url.hostname.replace(/\.$/, '');
  if (!PUBLIC_HOST.test(host)) return null;
  url.hostname = host;
  url.hash = '';
  // Pair by pair: rewriting through searchParams would re-encode the parameters that stay
  url.search = url.search
    .slice(1)
    .split('&')
    .filter((pair) => !isTracking(pair))
    .join('&');
  return url.href.length <= MAX_URL_LENGTH ? url : null;
}

/** The address as the catalog would store it: what two links to one page have in common */
export function linkAddress(text: string): string | null {
  return normaliseUrl(text)?.href ?? null;
}

// Counted as Postgres counts them: an emoji is one character, not two
const textUpTo = (max: number) =>
  z
    .string()
    .transform(cleanText)
    .refine((text) => [...text].length <= max, `at most ${max} characters`);

const keyedTextUpTo = (max: number) =>
  textUpTo(max).refine((text) => matchKey(text) !== '', 'needs at least one letter or digit');

/** A real calendar date, at most one day ahead of UTC for time zones east of it */
function pastDate(today: Date) {
  const tomorrow = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  const latest = new Date(tomorrow).toISOString().slice(0, 10);
  return z.iso
    .date({ abort: true })
    .refine((date) => date <= latest, 'is in the future')
    .refine((date) => date >= EARLIEST_DATE, `is before ${EARLIEST_DATE}`);
}

function linkSchema(today: Date) {
  return z
    .strictObject({
      kind: z.enum(['article', 'video']),
      url: z.string(),
      publishedOn: pastDate(today).optional(),
    })
    .transform(({ kind, url: text, publishedOn = null }, ctx): CandidateLink => {
      const url = normaliseUrl(text);
      if (url && isVideoHost(url.hostname) === (kind === 'video')) {
        return { kind, url: url.href, site: websiteOf(url.hostname), publishedOn };
      }
      const message = url
        ? 'a video link must be on a video host, an article link must not be'
        : `must be an https address of at most ${MAX_URL_LENGTH} characters, without a password`;
      ctx.addIssue({ code: 'custom', message, path: ['url'] });
      return z.NEVER;
    });
}

function candidateSchema(today: Date) {
  return z
    .strictObject({
      city: z.string().regex(/^[a-z0-9_-]{1,80}$/, 'must be a guide key like vietnam_hanoi'),
      name: keyedTextUpTo(120),
      address: keyedTextUpTo(300),
      area: textUpTo(80).default(''),
      dishes: textUpTo(200).default(''),
      note: textUpTo(300).default(''),
      openedOn: pastDate(today).optional(),
      links: z.array(linkSchema(today)).max(MAX_LINKS).default([]),
    })
    .transform(({ openedOn = null, ...entry }): Candidate => ({
      ...entry,
      openedOn,
      nameKey: matchKey(entry.name),
      addressKey: matchKey(entry.address),
    }));
}

function toCandidateError({ path, message }: z.core.$ZodIssue): CandidateError {
  const [first, ...rest] = path;
  const index = typeof first === 'number' ? first : -1;
  return { index, path: rest.map(String).join('.'), message };
}

/** Reads an import file. One bad entry refuses the whole file. */
export function parseCandidates(input: unknown, today: Date): ParsedCandidates {
  const result = z.array(candidateSchema(today)).safeParse(input);
  return result.success
    ? { ok: true, candidates: result.data }
    : { ok: false, errors: result.error.issues.map(toCandidateError) };
}
