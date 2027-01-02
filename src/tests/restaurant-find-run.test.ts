import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Sources } from '../restaurants/evidence-run.ts';
import { openEvidenceStore } from '../restaurants/evidence-store.ts';
import { parseNamedPlaces, runFind, type FindOptions } from '../restaurants/find-run.ts';
import { openInbox, type Snapshot } from '../restaurants/inbox.ts';
import { DEFAULT_SETTINGS } from '../restaurants/spending.ts';
import type { SearchBody, TurnMessage } from '../restaurants/search.ts';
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
import { fakeSources, listing, ok, reading } from './support/evidence-fakes.ts';

const NOW = new Date('2026-12-27T03:00:00Z');
const URL_A = 'https://vnexpress.net/quan-a';
const CITY_RUN: FindOptions = { city: 'vietnam_hanoi', places: null, resume: false };
const RESUME: FindOptions = { ...CITY_RUN, resume: true };
const folders: string[] = [];
after(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true, force: true }))));

async function setup(files: Record<string, unknown> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'find-'));
  folders.push(dir);
  await mkdir(path.join(dir, 'candidates'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, name), JSON.stringify(content));
  }
  return Object.assign(openInbox(dir), { dir });
}

// No key of an outside source is set: every candidate's evidence is marked unavailable
const NO_SOURCES: Sources = {
  findListings: null,
  youtube: null,
  readVideo: null,
  sendWarnings: () => Promise.reject(new Error('no warnings are expected')),
};

const depsFor = (
  inbox: Awaited<ReturnType<typeof setup>>,
  send: (body: SearchBody<object>) => Promise<TurnMessage<object>>,
  settings = DEFAULT_SETTINGS,
  sources = NO_SOURCES,
) => ({
  send,
  inbox,
  evidence: openEvidenceStore(inbox.dir),
  sources,
  now: () => NOW,
  settings,
  warn: () => {},
});

const listed = (id: number, lastRefreshedAt: string | null = null) => ({
  id: `p${id}`,
  name: `Listed ${id}`,
  address: `${id} Hàng Gai`,
  status: 'listed' as const,
  lastRefreshedAt,
});

const snapshot = (places: Snapshot['cities'][number]['places']): Snapshot => ({
  takenAt: NOW.toISOString(),
  database: 'neon',
  cities: [{ city: 'vietnam_hanoi', on: true, places }],
});

const spent = (usd: number) => ({
  id: 'earlier-1',
  at: NOW.toISOString(),
  runId: 'earlier',
  kind: 'claude' as const,
  usd,
  units: 0,
  held: false,
});

await test('a city run keeps candidates and records what it cost', async () => {
  const inbox = await setup();
  const { send, bodies } = scriptedSend([
    answer([modelPlace(), modelPlace({ name: 'Quán Không Nguồn', links: [] })], [], 8),
  ]);
  const result = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(result.state, 'done');
  assert.deepEqual(result.kept, ['Quán A']);
  assert.deepEqual(
    result.leftOut.map((place) => place.name),
    ['Quán Không Nguồn'],
  );
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0]?.tools[0]?.max_uses, 8);
  const [waiting] = await inbox.readWaiting('vietnam_hanoi');
  assert.equal(waiting?.sources[0]?.url, URL_A);
  assert.deepEqual(waiting?.runIds, [result.runId]);
  const [record] = await inbox.readRuns();
  assert.equal(record?.state, 'done');
  assert.equal(record?.finishedAt, NOW.toISOString());
  assert.equal(record?.summary?.searches, 8);
  const [cost] = await inbox.readLedger();
  assert.equal(cost?.units, 8);
  assert.equal(record?.summary?.usd, cost?.usd);
});

await test('the run is recorded before its first request', async () => {
  const inbox = await setup();
  const states: string[] = [];
  const send = async (): Promise<TurnMessage<object>> => {
    states.push(...(await inbox.readRuns()).map((run) => run.state));
    return answer([]);
  };
  await runFind(CITY_RUN, depsFor(inbox, send));
  assert.deepEqual(states, ['running']);
});

