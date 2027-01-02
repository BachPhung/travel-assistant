// Whether a video that was read is about the candidate's place, and which videos are kept
// (specs/features/restaurant-curation.md, "Videos as Evidence"). All of it is pure.
import {
  candidateStreet,
  listingStreets,
  namesAgreeFully,
  namesAreClose,
  streetsAgree,
  type Place,
} from './place-match.ts';

/** What the model reports about one video. The video's title is not part of it on purpose. */
export type VideoReading = {
  readonly nameHeard: string;
  readonly streetHeard: string;
  readonly areaHeard: string;
  readonly areaFits: boolean;
  readonly mainlyOneEatery: boolean;
};

export type PaymentSigns = {
  readonly statedSponsorship: boolean;
  readonly discountOrBooking: boolean;
  readonly paidPromotionLabel: boolean;
  readonly priceOrBillShown: boolean;
};

export type Verdict = 'yes' | 'unconfirmed' | 'no';
export type NameRelation = 'full' | 'close' | 'none' | 'different';
type Location = 'another_street' | 'same_street' | 'area_fits' | 'nothing';

export type VideoJudgement = {
  readonly verdict: Verdict;
  readonly nameRelation: NameRelation;
  readonly reason: 'not_one_eatery' | `${NameRelation}_name_${Location}`;
  readonly locationByAreaOnly: boolean;
};

export type JudgedVideo = VideoJudgement & {
  readonly videoId: string;
  readonly publishedOn: string;
  readonly strongPaymentSign: boolean;
};

const MAX_VIDEOS_READ = 5;

const VERDICTS: Readonly<Record<NameRelation, Readonly<Record<Location, Verdict>>>> = {
  full: { another_street: 'no', same_street: 'yes', area_fits: 'yes', nothing: 'unconfirmed' },
  close: {
    another_street: 'no',
    same_street: 'unconfirmed',
    area_fits: 'unconfirmed',
    nothing: 'unconfirmed',
  },
  none: { another_street: 'no', same_street: 'unconfirmed', area_fits: 'no', nothing: 'no' },
  different: { another_street: 'no', same_street: 'unconfirmed', area_fits: 'no', nothing: 'no' },
};

const BEST_FIRST: readonly NameRelation[] = ['full', 'close', 'none', 'different'];

function nameRelationOf(place: Place, nameHeard: string): NameRelation {
  if (nameHeard.trim() === '') return 'none';
  if (namesAgreeFully(place.name, nameHeard, place.city) !== null) return 'full';
  return namesAreClose(place.name, nameHeard, place.city) ? 'close' : 'different';
}

function locationOf(place: Place, reading: VideoReading): Location {
  const street = candidateStreet(place.address);
  if (street.streets.length === 0) return 'nothing';
  const heard = listingStreets(reading.streetHeard);
  if (heard.streets.length > 0) {
    return streetsAgree(street, heard) ? 'same_street' : 'another_street';
  }
  return reading.areaFits && reading.areaHeard.trim() !== '' ? 'area_fits' : 'nothing';
}

export function judgeVideo(place: Place, reading: VideoReading): VideoJudgement {
  const nameRelation = nameRelationOf(place, reading.nameHeard);
  if (!reading.mainlyOneEatery) {
    return { verdict: 'no', nameRelation, reason: 'not_one_eatery', locationByAreaOnly: false };
  }
  const location = locationOf(place, reading);
  const verdict = VERDICTS[nameRelation][location];
  return {
    verdict,
    nameRelation,
    reason: `${nameRelation}_name_${location}`,
    locationByAreaOnly: verdict === 'yes' && location === 'area_fits',
  };
}

/** Each of the three is enough alone. No price or bill shown is a weak sign: a mark, nothing more. */
export const hasStrongPaymentSign = (signs: PaymentSigns) =>
  signs.statedSponsorship || signs.discountOrBooking || signs.paidPromotionLabel;

/** What the reading rules need to know of a video that was handled */
export type HandledVideo = Pick<JudgedVideo, 'verdict' | 'nameRelation' | 'strongPaymentSign'>;

const isCleanYes = (video: HandledVideo) => video.verdict === 'yes' && !video.strongPaymentSign;

/** Whether the next search result is read: not after a "yes" that counts, and five at most */
export const keepReading = (read: readonly HandledVideo[]) =>
  read.length < MAX_VIDEOS_READ && !read.some(isCleanYes);

/** Every "yes"; without one, the single unconfirmed video most likely to be the place's */
export function keptVideos<Video extends HandledVideo>(read: readonly Video[]): readonly Video[] {
  const yes = read.filter((video) => video.verdict === 'yes');
  if (yes.length > 0) return yes;
  const unconfirmed = read.filter((video) => video.verdict === 'unconfirmed');
  const best = BEST_FIRST.flatMap((relation) =>
    unconfirmed.filter((video) => video.nameRelation === relation),
  );
  return best.slice(0, 1);
}
