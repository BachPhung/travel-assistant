// Reading the model's answer: what it reported, and what the rules keep of it
// (specs/features/restaurant-curation.md)
import { z } from 'zod';

import {
  cleanText,
  isVideoHost,
  linkAddress,
  matchKey,
  parseCandidates,
  websiteOf,
} from './candidate.ts';
import type { FoundCandidate, FoundSource, LeftOut } from './inbox.ts';
import { BLOCKED_DOMAINS, type ReturnedPage } from './search.ts';

const MAX_QUOTE_WORDS = 25;
const MAX_WHY_LENGTH = 300;

const answerSchema = z.strictObject({
  places: z.array(
    z.strictObject({
      name: z.string(),
      address: z.string(),
      area: z.string(),
      dishes: z.string(),
      quote: z.string(),
      why: z.string(),
      links: z.array(
        z.strictObject({
          url: z.string(),
          ownSite: z.boolean(),
          // A suggestion only: one written badly is dropped, and the answer is still read
          suggestedDate: z.iso.date().nullable().catch(null),
          dateBasis: z.enum(['link', 'title', 'text']).nullable().catch(null),
        }),
      ),
    }),
  ),
});

type ModelPlace = z.infer<typeof answerSchema>['places'][number];
type ModelLink = ModelPlace['links'][number];

export type FoundPlace = Omit<FoundCandidate, 'catalogPlaceId'>;

/** One place as the model reported it: its links that may be sources, and the place if the rules accept it */
export type ReportedPlace = {
  readonly nameKey: string;
  readonly sources: readonly FoundSource[];
  readonly place: FoundPlace | null;
};

export type ReadAnswer = {
  readonly kept: readonly FoundPlace[];
  readonly leftOut: readonly LeftOut[];
  readonly reported: readonly ReportedPlace[];
};

function parseAnswer(text: string) {
  const block = [...text.matchAll(/```json\s*([\s\S]*?)```/g)].at(-1)?.[1];
  if (block === undefined) return null;
  try {
    const result = answerSchema.safeParse(JSON.parse(block));
    return result.success ? result.data : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

function isBlocked({ hostname, pathname }: URL): boolean {
  return BLOCKED_DOMAINS.some((entry) => {
    const [domain = '', folder] = entry.split('/');
    const onDomain = hostname === domain || hostname.endsWith(`.${domain}`);
    return onDomain && (!folder || `${pathname}/`.startsWith(`/${folder}/`));
  });
}

/** The link as a source, or nothing when it may not be one. Title and age come from the search */
function toSources(link: ModelLink, pages: ReadonlyMap<string, ReturnedPage>): FoundSource[] {
  const address = linkAddress(link.url);
  const page = address === null ? undefined : pages.get(address);
  if (address === null || !page || link.ownSite) return [];
  const url = new URL(address);
  if (isVideoHost(url.hostname) || isBlocked(url)) return [];
  const { suggestedDate, dateBasis } = link;
  const { title, pageAge } = page;
  const site = websiteOf(url.hostname);
  return [{ url: address, site, title, pageAge, suggestedDate, dateBasis }];
}

export const uniqueByUrl = (sources: readonly FoundSource[]) => [
  ...new Map(sources.map((source) => [source.url, source])).values(),
];

type Judged = { readonly kept: FoundPlace } | { readonly reason: string };

function judgePlace(place: ModelPlace, sources: FoundSource[], city: string, today: Date): Judged {
  const quote = cleanText(place.quote);
  if (sources.length === 0) return { reason: 'no source link from the search' };
  if (quote === '') return { reason: 'no quote' };
  if (quote.split(' ').length > MAX_QUOTE_WORDS) {
    return { reason: `the quote is longer than ${MAX_QUOTE_WORDS} words` };
  }
  const { name, address, area, dishes } = place;
  const links = sources.map(({ url }) => ({ kind: 'article', url }));
  const parsed = parseCandidates([{ city, name, address, area, dishes, links }], today);
  if (!parsed.ok) {
    return { reason: parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; ') };
  }
  const [candidate] = parsed.candidates;
  if (!candidate) return { reason: 'not a candidate' };
  const why = [...cleanText(place.why)].slice(0, MAX_WHY_LENGTH).join('');
  const { nameKey, addressKey } = candidate;
  return {
    kept: {
      city,
      name: candidate.name,
      address: candidate.address,
      area: candidate.area,
      dishes: candidate.dishes,
      nameKey,
      addressKey,
      quote,
      why,
      sources,
    },
  };
}

/** What the model reported and the rules accept, or null when the answer cannot be read */
export function readAnswer(
  answerText: string,
  returnedPages: readonly ReturnedPage[],
  city: string,
  today: Date,
): ReadAnswer | null {
  const answer = parseAnswer(answerText);
  if (!answer) return null;
  const pages = new Map(
    returnedPages.flatMap((page) => {
      const address = linkAddress(page.url);
      return address === null ? [] : [[address, page] as const];
    }),
  );
  const judged = answer.places.map((place) => {
    const sources = uniqueByUrl(place.links.flatMap((link) => toSources(link, pages)));
    const name = cleanText(place.name) || '(no name)';
    return { name, sources, result: judgePlace(place, sources, city, today) };
  });
  return {
    kept: judged.flatMap(({ result }) => ('kept' in result ? [result.kept] : [])),
    leftOut: judged.flatMap(({ name, result }) =>
      'reason' in result ? [{ name, reason: result.reason }] : [],
    ),
    reported: judged.map(({ name, sources, result }) => ({
      nameKey: matchKey(name),
      sources,
      place: 'kept' in result ? result.kept : null,
    })),
  };
}