await test('refresh searches go to the places refreshed longest ago', async () => {
  const places = [
    listed(1, '2026-12-20T00:00:00Z'),
    listed(2, '2026-10-01T00:00:00Z'),
    listed(3),
    listed(4, '2026-11-01T00:00:00Z'),
    listed(5, '2026-12-01T00:00:00Z'),
  ];
  const inbox = await setup({ 'snapshot.json': snapshot(places) });
  const { send, bodies } = scriptedSend([
    answer([]),
    answer([modelPlace({ name: 'Listed 3', address: '3 Hàng Gai' })]),
  ]);
  const result = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(result.state, 'done');
  assert.deepEqual(
    bodies.map((body) => body.tools[0]?.max_uses),
    [5, 3],
  );
  const [message] = bodies[1]?.messages ?? [];
  assert.ok(message?.role === 'user');
  const prompt = message.content;
  assert.ok(prompt.indexOf('"Listed 3" 3 Hàng Gai') < prompt.indexOf('"Listed 2"'));
  assert.ok(prompt.indexOf('"Listed 2"') < prompt.indexOf('"Listed 4"'));
  assert.doesNotMatch(prompt, /Listed 1|Listed 5/);
  const [waiting] = await inbox.readWaiting('vietnam_hanoi');
  assert.equal(waiting?.catalogPlaceId, 'p3');
});

await test('catalog places are left out of new places, rejected ones always', async () => {
  const places = [
    ...[1, 2, 3, 4, 5].map((id) => listed(id)),
    { ...listed(6), status: 'pending' as const },
    { ...listed(7), status: 'rejected' as const },
  ];
  const inbox = await setup({ 'snapshot.json': snapshot(places) });
  const asModel = (id: number) => modelPlace({ name: `LISTED ${id}`, address: `${id} Hang Gai` });
  const { send } = scriptedSend([
    answer([asModel(1), asModel(6), asModel(7)]),
    answer([asModel(2), asModel(7)]),
  ]);
  const result = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.deepEqual(result.kept, ['LISTED 2']);
  assert.deepEqual(
    result.leftOut.map(({ name, reason }) => [name, reason]),
    [
      ['LISTED 1', 'already in the catalog'],
      ['LISTED 6', 'already in the catalog'],
      ['LISTED 7', 'already in the catalog'],
      ['LISTED 7', 'rejected in the catalog'],
    ],
  );
});

await test('dismissed places are left out, undecided ones stay and gain links', async () => {
  const dismissed = [{ city: 'vietnam_hanoi', nameKey: 'quan b', addressKey: '2 hang bac' }];
  const inbox = await setup({ 'dismissed.json': dismissed });
  const places = [modelPlace(), modelPlace({ name: 'Quán B', address: '2 Hàng Bạc' })];
  await runFind(CITY_RUN, depsFor(inbox, scriptedSend([answer(places)]).send));
  const second = answer(
    [modelPlace({ links: [link('https://dantri.com.vn/b')] })],
    [resultBlock([page('https://dantri.com.vn/b')])],
  );
  const result = await runFind(CITY_RUN, depsFor(inbox, scriptedSend([second]).send));
  assert.equal(result.state, 'done');
  const waiting = await inbox.readWaiting('vietnam_hanoi');
  assert.equal(waiting.length, 1);
  assert.deepEqual(
    waiting[0]?.sources.map((source) => source.url),
    [URL_A, 'https://dantri.com.vn/b'],
  );
  assert.equal(waiting[0]?.runIds.length, 2);
});

await test('a failed or unreadable request adds nothing, and its usage is counted', async () => {
  const unreadable = { content: [textBlock('sorry')], stop_reason: 'end_turn', usage: usage(9, 1) };
  for (const [bad, reason] of [
    [unreadable, /unreadable/],
    [answer([], [errorBlock('unavailable')]), /unavailable/],
  ] as const) {
    const inbox = await setup({ 'snapshot.json': snapshot([1, 2, 3, 4, 5].map((i) => listed(i))) });
    const { send } = scriptedSend([answer([modelPlace()]), bad]);
    const result = await runFind(CITY_RUN, depsFor(inbox, send));
    assert.equal(result.state, 'failed');
    assert.match(result.reason ?? '', reason);
    assert.deepEqual(await inbox.readWaiting('vietnam_hanoi'), []);
    assert.equal((await inbox.readRuns())[0]?.state, 'failed');
    assert.equal((await inbox.readLedger()).length, 2);
  }
});

