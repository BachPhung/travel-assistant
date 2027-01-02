// Fake outside sources for the evidence steps: they count what was asked and answer from a script
import { matchKey } from '../../restaurants/candidate.ts';
import type { FoundListing, VideoHit } from '../../restaurants/evidence.ts';
import type { Sources } from '../../restaurants/evidence-run.ts';
import type { Answer } from '../../restaurants/provider.ts';
import type { VideoReadResult } from '../../restaurants/video.ts';
import type { WarningsBody } from '../../restaurants/warnings.ts';
import { textBlock, usage } from './restaurant-fakes.ts';

export const candidateOf = (name: string, address: string, city = 'vietnam_hanoi') => ({
  city,
  name,
  address,
  nameKey: matchKey(name),
  addressKey: matchKey(address),
});

export const NGUYET = candidateOf('Phở Gà Nguyệt', '5B Phủ Doãn, Hoàn Kiếm');

export const ok = <T>(value: T, requests = 1): Answer<T> => ({ ok: true, value, requests });
export const failed = (reason: string, refused = false, requests = 1) =>
  ({ ok: false, reason, requests, refused, code: null }) as const;

export const listing = (overrides: Partial<FoundListing> = {}): FoundListing => ({
  placeId: 'ChIJ-nguyet',
  name: 'Phở Gà Nguyệt',
  address: '5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội',
  status: 'OPERATIONAL',
  rating: 4.4,
  ratingCount: 3971,
  mapsUrl: 'https://maps.google.com/?cid=1',
  reviews: ['Quán này đã đóng cửa từ tháng 10 rồi'],
  ...overrides,
});

export const hit = (videoId: string): VideoHit => ({
  videoId,
  title: `Video ${videoId}`,
  channel: 'Kênh Ăn',
  publishedAt: '2026-11-02T10:00:00Z',
});

const USAGE = { totalTokens: 12_000, inputTokens: 11_800, outputTokens: 200 };

/** A reading that the rules judge "yes" for NGUYET: its name on its street */
export const reading = (
  overrides: Partial<Extract<VideoReadResult, { ok: true }>['value']['reading']> = {},
  signs: { readonly statedSponsorship?: boolean } = {},
): VideoReadResult => ({
  ok: true,
  requests: 1,
  usage: USAGE,
  value: {
    reading: {
      nameHeard: 'Phở Gà Nguyệt',
      streetHeard: 'Phủ Doãn',
      areaHeard: '',
      areaFits: false,
      mainlyOneEatery: true,
      ...overrides,
    },
    signs: { statedSponsorship: false, discountOrBooking: false, priceOrBillShown: true, ...signs },
    shown: { summary: 'Tóm tắt.', dishes: [], positives: [], negatives: [], closureSigns: '' },
  },
});

export const NOT_THE_PLACE = reading({ mainlyOneEatery: false });
export const UNCONFIRMED = reading({ streetHeard: '' });

export const warningsAnswer = (warnings: readonly unknown[] = []) => ({
  content: [textBlock(`\`\`\`json\n${JSON.stringify({ warnings })}\n\`\`\``)],
  stop_reason: 'end_turn',
  usage: usage(900, 0),
});

type Script = {
  readonly listings: Answer<readonly FoundListing[]> | null; // null: key not set
  readonly hits: Answer<readonly VideoHit[]> | null;
  readonly details: (
    videoId: string,
  ) => Answer<{ seconds: number | null; description: string; paidLabel: boolean | null }>;
  readonly reads: ((videoId: string) => VideoReadResult) | null;
  readonly comments: (videoId: string) => Answer<readonly string[]>;
  readonly warnings: () => Promise<ReturnType<typeof warningsAnswer>>;
};

export function fakeSources(overrides: Partial<Script> = {}) {
  const script: Script = {
    listings: ok([listing()]),
    hits: ok([hit('v1'), hit('v2'), hit('v3')]),
    details: () => ok({ seconds: 300, description: 'Mô tả', paidLabel: false }),
    reads: () => reading(),
    comments: (videoId) => ok([`Bình luận dưới ${videoId}`]),
    warnings: () => Promise.resolve(warningsAnswer()),
    ...overrides,
  };
  const asked = {
    listings: 0,
    searches: 0,
    details: [] as string[],
    reads: [] as string[],
    comments: [] as string[],
    warnings: [] as WarningsBody[],
  };
  const { listings, hits, reads } = script;
  const sources: Sources = {
    findListings: listings && (() => ((asked.listings += 1), Promise.resolve(listings))),
    youtube: hits && {
      findVideos: () => ((asked.searches += 1), Promise.resolve(hits)),
      videoDetails: (id) => (asked.details.push(id), Promise.resolve(script.details(id))),
      videoComments: (id) => (asked.comments.push(id), Promise.resolve(script.comments(id))),
    },
    readVideo:
      reads &&
      ((_place, video) => (asked.reads.push(video.videoId), Promise.resolve(reads(video.videoId)))),
    sendWarnings: (body) => (asked.warnings.push(body), script.warnings()),
  };
  return { sources, asked };
}
