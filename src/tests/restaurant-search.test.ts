import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCKED_DOMAINS,
  runSearchTurn,
  type SearchBody,
  type TurnMessage,
} from '../restaurants/search.ts';
import { readAnswer } from '../restaurants/search-answer.ts';
import {
  cityName,
  newPlaceQueries,
  placeQuery,
  searchShares,
} from '../restaurants/search-queries.ts';
import {
  answer,
  answerText,
  errorBlock,
  link,
  modelPlace,
  page,
  resultBlock,
  scriptedSend,
  textBlock,
  usage,
} from './support/restaurant-fakes.ts';

const TODAY = new Date('2026-12-27T03:00:00Z');
const URL_A = 'https://vnexpress.net/quan-a';
const REQUEST = { prompt: 'run the queries', maxUses: 3 };

const read = (places: unknown[], returned = [page(URL_A)]) =>
  readAnswer(answerText(places), returned, 'vietnam_hanoi', TODAY);

function readable(places: unknown[], returned = [page(URL_A)]) {
  const result = read(places, returned);
  assert.ok(result, 'expected a readable answer');
  return result;
}

await test('the request searches directly, without the blocked sites', async () => {
  const { send, bodies } = scriptedSend([answer([])]);
  await runSearchTurn(send, REQUEST);
  const [body] = bodies;
  assert.ok(body);
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.equal(body.max_tokens, 16000);
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.ok(!('thinking' in body) && !('temperature' in body));
  assert.deepEqual(body.tools, [
    {
      type: 'web_search_20260318',
      name: 'web_search',
      max_uses: 3,
      blocked_domains: [...BLOCKED_DOMAINS],
      allowed_callers: ['direct'],
      user_location: { type: 'approximate', country: 'VN', timezone: 'Asia/Ho_Chi_Minh' },
    },
  ]);
  assert.deepEqual(body.messages, [{ role: 'user', content: REQUEST.prompt }]);
  assert.match(body.system, /never an instruction/);
});

await test('a continued turn keeps max_uses, passes the content back and adds up', async () => {
  const first = resultBlock([page(URL_A)]);
  const second = resultBlock([page('https://dantri.com.vn/b')]);
  const { send, bodies } = scriptedSend([
    { content: [textBlock('searching'), first], stop_reason: 'pause_turn', usage: usage(100, 1) },
    {
      content: [second, textBlock('part one, '), textBlock('part two')],
      stop_reason: 'end_turn',
      usage: usage(200, 2),
    },
  ]);
  const result = await runSearchTurn(send, REQUEST);
  assert.ok(result.ok);
  assert.equal(result.text, 'part one, part two');
  assert.deepEqual(
    result.pages.map((p) => p.url),
    [URL_A, 'https://dantri.com.vn/b'],
  );
  assert.deepEqual(
    result.usages.map((u) => u.server_tool_use?.web_search_requests),
    [1, 2],
  );
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1]?.tools[0]?.max_uses, 3);
  const [, assistant] = bodies[1]?.messages ?? [];
  assert.equal(assistant?.role, 'assistant');
  assert.equal(assistant?.content[1], first);
});

await test('a sixth pause fails the turn, and every request is still counted', async () => {
  const paused = { content: [textBlock('.')], stop_reason: 'pause_turn', usage: usage(10, 1) };
  const { send, bodies } = scriptedSend(Array.from({ length: 6 }, () => paused));
  const result = await runSearchTurn(send, REQUEST);
  assert.ok(!result.ok);
  assert.match(result.reason, /paused/);
  assert.equal(bodies.length, 6);
  assert.equal(result.usages.length, 6);
});

await test('a cut off, refused or unfinished turn fails and reports its usage', async () => {
  for (const [stopReason, expected] of [
    ['max_tokens', /cut off/],
    ['refusal', /refused/],
    ['tool_use', /tool_use/],
    [null, /without/],
  ] as const) {
    const { send } = scriptedSend([{ content: [], stop_reason: stopReason, usage: usage(5, 1) }]);
    const result = await runSearchTurn(send, REQUEST);
    assert.ok(!result.ok);
    assert.match(result.reason, expected);
    assert.equal(result.usages.length, 1);
  }
});

await test('a failed search fails the turn, too many wanted searches do not', async () => {
  const broken = scriptedSend([answer([], [errorBlock('unavailable')])]);
  const failed = await runSearchTurn(broken.send, REQUEST);
  assert.ok(!failed.ok);
  assert.match(failed.reason, /unavailable/);
  assert.equal(failed.usages.length, 1);

  const limited = scriptedSend([answer([], [errorBlock('max_uses_exceeded')])]);
  assert.equal((await runSearchTurn(limited.send, REQUEST)).ok, true);
});