await test('a request the API refused fails the run, costs nothing and hides the key', async () => {
  const inbox = await setup();
  const refused = Object.assign(new Error('401 invalid x-api-key sk-ant-SECRET'), { status: 401 });
  const result = await runFind(
    CITY_RUN,
    depsFor(inbox, () => Promise.reject(refused)),
  );
  assert.equal(result.state, 'failed');
  assert.match(result.reason ?? '', /401/);
  assert.doesNotMatch(JSON.stringify([result, await inbox.readRuns()]), /SECRET/);
  assert.deepEqual(await inbox.readLedger(), []);
});

await test('a request that broke off is counted at what was set aside for it', async () => {
  const inbox = await setup();
  const result = await runFind(
    CITY_RUN,
    depsFor(inbox, () => Promise.reject(new Error('socket hang up'))),
  );
  assert.equal(result.state, 'failed');
  const [line] = await inbox.readLedger();
  // 8 searches at 1 cent and 50 cents for tokens
  assert.equal(Math.round((line?.usd ?? 0) * 100), 58);
  assert.equal(line?.held, true);
});

await test('the amount is set aside before the request and replaced by the real cost', async () => {
  const inbox = await setup();
  const during: number[] = [];
  const reply = answer([modelPlace()], [], 3);
  const send = async () => {
    during.push(...(await inbox.readLedger()).map((line) => line.usd));
    return reply;
  };
  await runFind(CITY_RUN, depsFor(inbox, send));
  assert.deepEqual(
    during.map((usd) => Math.round(usd * 100)),
    [58],
  );
  const ledger = await inbox.readLedger();
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0]?.held, false);
  assert.equal(ledger[0]?.units, 3);
  // 2,000 input and 1,000 output tokens, and 3 searches
  assert.equal(Math.round((ledger[0]?.usd ?? 0) * 10_000), 307);
});

await test('a paused turn that would pass what was set aside is not continued', async () => {
  const inbox = await setup();
  const costly = { content: [textBlock('.')], stop_reason: 'pause_turn', usage: usage(600_000, 1) };
  const { send, bodies } = scriptedSend([costly, answer([modelPlace()])]);
  const result = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(result.state, 'failed');
  assert.match(result.reason ?? '', /set aside/);
  assert.equal(bodies.length, 1);
  assert.equal((await inbox.readLedger())[0]?.held, false);
});

await test('the monthly limit stops a run before the request is sent', async () => {
  const inbox = await setup();
  await inbox.appendLedger(spent(7.9));
  const { send, bodies } = scriptedSend([]);
  const result = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(result.state, 'stopped');
  assert.equal(result.reason, 'monthly limit');
  assert.equal(bodies.length, 0);
  assert.equal((await inbox.readRuns())[0]?.state, 'stopped');

  const next = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(next.state, 'blocked');
  assert.match(next.reason ?? '', /--resume/);
  assert.equal((await inbox.readRuns()).length, 1);
});

await test('a resume finishes without repeating an answered request', async () => {
  const inbox = await setup({ 'snapshot.json': snapshot([1, 2, 3, 4, 5].map((i) => listed(i))) });
  // Room for the first request (0.55 set aside) but not for the second (0.53) after it
  await inbox.appendLedger(spent(7.44));
  const first = scriptedSend([answer([modelPlace()], [], 5)]);
  const stopped = await runFind(CITY_RUN, depsFor(inbox, first.send));
  assert.equal(stopped.state, 'stopped');
  assert.equal(first.bodies.length, 1);
  assert.deepEqual(await inbox.readWaiting('vietnam_hanoi'), []);

  const still = await runFind(RESUME, depsFor(inbox, scriptedSend([]).send));
  assert.equal(still.state, 'stopped');

  const rest = scriptedSend([answer([])]);
  const roomy = { ...DEFAULT_SETTINGS, monthlyLimitUsd: 20 };
  const done = await runFind(RESUME, depsFor(inbox, rest.send, roomy));
  assert.equal(done.state, 'done');
  assert.equal(done.runId, stopped.runId);
  assert.equal(rest.bodies.length, 1);
  assert.equal(rest.bodies[0]?.tools[0]?.max_uses, 3);
  assert.deepEqual(done.kept, ['Quán A']);
  assert.equal((await inbox.readRuns()).length, 1);
});

