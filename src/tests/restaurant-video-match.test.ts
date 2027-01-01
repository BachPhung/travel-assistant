import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  hasStrongPaymentSign,
  judgeVideo,
  keepReading,
  keptVideos,
  type JudgedVideo,
  type PaymentSigns,
  type VideoReading,
} from '../restaurants/video-match.ts';

const PLACE = { city: 'vietnam_hanoi', name: 'Phở Gà Châm', address: '64 Yên Ninh, Ba Đình' };

const reading = (overrides: Partial<VideoReading> = {}): VideoReading => ({
  nameHeard: 'Phở Gà Châm',
  streetHeard: '',
  areaHeard: '',
  areaFits: false,
  mainlyOneEatery: true,
  ...overrides,
});

const verdictOf = (overrides: Partial<VideoReading> = {}, place = PLACE) =>
  judgeVideo(place, reading(overrides)).verdict;

const NAMES = {
  full: 'Phở Gà Châm',
  close: 'Quán phở gà chấm',
  none: '',
  different: 'Bún Thang Bà Tổng',
} as const;

const LOCATIONS = {
  anotherStreet: { streetHeard: 'Nhà Chung' },
  sameStreet: { streetHeard: 'phố Yên Ninh' },
  areaFits: { areaHeard: 'gần chợ Châu Long', areaFits: true },
  nothing: {},
} as const;

const TABLE = {
  full: { anotherStreet: 'no', sameStreet: 'yes', areaFits: 'yes', nothing: 'unconfirmed' },
  close: {
    anotherStreet: 'no',
    sameStreet: 'unconfirmed',
    areaFits: 'unconfirmed',
    nothing: 'unconfirmed',
  },
  none: { anotherStreet: 'no', sameStreet: 'unconfirmed', areaFits: 'no', nothing: 'no' },
  different: { anotherStreet: 'no', sameStreet: 'unconfirmed', areaFits: 'no', nothing: 'no' },
} as const;

for (const name of ['full', 'close', 'none', 'different'] as const) {
  for (const location of ['anotherStreet', 'sameStreet', 'areaFits', 'nothing'] as const) {
    await test(`name ${name}, location ${location}: ${TABLE[name][location]}`, () => {
      const judged = judgeVideo(PLACE, reading({ nameHeard: NAMES[name], ...LOCATIONS[location] }));
      assert.equal(judged.verdict, TABLE[name][location]);
      assert.equal(judged.nameRelation, name);
    });
  }
}

await test('a video that is not mainly about one eatery is "no", whatever it names', () => {
  const list = { mainlyOneEatery: false, streetHeard: 'Yên Ninh' };
  assert.equal(verdictOf(list), 'no');
  assert.equal(judgeVideo(PLACE, reading(list)).reason, 'not_one_eatery');
});

await test('"yes" by an area alone says so', () => {
  const byArea = judgeVideo(PLACE, reading(LOCATIONS.areaFits));
  assert.equal(byArea.locationByAreaOnly, true);
  const byStreet = judgeVideo(PLACE, reading(LOCATIONS.sameStreet));
  assert.equal(byStreet.locationByAreaOnly, false);
});

await test('the street heard wins over an area that fits', () => {
  assert.equal(verdictOf({ streetHeard: 'Nhà Chung', areaHeard: 'Ba Đình', areaFits: true }), 'no');
  assert.equal(verdictOf({ streetHeard: 'Yên Ninh', areaHeard: 'Hồ Tây', areaFits: false }), 'yes');
});

await test('an area that does not fit counts as nothing heard', () => {
  assert.equal(verdictOf({ areaHeard: 'cạnh nhà thờ Lớn', areaFits: false }), 'unconfirmed');
  const other = { nameHeard: NAMES.different, areaHeard: 'cạnh nhà thờ Lớn', areaFits: false };
  assert.equal(verdictOf(other), 'no');
});

await test('an area said to fit although none was heard counts as nothing heard', () => {
  assert.equal(verdictOf({ areaHeard: '', areaFits: true }), 'unconfirmed');
});

await test('the name heard is compared like a listing name', () => {
  assert.equal(verdictOf({ nameHeard: 'phở gà châm - Hà Nội', streetHeard: 'Yên Ninh' }), 'yes');
  assert.equal(verdictOf({ nameHeard: 'Pho Ga Cham', streetHeard: 'Yên Ninh' }), 'yes');
});

