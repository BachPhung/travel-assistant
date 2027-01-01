import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  findListings,
  findVideos,
  isClosed,
  videoComments,
  videoDetails,
} from '../restaurants/evidence.ts';
import { fakeTransport, json, onlyCall } from './support/provider-fakes.ts';

const KEY = 'google-key-123456';
const PLACE = { city: 'vietnam_hanoi', name: 'Phở Gà Nguyệt', address: '5B Phủ Doãn, Hoàn Kiếm' };
const NOW = new Date('2026-12-30T05:00:00Z');

const failed = (
  reason: string,
  requests: number,
  refused: boolean,
  code: string | null = null,
) => ({
  ok: false,
  reason,
  requests,
  refused,
  code,
});

const googlePlace = (overrides: Record<string, unknown> = {}) => ({
  id: 'ChIJ-1',
  displayName: { text: 'Phở Gà Nguyệt', languageCode: 'vi' },
  formattedAddress: '5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội 100000',
  businessStatus: 'OPERATIONAL',
  rating: 4.4,
  userRatingCount: 3927,
  googleMapsUri: 'https://maps.google.com/?cid=1',
  reviews: [
    {
      rating: 5,
      text: { text: 'Translated: good pho' },
      originalText: { text: 'Phở ngon, nước dùng đậm' },
      authorAttribution: { displayName: 'Nguyễn Văn A' },
    },
  ],
  ...overrides,
});