await test('a resume needs a stopped run of the same city', async () => {
  const inbox = await setup();
  const { send, bodies } = scriptedSend([]);
  const none = await runFind(RESUME, depsFor(inbox, send));
  assert.equal(none.state, 'blocked');
  assert.match(none.reason ?? '', /no stopped run/);

  await inbox.appendLedger(spent(8));
  await runFind(CITY_RUN, depsFor(inbox, send));
  const other = await runFind({ ...RESUME, city: 'vietnam_da-nang' }, depsFor(inbox, send));
  assert.equal(other.state, 'blocked');
  assert.match(other.reason ?? '', /vietnam_hanoi/);
  assert.equal(bodies.length, 0);
});

await test('an unknown city or a bad named place is blocked before anything', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([]);
  const unknown = await runFind({ ...CITY_RUN, city: 'vietnam_hue' }, depsFor(inbox, send));
  assert.equal(unknown.state, 'blocked');
  assert.match(unknown.reason ?? '', /vietnam_hue/);
  for (const places of [[], [{ name: '', address: '1 Hàng Bạc' }]]) {
    const result = await runFind({ ...CITY_RUN, places }, depsFor(inbox, send));
    assert.equal(result.state, 'blocked');
  }
  assert.deepEqual(await inbox.readRuns(), []);
});

await test('named places give one candidate each, also without a source', async () => {
  const inbox = await setup();
  const places = [
    { name: 'Chả Cá', address: '14 Chả Cá, Hoàn Kiếm' },
    { name: 'Phở Thìn', address: '13 Lò Đúc' },
  ];
  const { send, bodies } = scriptedSend([
    answer([
      modelPlace({ name: 'Cha Ca (model spelling)' }),
      modelPlace({ name: 'Chả Cá', quote: '' }),
    ]),
    answer([]),
  ]);
  const result = await runFind({ ...CITY_RUN, places }, depsFor(inbox, send));
  assert.equal(result.state, 'done');
  assert.deepEqual(result.kept, ['Chả Cá', 'Phở Thìn']);
  assert.deepEqual(
    bodies.map((body) => body.tools[0]?.max_uses),
    [1, 1],
  );
  const waiting = await inbox.readWaiting('vietnam_hanoi');
  assert.deepEqual(
    waiting.map(({ name, address, sources }) => [name, address, sources.length]),
    [
      ['Chả Cá', '14 Chả Cá, Hoàn Kiếm', 1],
      ['Phở Thìn', '13 Lò Đúc', 0],
    ],
  );
  assert.equal((await inbox.readRuns())[0]?.mode, 'places');
});

await test('a named place takes only what the answer says about that place', async () => {
  const inbox = await setup();
  const other = 'https://dantri.com.vn/top-10';
  const reply = {
    content: [
      resultBlock([page(URL_A), page(other)]),
      textBlock(
        answerText([
          modelPlace({ name: 'Quán Khác', quote: 'Quán Khác rất đông', links: [link(other)] }),
          modelPlace({ name: 'phở thìn', quote: 'Phở Thìn Lò Đúc', links: [link(URL_A)] }),
        ]),
      ),
    ],
    stop_reason: 'end_turn',
    usage: usage(2000, 1),
  };
  const places = [{ name: 'Phở Thìn', address: '13 Lò Đúc' }];
  await runFind({ ...CITY_RUN, places }, depsFor(inbox, scriptedSend([reply]).send));
  const [waiting] = await inbox.readWaiting('vietnam_hanoi');
  assert.equal(waiting?.quote, 'Phở Thìn Lò Đúc');
  assert.deepEqual(
    waiting?.sources.map((source) => source.url),
    [URL_A],
  );
});

await test('a named place takes the only reported place whatever its spelling, and none of two strangers', async () => {
  const inbox = await setup();
  const places = [
    { name: 'Phở Thìn', address: '13 Lò Đúc' },
    { name: 'Chả Cá', address: '14 Chả Cá' },
  ];
  const { send } = scriptedSend([
    answer([modelPlace({ name: 'Pho Thin Lo Duc (model spelling)' })]),
    answer([modelPlace({ name: 'Quán X' }), modelPlace({ name: 'Quán Y' })]),
  ]);
  await runFind({ ...CITY_RUN, places }, depsFor(inbox, send));
  const waiting = await inbox.readWaiting('vietnam_hanoi');
  assert.deepEqual(
    waiting.map(({ name, sources, quote }) => [name, sources.length, quote]),
    [
      ['Phở Thìn', 1, 'Quán A mới mở ở Hàng Bạc'],
      ['Chả Cá', 0, ''],
    ],
  );
});