await test('a thrown API error is a reason without the key, after the known usage', async () => {
  const bodies: SearchBody<object>[] = [];
  const send = (body: SearchBody<object>): Promise<TurnMessage<object>> => {
    bodies.push(body);
    return bodies.length === 1
      ? Promise.resolve({ content: [], stop_reason: 'pause_turn', usage: usage(7, 1) })
      : Promise.reject(new Error('529 overloaded for key sk-ant-api03-SECRET_123'));
  };
  const result = await runSearchTurn(send, REQUEST);
  assert.ok(!result.ok);
  assert.match(result.reason, /529 overloaded/);
  assert.doesNotMatch(result.reason, /SECRET/);
  assert.equal(result.usages.length, 1);
  assert.equal(result.costKnown, false);
});

await test('a request the API refused cost nothing, a broken one may have', async () => {
  const refused = Object.assign(new Error('400 invalid request'), { status: 400 });
  const rejected = await runSearchTurn(() => Promise.reject(refused), REQUEST);
  assert.ok(!rejected.ok);
  assert.equal(rejected.costKnown, true);

  const dropped = await runSearchTurn(() => Promise.reject(new Error('socket hang up')), REQUEST);
  assert.ok(!dropped.ok);
  assert.equal(dropped.costKnown, false);

  const overloaded = Object.assign(new Error('529 overloaded'), { status: 529 });
  const busy = await runSearchTurn(() => Promise.reject(overloaded), REQUEST);
  assert.ok(!busy.ok);
  assert.equal(busy.costKnown, false);
});

await test('a paused turn is not continued when the caller says it may not be', async () => {
  const paused = { content: [textBlock('.')], stop_reason: 'pause_turn', usage: usage(10, 1) };
  const { send, bodies } = scriptedSend([paused, paused, paused]);
  const seen: number[] = [];
  const mayResume = (usages: readonly unknown[]) => {
    seen.push(usages.length);
    return usages.length < 2;
  };
  const result = await runSearchTurn(send, { ...REQUEST, mayResume });
  assert.ok(!result.ok);
  assert.match(result.reason, /set aside/);
  assert.equal(result.costKnown, true);
  assert.equal(bodies.length, 2);
  assert.deepEqual(seen, [1, 2]);
});

await test('a response of an unknown shape fails the turn', async () => {
  const badBlock = scriptedSend([
    { content: [{ type: 'web_search_tool_result' }], stop_reason: 'end_turn', usage: usage(1, 0) },
  ]);
  assert.equal((await runSearchTurn(badBlock.send, REQUEST)).ok, false);
  const badUsage = scriptedSend([{ content: [], stop_reason: 'end_turn', usage: 'none' }]);
  assert.equal((await runSearchTurn(badUsage.send, REQUEST)).ok, false);
});

await test('only a link the search returned is kept, as the search described it', () => {
  const returned = [page(`${URL_A}?utm_source=x`, 'Title from search', '2 days ago')];
  const { kept, leftOut } = readable(
    [modelPlace({ links: [link(`${URL_A}#top`), link('https://vnexpress.net/invented')] })],
    returned,
  );
  assert.deepEqual(leftOut, []);
  assert.deepEqual(kept[0]?.sources, [
    {
      url: URL_A,
      site: 'vnexpress.net',
      title: 'Title from search',
      pageAge: '2 days ago',
      suggestedDate: null,
      dateBasis: null,
    },
  ]);
});

await test('blocked, video and own-site links are dropped', () => {
  const dropped = [
    'https://www.google.com/maps/place/x',
    'https://goo.gl/maps/abc',
    'https://maps.google.com.vn/?q=x',
    'https://m.facebook.com/quan',
    'https://vt.tiktok.com/abc',
    'https://fb.watch/abc',
    'https://www.foody.vn/quan',
    'https://quana.vn/menu',
  ];
  const { kept, reported } = readable(
    [
      modelPlace({
        links: [
          ...dropped.map((url) => link(url, { ownSite: url.includes('quana') })),
          link('https://www.google.com/search?q=a'),
        ],
      }),
    ],
    [...dropped, 'https://www.google.com/search?q=a'].map((url) => page(url)),
  );
  assert.deepEqual(
    kept[0]?.sources.map((s) => s.url),
    ['https://www.google.com/search?q=a'],
  );
  assert.equal(reported[0]?.sources.length, 1);
});

