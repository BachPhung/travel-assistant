// When a Google listing, or a name and street heard in a video, is the candidate's place
// (specs/features/restaurant-curation.md, "Matching a Google Listing"). All of it is pure.
import { matchKey } from './candidate.ts';
import { cityName, isCatalogCity } from './search-queries.ts';

export type Place = {
  readonly city: string;
  readonly name: string;
  readonly address: string;
};

export type PlaceListing = {
  readonly placeId: string;
  readonly name: string;
  readonly address: string;
  readonly rating: number | null;
  readonly ratingCount: number | null;
  readonly status: string;
  readonly mapsUrl: string;
};

export type AddressParts = {
  readonly streets: readonly string[]; // without marks, as they are compared
  readonly houseNumber: string | null;
};

export type NameAgreement = 'with_marks' | 'without_marks' | null;
export type ResolveMark = 'number_not_checked' | 'name_without_marks' | 'few_ratings';
export type AdminReason = 'no_street' | 'no_match' | 'house_number_differs' | 'several_matches';

export type Resolution =
  | {
      readonly outcome: 'taken';
      readonly listing: PlaceListing;
      readonly marks: readonly ResolveMark[];
    }
  | {
      readonly outcome: 'to_admin';
      readonly reason: AdminReason;
      readonly detail: string;
      readonly suggestions: readonly PlaceListing[];
    };

export const MAX_LISTINGS = 5;
const FEW_RATINGS = 50;
const TONE_MARKS = /[\u0300\u0301\u0303\u0309\u0323]/g; // grave, acute, tilde, hook, dot below
// "5b", "12a1", an alley number "12/5", a range "12-14"
// Written so that a run of digits can be read in one way only: no backtracking on a long token
const HOUSE_NUMBER = /^\d+([a-z]\d*)?([/-]\d+([a-z]\d*)?)*$/;
// A "/" between two numbers belongs to an alley number ("12A/5"); elsewhere it joins the
// streets of a corner
const PART_BREAK = /,|(?<!\d[a-z]?)\/|\/(?!\d)| - /i;
const SPACED_ALLEY_NUMBER = /(\d[a-z]?)\s*\/\s*(?=\d)/gi;
// "P.Hàng Gà": a short street word written against the name
const GLUED_STREET_WORD = /(?<![\p{L}\p{N}])(p|đ|ng)\.(?=\p{L})/giu;
const NAME_TAIL = / - | \| /;

/** One spelling per word: lower case, the tone mark moved to the word's end ("hoà" and "hòa") */
function toneLast(word: string): string {
  const letters = word.normalize('NFD').toLowerCase();
  const tones = letters.match(TONE_MARKS) ?? [];
  return `${letters.replace(TONE_MARKS, '')}${tones.join('')}`.normalize('NFC');
}

const SAME_SPELLING: ReadonlyMap<string, string> = new Map(
  [
    ['sĩ', 'sỹ'],
    ['lí', 'lý'],
    ['mĩ', 'mỹ'],
    ['kì', 'kỳ'],
    ['quí', 'quý'],
  ].map(([written, as]) => [toneLast(written ?? ''), toneLast(as ?? '')]),
);

function foldWord(word: string): string {
  const folded = toneLast(word);
  return SAME_SPELLING.get(folded) ?? folded;
}

const foldedSet = (words: readonly string[]) => new Set(words.map(foldWord));
const WARD_WORDS = foldedSet(['p.', 'p']); // also short for "phố"
const ROAD_WORDS = foldedSet(['đ.', 'đường']);
const LANE_WORDS = foldedSet(['ng.', 'ngõ', 'ngách', 'hẻm']);
const ALWAYS_DROPPED = foldedSet(['p.', 'p', 'đ.', 'ng.']);
const STREET_WORDS = foldedSet(['phố', 'đường', 'dốc', 'ngõ', 'ngách', 'hẻm', 'số']);
const NUMBER_WORD = foldWord('số');
const HOUSE_WORD = foldWord('nhà');
const OLD_QUARTER = ['phố', 'cổ'].map(foldWord);

const wordsOf = (text: string) =>
  text
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean)
    .map(foldWord);

const withoutMarks = (words: readonly string[]) => matchKey(words.join(' '));

type StreetWordKind = 'lane' | 'road' | 'ward' | null;

type PartState = {
  readonly houseNumber: string | null;
  readonly after: StreetWordKind; // the kind of street word just dropped
  readonly streetShown: boolean; // a house number or a street word was read
};

type ReadPart = {
  readonly names: readonly string[];
  readonly houseNumber: string | null;
  readonly streetShown: boolean;
};

const NOTHING_READ: PartState = { houseNumber: null, after: null, streetShown: false };

const named = (tokens: readonly string[]) => [withoutMarks(tokens)].filter(Boolean);

function kindOf(word: string, before: StreetWordKind): StreetWordKind {
  if (LANE_WORDS.has(word)) return 'lane';
  if (ROAD_WORDS.has(word)) return 'road';
  if (WARD_WORDS.has(word)) return 'ward';
  return word === NUMBER_WORD ? before : null; // "đường số 5" is still a road
}