await test('a named place is searched and kept also when it was dismissed', async () => {
  const dismissed = [{ city: 'vietnam_hanoi', nameKey: 'pho thin', addressKey: '13 lo duc' }];
  const inbox = await setup({ 'dismissed.json': dismissed });
  const places = [{ name: 'Phở Thìn', address: '13 Lò Đúc' }];
  const { send } = scriptedSend([answer([modelPlace()])]);
  const result = await runFind({ ...CITY_RUN, places }, depsFor(inbox, send));
  assert.deepEqual(result.kept, ['Phở Thìn']);
  assert.deepEqual(result.leftOut, []);
  assert.equal((await inbox.readWaiting('vietnam_hanoi')).length, 1);
});

await test('a places file gives names and addresses of the run city only', () => {
  const line = (extra: Record<string, unknown>) =>
    JSON.stringify({ city: 'vietnam_hanoi', name: 'A', address: '1 B', ...extra });
  assert.deepEqual(parseNamedPlaces(`${line({ set: 'bad' })}\n\n`, 'vietnam_hanoi'), [
    { name: 'A', address: '1 B' },
  ]);
  assert.throws(
    () => parseNamedPlaces(`${line({})}\n${line({ city: 'vietnam_da-nang' })}`, 'vietnam_hanoi'),
    /line 2.*vietnam_da-nang/,
  );
  assert.throws(() => parseNamedPlaces('{', 'vietnam_hanoi'), /line 1/);
  assert.throws(() => parseNamedPlaces(line({ name: 3 }), 'vietnam_hanoi'), /line 1/);
});

// Sources that know "Quán A" at 1 Hàng Bạc, the place the faked search answers with
const sourcesForQuanA = (overrides: Parameters<typeof fakeSources>[0] = {}) =>
  fakeSources({
    listings: ok([
      listing({ placeId: 'ChIJ-a', name: 'Quán A', address: '1 P. Hàng Bạc, Hoàn Kiếm' }),
    ]),
    reads: () => reading({ nameHeard: 'Quán A', streetHeard: 'Hàng Bạc' }),
    ...overrides,
  });

await test('after its searches a run gathers evidence, and tells it with the score', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()], [], 8)]);
  const { sources, asked } = sourcesForQuanA();
  const result = await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(result.state, 'done');
  assert.deepEqual(result.evidence, [
    {
      name: 'Quán A',
      lines: [
        'Google: Quán A, 1 P. Hàng Bạc, Hoàn Kiếm (4.4 from 3971)',
        'video yes: https://www.youtube.com/watch?v=v1 (full_name_same_street)',
        'no warnings',
        'score 71 of 100',
        '  Customers 36 of 50: 4.4 from 3,971 ratings',
        '  Sources 35 of 50: 2 counted',
      ],
    },
  ]);
  assert.deepEqual([asked.listings, asked.reads], [1, ['v1']]);
  const [record] = await inbox.readRuns();
  assert.deepEqual(record?.candidates, [
    {
      nameKey: 'quan a',
      addressKey: '1 hang bac hoan kiem',
      name: 'Quán A',
      address: '1 Hàng Bạc, Hoàn Kiếm',
      inCatalog: false,
    },
  ]);
  const ledger = await inbox.readLedger();
  const total = ledger.reduce((sum, entry) => sum + entry.usd, 0);
  assert.equal(ledger.length, 4, 'the search, the lookup, the video and the warnings');
  assert.equal(record?.summary?.usd, total, "the run's record holds the cost of its evidence too");
});

await test('the searches are merged and recorded before the first evidence call', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()])]);
  const seen: unknown[] = [];
  const { sources } = sourcesForQuanA();
  const watching = {
    ...sources,
    findListings: async (place: Parameters<NonNullable<typeof sources.findListings>>[0]) => {
      const [run] = await inbox.readRuns();
      seen.push(run?.state, run?.summary?.kept, run?.candidates.length);
      seen.push((await inbox.readWaiting('vietnam_hanoi')).length);
      return sources.findListings ? sources.findListings(place) : ok([]);
    },
  };
  await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, watching));
  assert.deepEqual(seen, ['running', ['Quán A'], 1, 1]);
});

