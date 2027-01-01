import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  queueOrder,
  scoreCandidate,
  type ScoredArticle,
  type ScoredVideo,
  type ScoreInput,
} from '../restaurants/score.ts';

const DAY_0 = Date.UTC(2026, 8, 1);
const day = (offset: number) => new Date(DAY_0 + offset * 86_400_000).toISOString().slice(0, 10);

const article = (site: string, date: string | null, title = `About ${site}`): ScoredArticle => ({
  site,
  title,
  date,
  dateConfirmed: date !== null,
});

const video = (publishedOn: string, overrides: Partial<ScoredVideo> = {}): ScoredVideo => ({
  publishedOn,
  verdict: 'yes',
  confirmed: false,
  strongPaymentSign: false,
  ...overrides,
});

const input = (overrides: Partial<ScoreInput> = {}): ScoreInput => ({
  rating: 4.4,
  ratingCount: 1200,
  closed: false,
  articles: [],
  videos: [],
  ...overrides,
});

const score = (overrides: Partial<ScoreInput> = {}) => scoreCandidate(input(overrides));
const sourcesOf = (articles: readonly ScoredArticle[], videos: readonly ScoredVideo[] = []) =>
  score({ articles, videos }).sources;

const EXAMPLES = [
  {
    name: '4.4 from 1,200 ratings, one article',
    given: { rating: 4.4, ratingCount: 1200, articles: [article('a.vn', day(0))] },
    customers: 34,
    sources: 15,
    total: 49,
  },
  {
    name: '4.9 from 60 ratings, one article and three videos in the same week',
    given: {
      rating: 4.9,
      ratingCount: 60,
      articles: [article('a.vn', day(0))],
      videos: [video(day(1)), video(day(3)), video(day(6))],
    },
    customers: 25,
    sources: 15,
    total: 40,
  },
  {
    name: 'the same, the article two months before the videos',
    given: {
      rating: 4.9,
      ratingCount: 60,
      articles: [article('a.vn', day(0))],
      videos: [video(day(61)), video(day(63)), video(day(66))],
    },
    customers: 25,
    sources: 35,
    total: 60,
  },
  {
    name: '4.3 from 5,000 ratings, four dated articles over a year, many videos',
    given: {
      rating: 4.3,
      ratingCount: 5000,
      articles: [
        article('a.vn', day(0)),
        article('b.vn', day(90)),
        article('c.vn', day(200)),
        article('d.vn', day(330)),
      ],
      videos: [video(day(10)), video(day(100)), video(day(300))],
    },
    customers: 31,
    sources: 50,
    total: 81,
  },
  {
    name: '4.6 from 150 ratings, two articles and a video within ten days',
    given: {
      rating: 4.6,
      ratingCount: 150,
      articles: [article('a.vn', day(0)), article('b.vn', day(4))],
      videos: [video(day(10))],
    },
    customers: 29,
    sources: 15,
    total: 44,
  },
  {
    name: '5.0 from 3 ratings, no source',
    given: { rating: 5, ratingCount: 3 },
    customers: 13,
    sources: 0,
    total: 13,
  },
];

for (const { name, given, customers, sources, total } of EXAMPLES) {
  await test(`example: ${name}`, () => {
    const result = score(given);
    assert.deepEqual(
      { customers: result.customers, sources: result.sources, total: result.total },
      { customers, sources, total },
    );
    assert.equal(result.outOf, 100);
    assert.equal(result.partial, false);
  });
}

await test('the Customers part stays within 0 and 50', () => {
  assert.equal(score({ rating: 1, ratingCount: 9000 }).customers, 0);
  assert.equal(score({ rating: 3.8, ratingCount: 1_000_000 }).customers, 0);
  assert.equal(score({ rating: 5, ratingCount: 100_000 }).customers, 50);
});