/** "Phố cổ" and "Phố cổ Hà Nội" are areas; "Phố Cổ Linh" is a street */
const isOldQuarter = (tokens: readonly string[]) =>
  startsAt(tokens, OLD_QUARTER, 0) && tokens.length !== OLD_QUARTER.length + 1;

/** A number where a house number may stand: what it is depends on the street word before it */
function readNumber(tokens: readonly string[], state: PartState): ReadPart {
  const [number = '', ...rest] = tokens;
  const ended = { ...state, after: null };
  if (state.after === 'lane') return readPart(rest, ended); // "ngõ 36": the lane's number
  if (state.after === 'road') return { ...state, names: named(tokens) }; // "đường 5"
  if (state.after === 'ward' && rest.length === 0) return { ...state, names: [] }; // "P. 5"
  if (state.houseNumber !== null) return { ...state, names: named(tokens) };
  return readPart(rest, { ...ended, houseNumber: number, streetShown: true });
}

/** Reads "107 ngõ 36 Láng Hạ": the house number, then street words, then the street's name */
function readPart(tokens: readonly string[], state: PartState = NOTHING_READ): ReadPart {
  const [token, ...rest] = tokens;
  if (token === undefined) return { ...state, names: [] };
  if (HOUSE_NUMBER.test(token)) return readNumber(tokens, state);

  const dropped = { ...state, streetShown: true, after: kindOf(token, state.after) };
  if (ALWAYS_DROPPED.has(token)) return readPart(rest, dropped);
  if (token === NUMBER_WORD && rest[0] === HOUSE_WORD) return readPart(rest.slice(1), dropped);
  if (!STREET_WORDS.has(token)) return { ...state, names: named(tokens) };

  if (isOldQuarter(tokens)) return { ...state, names: [] }; // an area, not a street
  const [only, ...more] = rest;
  const mayBeTheName = only !== undefined && more.length === 0 && !HOUSE_NUMBER.test(only);
  if (mayBeTheName) return { ...dropped, names: [...named([token, only]), ...named([only])] };
  return readPart(rest, dropped);
}

function readParts(address: string): readonly ReadPart[] {
  return address
    .normalize('NFC')
    .replace(GLUED_STREET_WORD, '$1. ')
    .replace(SPACED_ALLEY_NUMBER, '$1/')
    .split(PART_BREAK)
    .map((part) => readPart(part.trim().split(/\s+/).filter(Boolean).map(foldWord)));
}

function joinParts(parts: readonly ReadPart[]): AddressParts {
  const numbers = parts.flatMap((part) => (part.houseNumber === null ? [] : [part.houseNumber]));
  return { streets: parts.flatMap((part) => part.names), houseNumber: numbers[0] ?? null };
}

/** Every street name a Google address may mean, part by part */
export function listingStreets(address: string): AddressParts {
  return joinParts(readParts(address));
}

/** The street of a candidate: only what stands before the first comma, and only when it shows one */
export function candidateStreet(address: string): AddressParts {
  const [beforeComma = ''] = address.split(',');
  const parts = readParts(beforeComma).filter((part) => part.streetShown);
  return joinParts(parts);
}

export const streetsAgree = (a: AddressParts, b: AddressParts) =>
  a.streets.some((street) => b.streets.includes(street));

type HouseNumbers = 'agree' | 'differ' | 'not_comparable';

function compareHouseNumbers(a: AddressParts, b: AddressParts): HouseNumbers {
  if (a.houseNumber === null || b.houseNumber === null) return 'not_comparable';
  return a.houseNumber === b.houseNumber ? 'agree' : 'differ';
}

const startsAt = (words: readonly string[], run: readonly string[], at: number) =>
  run.every((word, offset) => words[at + offset] === word);

/** The words without every place where `run` stands in them */
function withoutRun(words: readonly string[], run: readonly string[]): readonly string[] {
  const at = run.length === 0 ? -1 : words.findIndex((_, index) => startsAt(words, run, index));
  if (at < 0) return words;
  return withoutRun([...words.slice(0, at), ...words.slice(at + run.length)], run);
}

const plainWords = (words: readonly string[]) => words.map((word) => matchKey(word));

function spellings(words: readonly string[]): readonly (readonly string[])[] {
  const plain = plainWords(words);
  return [words, plain, [plain.join('')]];
}

function citySpellings(city: string): readonly (readonly string[])[] {
  if (!isCatalogCity(city)) return [];
  const full = wordsOf(cityName(city));
  const prefix = wordsOf('thành phố');
  const short = startsAt(full, prefix, 0) ? full.slice(prefix.length) : full;
  return [...spellings(full), ...spellings(short)];
}

const hasTail = (name: string) => NAME_TAIL.test(name);

/** A name without "nhà hàng" and the city, and without its tail unless it is kept */
function coreWords(name: string, city: string, keepTail: boolean): readonly string[] {
  const [head = ''] = name.normalize('NFC').split(NAME_TAIL);
  const all = wordsOf(keepTail ? name : head);
  const dropped = [...spellings(wordsOf('nhà hàng')).slice(0, 2), ...citySpellings(city)];
  const core = dropped.reduce(withoutRun, all);
  return core.length > 0 ? core : all;
}