await test('a run stopped by a daily allowance continues without a second search or lookup', async () => {
  const inbox = await setup();
  const { send, bodies } = scriptedSend([answer([modelPlace()])]);
  const { sources, asked } = sourcesForQuanA();
  const tight = { ...DEFAULT_SETTINGS, dailyVideoMinutes: 9 };
  const stopped = await runFind(CITY_RUN, depsFor(inbox, send, tight, sources));
  assert.deepEqual([stopped.state, stopped.reason], ['stopped', 'daily allowance: video minutes']);
  assert.deepEqual(stopped.evidence[0]?.lines.at(-1), 'evidence not finished: no score');
  const scoreLine = (lines: readonly string[] = []) =>
    lines.find((line) => line.startsWith('score'));
  const [record] = await inbox.readRuns();
  assert.deepEqual([record?.state, record?.finishedAt], ['stopped', null]);

  const blocked = await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(blocked.state, 'blocked', 'no new run while one is stopped');

  const resumed = await runFind(RESUME, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(resumed.state, 'done');
  assert.equal(scoreLine(resumed.evidence[0]?.lines), 'score 71 of 100');
  assert.equal(bodies.length, 1, 'the search was not sent again');
  assert.deepEqual([asked.listings, asked.searches, asked.reads], [1, 1, ['v1']]);
  assert.equal((await inbox.readWaiting('vietnam_hanoi')).length, 1);
});

await test('a resume that still has no room stops again and loses nothing', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()])]);
  const { sources, asked } = sourcesForQuanA();
  const tight = { ...DEFAULT_SETTINGS, dailyVideoMinutes: 9 };
  await runFind(CITY_RUN, depsFor(inbox, send, tight, sources));
  const again = await runFind(RESUME, depsFor(inbox, send, tight, sources));
  assert.deepEqual([again.state, again.reason], ['stopped', 'daily allowance: video minutes']);
  assert.equal(asked.listings, 1);
});

await test('a new run does not start when fewer than two Google lookups are left', async () => {
  const lookups = { ...spent(0), kind: 'places' as const, units: 29 };
  const inbox = await setup({ 'ledger.jsonl': lookups });
  const { send, bodies } = scriptedSend([answer([modelPlace()])]);
  const { sources } = sourcesForQuanA();
  const refused = await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(refused.state, 'blocked');
  assert.match(refused.reason ?? '', /fewer than two Google lookups are left for today/);
  assert.equal(bodies.length, 0);
  assert.deepEqual(await inbox.readRuns(), []);

  const withoutKey = await runFind(CITY_RUN, depsFor(inbox, send));
  assert.equal(withoutKey.state, 'done', 'without the Google key no lookup is needed');
});

await test('a run that ended unexpectedly while gathering is continued, with a warning', async () => {
  const inbox = await setup();
  const { send, bodies } = scriptedSend([answer([modelPlace()])]);
  const crashing = sourcesForQuanA({
    warnings: () => Promise.reject(new Error('no call expected')),
  });
  const broken = {
    ...crashing.sources,
    youtube: crashing.sources.youtube && {
      ...crashing.sources.youtube,
      findVideos: () => Promise.reject(new Error('the laptop lid was closed')),
    },
  };
  await assert.rejects(runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, broken)));
  const [left] = await inbox.readRuns();
  assert.deepEqual([left?.state, left?.summary?.kept], ['running', ['Quán A']]);

  const warnings: string[] = [];
  const { sources, asked } = sourcesForQuanA();
  const deps = {
    ...depsFor(inbox, send, DEFAULT_SETTINGS, sources),
    warn: (m: string) => warnings.push(m),
  };
  const resumed = await runFind(RESUME, deps);
  assert.equal(resumed.state, 'done');
  assert.equal(resumed.runId, left?.id);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /only when the command that started it is no longer running/);
  assert.equal(bodies.length, 1);
  assert.equal(asked.listings, 0, 'the lookup saved before the crash is kept');
});