await test('a place is looked up by its name, street and city, in Vietnamese', async () => {
  const { transport, calls } = fakeTransport(json({ places: [] }));
  await findListings(PLACE, KEY, transport);
  const call = onlyCall(calls);
  assert.equal(call.url.href, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(call.headers.get('X-Goog-Api-Key'), KEY);
  assert.deepEqual(call.fields, {
    textQuery: 'Phở Gà Nguyệt, 5B Phủ Doãn, Hà Nội',
    languageCode: 'vi',
    regionCode: 'VN',
    pageSize: 5,
  });
  const mask = call.headers.get('X-Goog-FieldMask') ?? '';
  for (const field of ['id', 'displayName', 'formattedAddress', 'businessStatus', 'rating']) {
    assert.ok(mask.split(',').includes(`places.${field}`), field);
  }
  assert.ok(mask.includes('places.userRatingCount,'), mask);
  assert.ok(mask.includes('places.reviews.originalText'), mask);
  assert.ok(!mask.includes('authorAttribution'), 'author names are not asked for');
});

await test('a listing is read with its reviews, without their authors', async () => {
  const { transport } = fakeTransport(json({ places: [googlePlace()] }));
  assert.deepEqual(await findListings(PLACE, KEY, transport), {
    ok: true,
    requests: 1,
    value: [
      {
        placeId: 'ChIJ-1',
        name: 'Phở Gà Nguyệt',
        address: '5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội 100000',
        status: 'OPERATIONAL',
        rating: 4.4,
        ratingCount: 3927,
        mapsUrl: 'https://maps.google.com/?cid=1',
        reviews: ['Phở ngon, nước dùng đậm'],
      },
    ],
  });
});

await test('what Google leaves out of a listing is read as unknown', async () => {
  const bare = { id: 'ChIJ-2', displayName: { text: 'Quán Mới' } };
  const { transport } = fakeTransport(json({ places: [bare] }));
  const result = await findListings(PLACE, KEY, transport);
  assert.deepEqual(result.ok && result.value, [
    {
      placeId: 'ChIJ-2',
      name: 'Quán Mới',
      address: '',
      status: 'unknown',
      rating: null,
      ratingCount: null,
      mapsUrl: '',
      reviews: [],
    },
  ]);
});

await test('a listing without an id or a name is left out; no listings is an empty answer', async () => {
  const places = [googlePlace({ id: undefined }), googlePlace({ displayName: undefined })];
  const { transport } = fakeTransport(json({ places }));
  const result = await findListings(PLACE, KEY, transport);
  assert.deepEqual(result, { ok: true, value: [], requests: 1 });
  const none = fakeTransport(json({}));
  const nothing = await findListings(PLACE, KEY, none.transport);
  assert.deepEqual(nothing, { ok: true, value: [], requests: 1 });
});

await test('at most five reviews are kept, each cut to 1,000 characters', async () => {
  const review = (text: string) => ({ originalText: { text } });
  const reviews = [
    review('a'.repeat(1500)),
    { text: { text: 'only the translation' } },
    { rating: 1 },
    ...['c', 'd', 'e', 'f'].map(review),
  ];
  const { transport } = fakeTransport(json({ places: [googlePlace({ reviews })] }));
  const result = await findListings(PLACE, KEY, transport);
  const [listing] = result.ok ? result.value : [];
  assert.deepEqual(listing?.reviews, ['a'.repeat(1000), 'only the translation', 'c', 'd', 'e']);
});

await test('Google failing is reported as unavailable, without the key', async () => {
  const denied = { error: { message: `The key ${KEY} is restricted` } };
  const { transport } = fakeTransport(json(denied, 403));
  assert.deepEqual(
    await findListings(PLACE, KEY, transport),
    failed('Google Places answered 403: The key [key] is restricted', 1, true),
  );
});

await test('an answer of another shape is a failure that may have been counted', async () => {
  const { transport } = fakeTransport(json({ places: 'none' }));
  assert.deepEqual(
    await findListings(PLACE, KEY, transport),
    failed('Google Places answered in a shape that cannot be read', 1, false),
  );
});

await test('a retried lookup counts two requests', async () => {
  const { transport } = fakeTransport(json({}, 503), json({ places: [googlePlace()] }));
  const result = await findListings(PLACE, KEY, transport);
  assert.equal(result.ok && result.requests, 2);
});

await test('a rating out of range, or a map link that is not https, is read as unknown', async () => {
  const odd = googlePlace({
    rating: 7,
    userRatingCount: -3,
    googleMapsUri: 'javascript:alert(1)',
  });
  const { transport } = fakeTransport(json({ places: [odd] }));
  const result = await findListings(PLACE, KEY, transport);
  const [listing] = result.ok ? result.value : [];
  assert.deepEqual(
    { rating: listing?.rating, ratingCount: listing?.ratingCount, mapsUrl: listing?.mapsUrl },
    { rating: null, ratingCount: null, mapsUrl: '' },
  );
});

await test('a city outside the catalog is not looked up', async () => {
  const { transport, calls } = fakeTransport();
  const nowhere = { ...PLACE, city: 'nowhere' };
  const unknown = failed('unknown city: nowhere', 0, true);
  assert.deepEqual(await findListings(nowhere, KEY, transport), unknown);
  assert.deepEqual(await findVideos(nowhere, NOW, KEY, transport), unknown);
  assert.equal(calls.length, 0);
});

const searchItem = (videoId: string | undefined, title = 'Ăn thử phở gà') => ({
  id: { kind: 'youtube#video', videoId },
  snippet: { title, channelTitle: 'Kênh Ăn', publishedAt: '2026-11-02T10:00:00Z' },
});

await test('videos are searched by name and city, in Vietnamese, of the last 12 months', async () => {
  const { transport, calls } = fakeTransport(json({ items: [] }));
  await findVideos(PLACE, NOW, KEY, transport);
  const { url, headers } = onlyCall(calls);
  assert.equal(`${url.origin}${url.pathname}`, 'https://youtube.googleapis.com/youtube/v3/search');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    part: 'snippet',
    q: 'Phở Gà Nguyệt Hà Nội',
    type: 'video',
    maxResults: '5',
    regionCode: 'VN',
    relevanceLanguage: 'vi',
    publishedAfter: '2025-12-30T00:00:00.000Z',
  });
  assert.equal(headers.get('X-Goog-Api-Key'), KEY);
  assert.ok(!url.href.includes(KEY), 'the key is not part of the address');
});

await test('found videos are read in the order given, with entities decoded', async () => {
  const items = [
    searchItem('v1', 'Ph&#7903; g&#xE0; &amp; &quot;b&#250;n&quot; &#39;ngon&#39; &nbsp;'),
    searchItem(undefined),
    searchItem('v2'),
  ];
  const { transport } = fakeTransport(json({ items }));
  const result = await findVideos(PLACE, NOW, KEY, transport);
  assert.deepEqual(result.ok && result.value, [
    {
      videoId: 'v1',
      title: 'Phở gà & "bún" \'ngon\' &nbsp;',
      channel: 'Kênh Ăn',
      publishedAt: '2026-11-02T10:00:00Z',
    },
    {
      videoId: 'v2',
      title: 'Ăn thử phở gà',
      channel: 'Kênh Ăn',
      publishedAt: '2026-11-02T10:00:00Z',
    },
  ]);
});