const hasMarks = (words: readonly string[]) => words.join(' ') !== withoutMarks(words);

function sameWords(a: readonly string[], b: readonly string[]): NameAgreement {
  if (a.length === 0 || b.length === 0) return null;
  if (a.join(' ') === b.join(' ')) return 'with_marks';
  if (hasMarks(a) && hasMarks(b)) return null;
  return withoutMarks(a) === withoutMarks(b) ? 'without_marks' : null;
}

/** The two names as they are compared: a tail is dropped only when the other name has none */
function cores(a: string, b: string, city: string) {
  const keepTail = hasTail(a) && hasTail(b);
  return [coreWords(a, city, keepTail), coreWords(b, city, keepTail)] as const;
}

export function namesAgreeFully(a: string, b: string, city: string): NameAgreement {
  const [first, second] = cores(a, b, city);
  return sameWords(first, second);
}

const holds = (words: readonly string[], run: readonly string[]) =>
  words.some((_, index) => startsAt(words, run, index));

/** Not the same name, but the same without marks, or one inside the other */
export function namesAreClose(a: string, b: string, city: string): boolean {
  if (namesAgreeFully(a, b, city) !== null) return false;
  const [first, second] = cores(a, b, city).map(plainWords);
  if (first.length === 0 || second.length === 0) return false;
  return holds(first, second) || holds(second, first);
}

/** The words of a name without a street name and a house number, both compared without marks */
function withoutAddress(words: readonly string[], street: string, houseNumber: string | null) {
  const plain = plainWords(words);
  const run = street.split(' ');
  const at = plain.findIndex((_, index) => startsAt(plain, run, index));
  const kept = at < 0 ? words : [...words.slice(0, at), ...words.slice(at + run.length)];
  return kept.filter((word) => word !== houseNumber);
}

/** "thanh" beside "duong thanh" is only the short form of the same street */
const isShortForm = (street: string, all: readonly string[]) =>
  all.some((other) => other.endsWith(` ${street}`));

function namesAgreeByAddress(place: Place, listing: PlaceListing, street: AddressParts) {
  const [ours, theirs] = cores(place.name, listing.name, place.city);
  const wholeNames = street.streets.filter((name) => !isShortForm(name, street.streets));
  const agreements = wholeNames.map((name) =>
    sameWords(
      withoutAddress(ours, name, street.houseNumber),
      withoutAddress(theirs, name, street.houseNumber),
    ),
  );
  return agreements.find((agreement) => agreement !== null) ?? null;
}

type Match = {
  readonly listing: PlaceListing;
  readonly houseNumbers: HouseNumbers;
  readonly listingNumber: string | null;
  readonly name: Exclude<NameAgreement, null>;
};

function matchOf(place: Place, street: AddressParts, listing: PlaceListing): Match | null {
  const theirs = listingStreets(listing.address);
  if (!streetsAgree(street, theirs)) return null;
  const houseNumbers = compareHouseNumbers(street, theirs);
  const found = { listing, houseNumbers, listingNumber: theirs.houseNumber };
  const fully = namesAgreeFully(place.name, listing.name, place.city);
  if (fully) return { ...found, name: fully };
  const byAddress = houseNumbers === 'agree' ? namesAgreeByAddress(place, listing, street) : null;
  return byAddress ? { ...found, name: byAddress } : null;
}

function taken({ listing, houseNumbers, name }: Match): Resolution {
  const few = listing.ratingCount === null || listing.ratingCount < FEW_RATINGS;
  const marks: readonly (ResolveMark | null)[] = [
    houseNumbers === 'not_comparable' ? 'number_not_checked' : null,
    name === 'without_marks' ? 'name_without_marks' : null,
    few ? 'few_ratings' : null,
  ];
  return { outcome: 'taken', listing, marks: marks.filter((mark) => mark !== null) };
}

/** Takes a listing only when it is the candidate's place by the rules; the admin gets the rest */
export function resolvePlace(place: Place, listings: readonly PlaceListing[]): Resolution {
  const suggestions = listings.slice(0, MAX_LISTINGS);
  const toAdmin = (reason: AdminReason, detail = ''): Resolution => ({
    outcome: 'to_admin',
    reason,
    detail,
    suggestions,
  });
  const street = candidateStreet(place.address);
  if (street.streets.length === 0) return toAdmin('no_street');

  const matches = suggestions.flatMap((listing) => matchOf(place, street, listing) ?? []);
  const [single] = matches;
  if (single === undefined) return toAdmin('no_match');
  if (matches.length === 1) {
    if (single.houseNumbers !== 'differ') return taken(single);
    const detail = `${single.listingNumber}, the source says ${street.houseNumber}`;
    return toAdmin('house_number_differs', detail);
  }
  const agreeing = matches.filter((match) => match.houseNumbers === 'agree');
  const [only] = agreeing;
  return only !== undefined && agreeing.length === 1 ? taken(only) : toAdmin('several_matches');
}