await test('only the newest run of a city is continued after it ended unexpectedly', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()])]);
  const done = await runFind(CITY_RUN, depsFor(inbox, send));
  const [record] = await inbox.readRuns();
  assert.ok(record);
  const interrupted = (id: string, startedAt: string, city = record.city) => ({
    ...record,
    id,
    city,
    startedAt,
    state: 'running' as const,
    finishedAt: null,
  });
  await inbox.writeRun(interrupted('older', '2026-12-20T00:00:00.000Z'));
  const nothing = await runFind(RESUME, depsFor(inbox, send));
  assert.equal(nothing.reason, 'there is no stopped run to resume', `${done.runId} came after it`);

  await inbox.writeRun(interrupted('newer', '2026-12-28T00:00:00.000Z'));
  await inbox.writeRun(interrupted('newest', '2026-12-29T00:00:00.000Z'));
  // A later run that never got through its searches found nothing again: it closes no window
  await inbox.writeRun({
    ...interrupted('died-searching', '2026-12-29T12:00:00.000Z'),
    state: 'failed',
    summary: null,
    candidates: [],
  });
  const resumed = await runFind(RESUME, depsFor(inbox, send));
  assert.deepEqual([resumed.state, resumed.runId], ['done', 'newest']);

  await inbox.writeRun({
    ...interrupted('saigon', '2026-12-30T00:00:00.000Z', 'vietnam_ho-chi-minh-city'),
    state: 'stopped',
  });
  await inbox.writeRun(interrupted('last', '2026-12-31T00:00:00.000Z'));
  const blocked = await runFind(RESUME, depsFor(inbox, send));
  assert.deepEqual(
    [blocked.state, blocked.reason],
    ['blocked', 'the stopped run is for vietnam_ho-chi-minh-city'],
  );
});

await test('a run that ended during its searches is not continued this way', async () => {
  const inbox = await setup();
  const failing = () => Promise.reject(new Error('unexpected'));
  const throwing = { ...depsFor(inbox, failing), inbox: { ...inbox, appendLedger: failing } };
  await assert.rejects(runFind(CITY_RUN, throwing));
  const [left] = await inbox.readRuns();
  assert.deepEqual([left?.state, left?.summary], ['running', null]);
  const resumed = await runFind(RESUME, depsFor(inbox, failing));
  assert.deepEqual(
    [resumed.state, resumed.reason],
    ['blocked', 'there is no stopped run to resume'],
  );
});

await test('no evidence is gathered for a place the catalog holds', async () => {
  const held = { ...listed(1), name: 'Quán A', address: '1 Hàng Bạc, Hoàn Kiếm' };
  const places = [held, ...[2, 3, 4, 5].map((id) => listed(id))];
  const inbox = await setup({ 'snapshot.json': snapshot(places) });
  const { send } = scriptedSend([answer([]), answer([modelPlace()])]);
  const { sources, asked } = sourcesForQuanA();
  const result = await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(result.state, 'done');
  assert.deepEqual(result.evidence, [
    { name: 'Quán A', lines: ['already in the catalog: no evidence gathered'] },
  ]);
  assert.equal(asked.listings, 0);
});

await test('a place found by two requests is gathered for once; two spellings of one Google place are told', async () => {
  const inbox = await setup();
  const twin = modelPlace({ address: '1 Hàng Bạc' });
  const { send } = scriptedSend([answer([modelPlace(), modelPlace(), twin])]);
  const { sources, asked } = sourcesForQuanA();
  const result = await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  assert.equal(asked.listings, 2);
  assert.equal(result.evidence.length, 2);
  for (const { lines } of result.evidence) assert.ok(lines.includes('same Google place as Quán A'));
  assert.equal(
    (await inbox.readWaiting('vietnam_hanoi')).length,
    2,
    'both stay: joining is for the admin',
  );
});

await test('old texts are deleted by every run, also by one that does not start', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()])]);
  const { sources } = sourcesForQuanA();
  await runFind(CITY_RUN, depsFor(inbox, send, DEFAULT_SETTINGS, sources));
  const store = openEvidenceStore(inbox.dir);
  const later = { ...depsFor(inbox, send), now: () => new Date(NOW.getTime() + 31 * 86_400_000) };
  const blocked = await runFind({ ...CITY_RUN, city: 'nowhere' }, later);
  assert.equal(blocked.state, 'blocked');
  const [record] = await store.readCity('vietnam_hanoi');
  assert.equal(record?.google?.state === 'found' && record.google.textsDeleted, true);
});

await test('a run file written before candidates were recorded is still read', async () => {
  const inbox = await setup();
  const { send } = scriptedSend([answer([modelPlace()])]);
  const done = await runFind(CITY_RUN, depsFor(inbox, send));
  const file = path.join(inbox.dir, 'runs', `${done.runId}.json`);
  const [record] = await inbox.readRuns();
  assert.ok(record);
  const { candidates: _candidates, ...older } = record;
  await writeFile(file, JSON.stringify(older));
  assert.deepEqual((await inbox.readRuns())[0]?.candidates, []);
});
