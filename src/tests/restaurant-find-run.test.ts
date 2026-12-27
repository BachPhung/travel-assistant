import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseNamedPlaces, runFind, type FindOptions } from '../restaurants/find-run.ts';
import { DEFAULT_SETTINGS, openInbox, type Snapshot } from '../restaurants/inbox.ts';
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
  return openInbox(dir);
}

const depsFor = (
  inbox: ReturnType<typeof openInbox>,
  send: (body: SearchBody<object>) => Promise<TurnMessage<object>>,
  settings = DEFAULT_SETTINGS,
) => ({ send, inbox, now: () => NOW, settings });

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
