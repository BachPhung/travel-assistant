// What Google and YouTube know about a candidate: listings with reviews, videos, comments
// (specs/features/restaurant-curation.md, "Evidence"). Request shapes as the probe of
// 2026-12-26 used them.
import { z } from 'zod';

import { linkAddress } from './candidate.ts';
import { MAX_LISTINGS, type Place, type PlaceListing } from './place-match.ts';
import { ask, notSent, readAnswer, type Answer, type Source, type Transport } from './provider.ts';
import { cityName, isCatalogCity } from './search-queries.ts';

export type FoundListing = PlaceListing & { readonly reviews: readonly string[] };

export type VideoHit = {
  readonly videoId: string;
  readonly title: string;
  readonly channel: string;
  readonly publishedAt: string;
};

export type VideoDetails = {
  readonly seconds: number | null;
  readonly description: string;
  readonly paidLabel: boolean | null; // null: YouTube did not return the label
};

const MAX_REVIEWS = 5;
const MAX_VIDEOS = 5;
const MAX_COMMENTS = 20;
const MAX_TEXT_LENGTH = 1000;
const VIDEO_AGE_MONTHS = 12;
const YOUTUBE = 'https://youtube.googleapis.com/youtube/v3';

// Author names are not asked for: a review is kept as text only
const PLACES_FIELDS = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.businessStatus',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.reviews.text',
  'places.reviews.originalText',
].join(',');

const localizedText = z.object({ text: z.string() });

const placesSchema = z.object({
  places: z
    .array(
      z.object({
        id: z.string().optional(),
        displayName: localizedText.optional(),
        formattedAddress: z.string().optional(),
        businessStatus: z.string().optional(),
        rating: z.number().optional(),
        userRatingCount: z.number().optional(),
        googleMapsUri: z.string().optional(),
        reviews: z
          .array(
            z.object({ text: localizedText.optional(), originalText: localizedText.optional() }),
          )
          .default([]),
      }),
    )
    .default([]),
});

type GooglePlace = z.infer<typeof placesSchema>['places'][number];

const cut = (text: string) => [...text].slice(0, MAX_TEXT_LENGTH).join('');
const within = (value: number | undefined, max: number) =>
  value !== undefined && value >= 0 && value <= max ? value : null;

const source = (name: string, key: string, transport: Transport): Source => ({
  name,
  secrets: [key],
  transport,
});

/** The city's name, or a failure that sends nothing when the catalog does not know the city */
const cityOf = (place: Place) => (isCatalogCity(place.city) ? cityName(place.city) : null);
const unknownCity = (place: Place) => notSent(`unknown city: ${place.city}`);

function toListing(found: GooglePlace): FoundListing[] {
  const name = found.displayName?.text;
  if (!found.id || !name) return [];
  const reviews = found.reviews
    .flatMap((review) => review.originalText?.text ?? review.text?.text ?? [])
    .slice(0, MAX_REVIEWS)
    .map(cut);
  return [
    {
      placeId: found.id,
      name,
      address: found.formattedAddress ?? '',
      status: found.businessStatus ?? 'unknown',
      rating: within(found.rating, 5),
      ratingCount: within(found.userRatingCount, Number.MAX_SAFE_INTEGER),
      // Only an https address may ever be shown as a link
      mapsUrl: linkAddress(found.googleMapsUri ?? '') ?? '',
      reviews,
    },
  ];
}

/** The listings Google finds for the candidate's name, street and city, best match first */
export async function findListings(
  place: Place,
  key: string,
  transport: Transport,
): Promise<Answer<readonly FoundListing[]>> {
  const city = cityOf(place);
  if (city === null) return unknownCity(place);
  const [street = ''] = place.address.split(',');
  const textQuery = [place.name, street.trim(), city].filter(Boolean).join(', ');
  const google = source('Google Places', key, transport);
  const sent = await ask(google, 'https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': PLACES_FIELDS,
    },
    body: JSON.stringify({
      textQuery,
      languageCode: 'vi',
      regionCode: 'VN',
      pageSize: MAX_LISTINGS,
    }),
  });
  return readAnswer(google, sent, (body) => placesSchema.parse(body).places.flatMap(toListing));
}

export const isClosed = (status: string) => status.startsWith('CLOSED');

const youTube = (what: string, key: string, transport: Transport) =>
  source(`YouTube ${what}`, key, transport);