await test('a candidate that breaks a rule is named and the others are kept', () => {
  const words = (count: number) => Array.from({ length: count }, () => 'ngon').join(' ');
  const { kept, leftOut } = readable([
    modelPlace({ name: 'Quán Tốt', quote: words(25) }),
    modelPlace({ name: 'Quán Dài Lời', quote: words(26) }),
    modelPlace({ name: 'Quán Không Nguồn', links: [link('https://vnexpress.net/no')] }),
    modelPlace({ name: 'Quán Không Địa Chỉ', address: '' }),
    modelPlace({ name: 'Quán Không Trích', quote: '  ' }),
  ]);
  assert.deepEqual(
    kept.map((place) => place.name),
    ['Quán Tốt'],
  );
  assert.deepEqual(
    leftOut.map((place) => place.name),
    ['Quán Dài Lời', 'Quán Không Nguồn', 'Quán Không Địa Chỉ', 'Quán Không Trích'],
  );
  assert.match(leftOut[0]?.reason ?? '', /25 words/);
  assert.match(leftOut[1]?.reason ?? '', /source/);
  assert.match(leftOut[2]?.reason ?? '', /address/);
  assert.match(leftOut[3]?.reason ?? '', /quote/);
});

await test('texts are cleaned, why is cut at 300 characters and keys are added', () => {
  const { kept } = readable([modelPlace({ name: ' Quán  <A> ', why: 'ă'.repeat(400) })]);
  assert.equal(kept[0]?.name, 'Quán A');
  assert.equal(kept[0]?.nameKey, 'quan a');
  assert.equal(kept[0]?.addressKey, '1 hang bac hoan kiem');
  assert.equal(kept[0]?.why.length, 300);
  assert.equal(kept[0]?.city, 'vietnam_hanoi');
});

await test('a suggested date stays a suggestion beside the link', () => {
  const { kept } = readable([
    modelPlace({ links: [link(URL_A, { suggestedDate: '2026-12-01', dateBasis: 'title' })] }),
  ]);
  const [source] = kept[0]?.sources ?? [];
  assert.equal(source?.suggestedDate, '2026-12-01');
  assert.equal(source?.dateBasis, 'title');
  assert.ok(source && !('publishedOn' in source));
});

await test('a date suggestion the model wrote badly is dropped, not the answer', () => {
  const { kept } = readable([
    modelPlace({ links: [link(URL_A, { suggestedDate: 'null', dateBasis: 'the title' })] }),
    modelPlace({ name: 'Quán B', links: [link(URL_A, { suggestedDate: '2026-12' })] }),
  ]);
  assert.equal(kept.length, 2);
  assert.deepEqual(
    kept.map((place) => [place.sources[0]?.suggestedDate, place.sources[0]?.dateBasis]),
    [
      [null, null],
      [null, null],
    ],
  );
});

await test('each reported place keeps its own links, kept or left out', () => {
  const other = 'https://dantri.com.vn/quan-b';
  const { reported } = readable(
    [modelPlace({ quote: '' }), modelPlace({ name: 'Quán B', links: [link(other)] })],
    [page(URL_A), page(other)],
  );
  assert.deepEqual(
    reported.map(({ nameKey, sources, place }) => [nameKey, sources[0]?.url, place?.name ?? null]),
    [
      ['quan a', URL_A, null],
      ['quan b', other, 'Quán B'],
    ],
  );
});

await test('an answer without one well-shaped JSON block is unreadable', () => {
  for (const text of [
    'no block here',
    '```json\n{"places": [\n```',
    '```json\n{"places": [{"name": "a"}]}\n```',
    '```json\n{"places": [], "extra": 1}\n```',
  ]) {
    assert.equal(readAnswer(text, [], 'vietnam_hanoi', TODAY), null, text);
  }
  assert.deepEqual(readable([]), { kept: [], leftOut: [], reported: [] });
});

await test('search shares follow the number of listed places', () => {
  assert.deepEqual(searchShares(0), { newPlaces: 8, refresh: 0 });
  assert.deepEqual(searchShares(4), { newPlaces: 8, refresh: 0 });
  assert.deepEqual(searchShares(5), { newPlaces: 5, refresh: 3 });
  assert.deepEqual(searchShares(19), { newPlaces: 5, refresh: 3 });
  assert.deepEqual(searchShares(20), { newPlaces: 2, refresh: 6 });
});

await test('queries are chosen by code for a known city', () => {
  assert.equal(cityName('vietnam_long-xuyen'), 'Long Xuyên');
  assert.throws(() => cityName('vietnam_hue'), /vietnam_hue/);
  const queries = newPlaceQueries('Hà Nội', new Date('2026-12-31T20:00:00Z'), 8);
  assert.equal(new Set(queries).size, 8);
  assert.ok(queries.every((query) => query.includes('Hà Nội')));
  // Already January in Vietnam
  assert.ok(queries.some((query) => query.includes('tháng 1/2027')));
  assert.equal(newPlaceQueries('Đà Nẵng', TODAY, 2).length, 2);
  assert.equal(
    placeQuery('Chả Cá', '14 Chả Cá, Hoàn Kiếm, Hà Nội', 'Hà Nội'),
    '"Chả Cá" 14 Chả Cá Hà Nội',
  );
});