await test('without a rating the score is partial, out of 50', () => {
  for (const missing of [
    { rating: null, ratingCount: null },
    { rating: 4.5, ratingCount: null },
    { rating: null, ratingCount: 300 },
    { rating: 4.5, ratingCount: 0 },
  ]) {
    const result = score({ ...missing, articles: [article('a.vn', day(0))] });
    assert.deepEqual(
      { customers: result.customers, total: result.total, outOf: result.outOf },
      { customers: null, total: 15, outOf: 50 },
    );
    assert.equal(result.partial, true);
  }
});

await test('sources give 0, 15, 35 and 50 points', () => {
  const spread = [0, 30, 60, 90].map((offset, index) => article(`site${index}.vn`, day(offset)));
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((count) => sourcesOf(spread.slice(0, count))),
    [0, 15, 35, 50, 50],
  );
});

await test('a source joins a group up to 13 days after the first source of that group', () => {
  const at = (...offsets: number[]) =>
    sourcesOf(offsets.map((offset, index) => article(`site${index}.vn`, day(offset))));
  assert.equal(at(0, 10, 20), 35, 'days 0, 10 and 20 are two groups');
  assert.equal(at(0, 13), 15);
  assert.equal(at(0, 14), 35);
  assert.equal(at(20, 0, 10), 35, 'the order given does not matter');
});

await test('undated websites together are one group', () => {
  const undated = ['a.vn', 'b.vn', 'c.vn'].map((site) => article(site, null));
  assert.equal(sourcesOf(undated), 15);
  assert.equal(sourcesOf([...undated.slice(0, 2), article('d.vn', day(0))]), 35);
});

await test('articles on one website are one source, dated by the earliest', () => {
  const sameSite = [article('a.vn', day(40), 'Later'), article('a.vn', day(0), 'First')];
  assert.equal(sourcesOf(sameSite), 15);
  assert.equal(sourcesOf([...sameSite, article('b.vn', day(10))]), 15, 'day 10 joins day 0');
  assert.equal(sourcesOf([...sameSite, article('b.vn', day(30))]), 35);
});

await test('the same title on several websites is one source', () => {
  const copies = [
    article('a.vn', day(0), 'Quán phở mới gây sốt'),
    article('b.vn', day(40), 'Quán Phở Mới Gây Sốt!'),
    article('c.vn', day(80), 'quan pho moi gay sot'),
  ];
  assert.equal(sourcesOf(copies), 15);
  assert.equal(sourcesOf([...copies, article('d.vn', day(80), 'Another story')]), 35);
});

await test('articles without a title are not merged by it', () => {
  assert.equal(sourcesOf([article('a.vn', day(0), ''), article('b.vn', day(40), '')]), 35);
});

await test('all videos together are one source, dated by the earliest that counts', () => {
  assert.equal(sourcesOf([], [video(day(0)), video(day(100)), video(day(200))]), 15);
  const paidFirst = [video(day(0), { strongPaymentSign: true }), video(day(40))];
  assert.equal(sourcesOf([article('a.vn', day(30))], paidFirst), 15, 'the video source is day 40');
  assert.equal(sourcesOf([article('a.vn', day(20))], paidFirst), 35);
});

await test('a video that is not about the place, or shows a strong sign of payment, counts nothing', () => {
  assert.equal(sourcesOf([], [video(day(0), { verdict: 'no' })]), 0);
  assert.equal(sourcesOf([], [video(day(0), { strongPaymentSign: true })]), 0);
  assert.equal(sourcesOf([], [video(day(0), { verdict: 'no', confirmed: true })]), 0);
});

await test('an unconfirmed video counts only once an admin confirmed it', () => {
  assert.equal(sourcesOf([], [video(day(0), { verdict: 'unconfirmed' })]), 0);
  assert.equal(sourcesOf([], [video(day(0), { verdict: 'unconfirmed', confirmed: true })]), 15);
  const paid = video(day(0), { verdict: 'unconfirmed', confirmed: true, strongPaymentSign: true });
  assert.equal(sourcesOf([], [paid]), 0);
});