/** A request to YouTube. The key travels in a header, so that no address ever holds it. */
function askYouTube(
  from: Source,
  path: string,
  params: Readonly<Record<string, string>>,
  key: string,
): Promise<Answer<unknown>> {
  const url = `${YOUTUBE}/${path}?${new URLSearchParams(params).toString()}`;
  return ask(from, url, { headers: { 'X-Goog-Api-Key': key } });
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** YouTube escapes titles for HTML: "&amp;", "&#39;" */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return NAMED_ENTITIES[lower] ?? whole;
  });
}

const searchSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.object({ videoId: z.string().optional() }),
        snippet: z.object({
          title: z.string(),
          channelTitle: z.string(),
          publishedAt: z.string(),
        }),
      }),
    )
    .default([]),
});

function monthsBefore(now: Date, months: number): string {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate());
  return new Date(day).toISOString();
}

/** Up to five recent videos for the candidate's name and city, in YouTube's order */
export async function findVideos(
  place: Place,
  now: Date,
  key: string,
  transport: Transport,
): Promise<Answer<readonly VideoHit[]>> {
  const city = cityOf(place);
  if (city === null) return unknownCity(place);
  const params = {
    part: 'snippet',
    q: `${place.name} ${city}`,
    type: 'video',
    maxResults: String(MAX_VIDEOS),
    regionCode: 'VN',
    relevanceLanguage: 'vi',
    publishedAfter: monthsBefore(now, VIDEO_AGE_MONTHS),
  };
  const search = youTube('search', key, transport);
  const sent = await askYouTube(search, 'search', params, key);
  return readAnswer(search, sent, (body) =>
    searchSchema.parse(body).items.flatMap(({ id, snippet }) => {
      if (!id.videoId) return [];
      const title = decodeEntities(snippet.title);
      const { channelTitle: channel, publishedAt } = snippet;
      return [{ videoId: id.videoId, title, channel, publishedAt }];
    }),
  );
}

const videoSchema = z.object({
  items: z
    .array(
      z.object({
        snippet: z.object({ description: z.string().default('') }).optional(),
        contentDetails: z.object({ duration: z.string() }).optional(),
        paidProductPlacementDetails: z
          .object({ hasPaidProductPlacement: z.boolean().optional() })
          .optional(),
      }),
    )
    .default([]),
});

/** "PT12M30S" → 750 */
function isoDurationSeconds(text: string): number | null {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(text);
  if (!match || text === 'PT') return null;
  const [hours = '0', minutes = '0', seconds = '0'] = match.slice(1);
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

export async function videoDetails(
  videoId: string,
  key: string,
  transport: Transport,
): Promise<Answer<VideoDetails>> {
  const params = { part: 'snippet,contentDetails,paidProductPlacementDetails', id: videoId };
  const videos = youTube('videos', key, transport);
  const sent = await askYouTube(videos, 'videos', params, key);
  return readAnswer(videos, sent, (body) => {
    const [video] = videoSchema.parse(body).items;
    if (video === undefined) throw new Error(`YouTube has no video ${videoId}`);
    const duration = video.contentDetails?.duration;
    return {
      seconds: duration === undefined ? null : isoDurationSeconds(duration),
      description: video.snippet?.description ?? '',
      paidLabel: video.paidProductPlacementDetails?.hasPaidProductPlacement ?? null,
    };
  });
}

const commentsSchema = z.object({
  items: z
    .array(
      z.object({
        snippet: z.object({
          topLevelComment: z.object({ snippet: z.object({ textDisplay: z.string() }) }).optional(),
        }),
      }),
    )
    .default([]),
});

/** The most relevant comments under a video, as text only. None when comments are switched off. */
export async function videoComments(
  videoId: string,
  key: string,
  transport: Transport,
): Promise<Answer<readonly string[]>> {
  const params = {
    part: 'snippet',
    videoId,
    order: 'relevance',
    maxResults: String(MAX_COMMENTS),
    textFormat: 'plainText',
  };
  const comments = youTube('comments', key, transport);
  const sent = await askYouTube(comments, 'commentThreads', params, key);
  if (!sent.ok && sent.code === 'commentsDisabled') {
    return { ok: true, value: [], requests: sent.requests };
  }
  return readAnswer(comments, sent, (body) =>
    commentsSchema
      .parse(body)
      .items.flatMap((item) => item.snippet.topLevelComment?.snippet.textDisplay ?? [])
      .map(cut),
  );
}