await test('no videos is an empty answer, and YouTube failing is unavailable', async () => {
  const none = fakeTransport(json({}));
  const nothing = await findVideos(PLACE, NOW, KEY, none.transport);
  assert.deepEqual(nothing, { ok: true, value: [], requests: 1 });
  const quota = { error: { message: 'Quota exceeded', errors: [{ reason: 'quotaExceeded' }] } };
  const failing = fakeTransport(json(quota, 403));
  assert.deepEqual(
    await findVideos(PLACE, NOW, KEY, failing.transport),
    failed('YouTube search answered 403: Quota exceeded', 1, true, 'quotaExceeded'),
  );
  const odd = fakeTransport(json({ items: [{ id: 'v1' }] }));
  assert.deepEqual(
    await findVideos(PLACE, NOW, KEY, odd.transport),
    failed('YouTube search answered in a shape that cannot be read', 1, false),
  );
});

const details = (overrides: Record<string, unknown> = {}) => ({
  items: [
    {
      snippet: { description: 'Mã giảm giá: PHO10' },
      contentDetails: { duration: 'PT12M30S' },
      paidProductPlacementDetails: { hasPaidProductPlacement: true },
      ...overrides,
    },
  ],
});

await test("a video's length, description and paid label are read", async () => {
  const { transport, calls } = fakeTransport(json(details()));
  assert.deepEqual(await videoDetails('v1', KEY, transport), {
    ok: true,
    requests: 1,
    value: { seconds: 750, description: 'Mã giảm giá: PHO10', paidLabel: true },
  });
  const { url } = onlyCall(calls);
  assert.equal(url.pathname, '/youtube/v3/videos');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    part: 'snippet,contentDetails,paidProductPlacementDetails',
    id: 'v1',
  });
});

await test('a length of hours is read, and what is missing stays unknown', async () => {
  const long = fakeTransport(json(details({ contentDetails: { duration: 'PT1H2M3S' } })));
  const read = await videoDetails('v1', KEY, long.transport);
  assert.equal(read.ok && read.value.seconds, 3723);

  const bare = fakeTransport(json({ items: [{}] }));
  assert.deepEqual(await videoDetails('v1', KEY, bare.transport), {
    ok: true,
    requests: 1,
    value: { seconds: null, description: '', paidLabel: null },
  });
  const odd = fakeTransport(json(details({ contentDetails: { duration: 'P1D' } })));
  const unreadable = await videoDetails('v1', KEY, odd.transport);
  assert.equal(unreadable.ok && unreadable.value.seconds, null);
});

await test('a video YouTube no longer has is a failure', async () => {
  const { transport } = fakeTransport(json({ items: [] }));
  assert.deepEqual(
    await videoDetails('v1', KEY, transport),
    failed('YouTube has no video v1', 1, false),
  );
});

const thread = (text: string) => ({
  snippet: {
    topLevelComment: { snippet: { textDisplay: text, authorDisplayName: '@someone' } },
  },
});

await test('the 20 most relevant comments are read as plain text, without authors', async () => {
  const items = [thread('Quán này đóng cửa rồi'), thread('b'.repeat(1200)), { snippet: {} }];
  const { transport, calls } = fakeTransport(json({ items }));
  assert.deepEqual(await videoComments('v1', KEY, transport), {
    ok: true,
    requests: 1,
    value: ['Quán này đóng cửa rồi', 'b'.repeat(1000)],
  });
  const { url } = onlyCall(calls);
  assert.equal(url.pathname, '/youtube/v3/commentThreads');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    part: 'snippet',
    videoId: 'v1',
    order: 'relevance',
    maxResults: '20',
    textFormat: 'plainText',
  });
});

await test('comments switched off are no comments, not a failure', async () => {
  const off = {
    error: {
      code: 403,
      message: 'Comments are disabled',
      errors: [{ reason: 'commentsDisabled' }],
    },
  };
  const { transport } = fakeTransport(json(off, 403));
  const none = await videoComments('v1', KEY, transport);
  assert.deepEqual(none, { ok: true, value: [], requests: 1 });

  const denied = { error: { code: 403, message: 'Forbidden', errors: [{ reason: 'forbidden' }] } };
  const other = fakeTransport(json(denied, 403));
  assert.deepEqual(
    await videoComments('v1', KEY, other.transport),
    failed('YouTube comments answered 403: Forbidden', 1, true, 'forbidden'),
  );
});

await test('a place is closed when Google says so, for a time or for good', () => {
  assert.equal(isClosed('CLOSED_PERMANENTLY'), true);
  assert.equal(isClosed('CLOSED_TEMPORARILY'), true);
  assert.equal(isClosed('OPERATIONAL'), false);
  assert.equal(isClosed('unknown'), false);
});