await test('a suggested date is used for grouping and shown as unconfirmed', () => {
  const suggested = { ...article('b.vn', day(40)), dateConfirmed: false };
  const result = score({ articles: [article('a.vn', day(0)), suggested] });
  assert.equal(result.sources, 35);
  assert.ok(
    result.reasons.some((reason) => reason.includes('b.vn') && reason.includes('unconfirmed')),
  );
  const confirmed = score({ articles: [article('a.vn', day(0)), article('b.vn', day(40))] });
  assert.ok(!confirmed.reasons.some((reason) => reason.includes('unconfirmed')));
});

await test('the reasons say when several sources count as one', () => {
  const burst = [article('a.vn', day(0)), article('b.vn', day(3)), article('c.vn', day(13))];
  const { reasons } = score({ articles: burst, videos: [video(day(5))] });
  assert.ok(reasons.includes('4 sources within 14 days, counted as 1'), reasons.join(' | '));
  const undated = score({ articles: [article('a.vn', null), article('b.vn', null)] });
  assert.ok(
    undated.reasons.includes('2 undated sources, counted as 1'),
    undated.reasons.join(' | '),
  );
});

await test('the reasons name the rating and the videos that count nothing', () => {
  const { reasons } = score({
    videos: [video(day(0), { strongPaymentSign: true }), video(day(1), { verdict: 'unconfirmed' })],
  });
  assert.ok(reasons.includes('Customers 34 of 50: 4.4 from 1,200 ratings'), reasons.join(' | '));
  assert.ok(reasons.includes('1 video with a strong sign of payment counts as no source'));
  assert.ok(reasons.includes('1 unconfirmed video counts as no source until an admin confirms it'));
  const partial = score({ rating: null });
  assert.ok(partial.reasons.includes('No Google rating: partial score, out of 50'));
});

await test('the same input gives the same score, in whatever order it is given', () => {
  const articles = [article('a.vn', day(0)), article('b.vn', null), article('c.vn', day(50))];
  const videos = [video(day(20)), video(day(2))];
  const forward = score({ articles, videos });
  const backward = score({ articles: [...articles].reverse(), videos: [...videos].reverse() });
  assert.deepEqual(forward, score({ articles, videos }));
  assert.equal(backward.total, forward.total);
  assert.deepEqual([...backward.reasons].sort(), [...forward.reasons].sort());
});

await test('a date that is not a date counts as undated', () => {
  assert.equal(sourcesOf([article('a.vn', 'soon'), article('b.vn', null)]), 15);
});

await test('a video date with a time of day is read by its day', () => {
  const videos = [video(`${day(13)}T23:59:00Z`)];
  assert.equal(sourcesOf([article('a.vn', day(0))], videos), 15);
});

await test('the queue goes by score, a partial score counting its missing part as 25', () => {
  const full60 = score({
    rating: 4.9,
    ratingCount: 60,
    articles: [article('a.vn', day(0)), article('b.vn', day(60))],
  });
  const partial35 = score({
    rating: null,
    articles: [article('a.vn', day(0)), article('b.vn', day(60))],
  });
  const full49 = score({ articles: [article('a.vn', day(0))] });
  assert.equal(full60.total, 60);
  assert.equal(partial35.total, 35);
  const queue = [full49, partial35, full60].sort(queueOrder);
  assert.deepEqual(
    queue,
    [full60, partial35, full49],
    'partial 35 stands as 60, after the full 60',
  );
});

await test('a closed place is marked and comes last, whatever its score', () => {
  const closed = score({ closed: true, rating: 5, ratingCount: 100_000 });
  const low = score({ rating: 5, ratingCount: 3 });
  assert.equal(closed.closed, true);
  assert.ok(closed.reasons.includes('Google reports this place as closed'));
  assert.deepEqual([closed, low].sort(queueOrder), [low, closed]);
  assert.equal(closed.total, 50, 'it keeps its score and can still be listed');
});

await test('a counting video with an unreadable date is an undated source', () => {
  assert.equal(sourcesOf([], [video('soon')]), 15);
  assert.equal(sourcesOf([article('a.vn', null)], [video('soon')]), 15);
  assert.equal(sourcesOf([article('a.vn', day(0))], [video('soon')]), 35);
  assert.equal(sourcesOf([article('a.vn', day(0))], [video('soon'), video(day(5))]), 15);
});