await test('a candidate without a street never gets "yes"', () => {
  const noStreet = { ...PLACE, address: 'Ba Đình' };
  assert.equal(verdictOf({ streetHeard: 'Yên Ninh' }, noStreet), 'unconfirmed');
  assert.equal(verdictOf({ areaHeard: 'Ba Đình', areaFits: true }, noStreet), 'unconfirmed');
  assert.equal(
    verdictOf({ nameHeard: NAMES.close, streetHeard: 'Nhà Chung' }, noStreet),
    'unconfirmed',
  );
  assert.equal(verdictOf({ nameHeard: NAMES.different, streetHeard: 'Yên Ninh' }, noStreet), 'no');
});

const signs = (overrides: Partial<PaymentSigns> = {}): PaymentSigns => ({
  statedSponsorship: false,
  discountOrBooking: false,
  paidPromotionLabel: false,
  priceOrBillShown: true,
  ...overrides,
});

await test('each strong sign of payment is enough alone; no price shown is only weak', () => {
  assert.ok(hasStrongPaymentSign(signs({ statedSponsorship: true })));
  assert.ok(hasStrongPaymentSign(signs({ discountOrBooking: true })));
  assert.ok(hasStrongPaymentSign(signs({ paidPromotionLabel: true })));
  assert.ok(!hasStrongPaymentSign(signs({ priceOrBillShown: false })));
  assert.ok(!hasStrongPaymentSign(signs()));
});

const judged = (
  videoId: string,
  overrides: Partial<VideoReading> = {},
  strongPaymentSign = false,
): JudgedVideo => ({
  videoId,
  publishedOn: '2026-11-01',
  strongPaymentSign,
  ...judgeVideo(PLACE, reading(overrides)),
});

const YES = { streetHeard: 'Yên Ninh' };
const NO = { mainlyOneEatery: false };
const UNCONFIRMED_FULL = {};
const UNCONFIRMED_CLOSE = { nameHeard: NAMES.close };
const UNCONFIRMED_NONE = { nameHeard: '', streetHeard: 'Yên Ninh' };
const UNCONFIRMED_DIFFERENT = { nameHeard: NAMES.different, streetHeard: 'Yên Ninh' };

await test('reading stops at the first "yes" without a strong sign of payment', () => {
  assert.equal(keepReading([]), true);
  assert.equal(keepReading([judged('a', NO), judged('b', UNCONFIRMED_FULL)]), true);
  assert.equal(keepReading([judged('a', NO), judged('b', YES)]), false);
});

await test('reading goes on past a "yes" with a strong sign of payment', () => {
  assert.equal(keepReading([judged('a', YES, true)]), true);
  assert.equal(keepReading([judged('a', YES, true), judged('b', YES)]), false);
});

await test('reading stops after five videos', () => {
  const four = ['a', 'b', 'c', 'd'].map((id) => judged(id, NO));
  assert.equal(keepReading(four), true);
  assert.equal(keepReading([...four, judged('e', NO)]), false);
});

await test('every "yes" is kept, paid or not, and nothing else beside them', () => {
  const paid = judged('a', YES, true);
  const clean = judged('c', YES);
  const kept = keptVideos([paid, judged('b', UNCONFIRMED_FULL), clean, judged('d', NO)]);
  assert.deepEqual(kept, [paid, clean]);
});

await test('without a "yes", the unconfirmed video with the best name relation is kept', () => {
  const different = judged('a', UNCONFIRMED_DIFFERENT);
  const none = judged('b', UNCONFIRMED_NONE);
  const close = judged('c', UNCONFIRMED_CLOSE);
  const full = judged('d', UNCONFIRMED_FULL);
  assert.deepEqual(keptVideos([different, none, close, full]), [full]);
  assert.deepEqual(keptVideos([different, none, close]), [close]);
  assert.deepEqual(keptVideos([different, none]), [none]);
  assert.deepEqual(keptVideos([judged('x', NO), different]), [different]);
});

await test('among unconfirmed videos with the same name relation the earlier result is kept', () => {
  const first = judged('a', UNCONFIRMED_CLOSE);
  const second = judged('b', UNCONFIRMED_CLOSE);
  assert.deepEqual(keptVideos([first, second]), [first]);
});

await test('"no" videos are never kept', () => {
  assert.deepEqual(keptVideos([judged('a', NO), judged('b', { nameHeard: '' })]), []);
  assert.deepEqual(keptVideos([]), []);
});

await test('"phố cổ" heard as the street is an area, so the video still reaches the admin', () => {
  assert.equal(verdictOf({ streetHeard: 'phố cổ' }), 'unconfirmed');
  assert.equal(
    verdictOf({ streetHeard: 'phố cổ Hà Nội', areaHeard: 'phố cổ', areaFits: true }),
    'yes',
  );
});
