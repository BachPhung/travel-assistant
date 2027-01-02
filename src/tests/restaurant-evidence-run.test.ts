import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { gatherEvidence, type Sources } from '../restaurants/evidence-run.ts';
import { isRead, openEvidenceStore, type EvidenceRecord } from '../restaurants/evidence-store.ts';
import { openInbox, type LedgerEntry } from '../restaurants/inbox.ts';
import { DEFAULT_SETTINGS, type Settings } from '../restaurants/spending.ts';
import {
  failed,
  fakeSources,
  hit,
  listing,
  NGUYET,
  NOT_THE_PLACE,
  ok,
  reading,
  UNCONFIRMED,
  warningsAnswer,
} from './support/evidence-fakes.ts';

const NOW = new Date('2027-01-02T10:00:00Z'); // 02:00 on 2 January, Pacific
const RUN_1 = { id: '20270102100000000-aaaaaaaa', city: 'vietnam_hanoi' };
const RUN_2 = { id: '20270109100000000-bbbbbbbb', city: 'vietnam_hanoi' };
const folders: string[] = [];
after(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true, force: true }))));

async function setup(settings: Partial<Settings> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'evidence-'));
  folders.push(dir);
  const inbox = openInbox(dir);
  const evidence = openEvidenceStore(dir);
  const clock = { now: NOW };
  const deps = (sources: Sources) => ({
    inbox,
    evidence,
    sources,
    now: () => clock.now,
    settings: { ...DEFAULT_SETTINGS, ...settings },
  });
  const record = async (): Promise<EvidenceRecord> => {
    const found = await evidence.read(NGUYET);
    assert.ok(found, 'a record was written');
    return found;
  };
  return { inbox, evidence, clock, deps, record };
}

const spent = (overrides: Partial<LedgerEntry>): LedgerEntry => ({
  id: `earlier-${Math.random()}`,
  at: NOW.toISOString(),
  runId: 'earlier',
  kind: 'claude',
  usd: 0,
  units: 0,
  held: false,
  ...overrides,
});

const entriesOf = (ledger: readonly LedgerEntry[], kind: LedgerEntry['kind']) =>
  ledger
    .filter((entry) => entry.kind === kind && entry.runId === RUN_1.id)
    .map(({ usd, units, held }) => ({ usd: Number(usd.toFixed(5)), units, held }));

await test('a candidate goes through every step, and each call is in the spending record', async () => {
  const { deps, record, inbox } = await setup();
  const { sources, asked } = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), { state: 'done' });

  const saved = await record();
  assert.equal(saved.finishedAt, NOW.toISOString());
  assert.equal(saved.attempt, 1);
  assert.equal(saved.google?.state === 'found' && saved.google.resolution.outcome, 'taken');
  assert.equal(saved.google?.state === 'found' && saved.google.resolution.placeId, 'ChIJ-nguyet');
  assert.deepEqual(saved.videoReading, { state: 'finished', at: NOW.toISOString() });
  const [video] = saved.videos.filter(isRead);
  assert.equal(video?.verdict, 'yes');
  assert.deepEqual(video?.comments, {
    state: 'found',
    at: NOW.toISOString(),
    texts: ['Bình luận dưới v1'],
    textsDeleted: false,
  });
  assert.equal(saved.warnings?.state, 'read');

  assert.deepEqual(
    { ...asked, warnings: asked.warnings.length },
    { listings: 1, searches: 1, details: ['v1'], reads: ['v1'], comments: ['v1'], warnings: 1 },
  );
  const ledger = await inbox.readLedger();
  assert.deepEqual(entriesOf(ledger, 'places'), [{ usd: 0, units: 1, held: false }]);
  // 11,800 input tokens at $0.30 and 200 others at $2.50 per million; 300 seconds are 5 minutes
  assert.deepEqual(entriesOf(ledger, 'video'), [{ usd: 0.00404, units: 5, held: false }]);
  assert.deepEqual(entriesOf(ledger, 'claude'), [{ usd: 0.00059, units: 0, held: false }]);
});

await test('reading stops at the first "yes", and only its comments are fetched', async () => {
  const { deps, record } = await setup();
  const answers = { v1: NOT_THE_PLACE, v2: UNCONFIRMED, v3: reading() };
  const { sources, asked } = fakeSources({
    hits: ok(['v1', 'v2', 'v3', 'v4'].map(hit)),
    reads: (id) => (id === 'v1' || id === 'v2' || id === 'v3' ? answers[id] : reading()),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  assert.deepEqual(asked.reads, ['v1', 'v2', 'v3']);
  assert.deepEqual(asked.comments, ['v3'], 'not of the "no" or of the unconfirmed one');
  const verdicts = (await record()).videos.map((v) => (isRead(v) ? v.verdict : v.state));
  assert.deepEqual(verdicts, ['no', 'unconfirmed', 'yes']);
});

await test('without a "yes", the one unconfirmed video that is kept gets its comments', async () => {
  const { deps } = await setup();
  const { sources, asked } = fakeSources({
    hits: ok(['v1', 'v2'].map(hit)),
    reads: (id) => (id === 'v1' ? NOT_THE_PLACE : UNCONFIRMED),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  assert.deepEqual(asked.comments, ['v2']);
});

await test('reading goes on past a paid "yes", and ends after five videos', async () => {
  const { deps, record } = await setup();
  const paid = reading({}, { statedSponsorship: true });
  const { sources, asked } = fakeSources({
    hits: ok(['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].map(hit)),
    reads: () => paid,
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  assert.deepEqual(asked.reads, ['v1', 'v2', 'v3', 'v4', 'v5']);
  const saved = await record();
  assert.ok(saved.videos.every((video) => isRead(video) && video.strongPaymentSign));
  assert.equal(saved.videoReading?.state, 'finished');
  assert.deepEqual(asked.comments, ['v1', 'v2', 'v3', 'v4', 'v5'], 'every "yes" is kept');
});

await test("YouTube's paid label is a strong sign of payment; no label is none", async () => {
  const { deps, record } = await setup();
  const { sources } = fakeSources({
    hits: ok(['v1', 'v2'].map(hit)),
    details: (id) => ok({ seconds: 60, description: '', paidLabel: id === 'v1' ? true : null }),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  const signs = (await record()).videos.map((video) => isRead(video) && video.strongPaymentSign);
  assert.deepEqual(signs, [true, false]);
});

await test('a stopped candidate continues without repeating a saved call', async () => {
  const { deps, record, inbox } = await setup({ dailyVideoMinutes: 9 });
  const { sources, asked } = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), {
    state: 'stopped',
    reason: 'daily allowance: video minutes',
  });
  const stopped = await record();
  assert.equal(stopped.finishedAt, null);
  assert.equal(stopped.google?.state, 'found');
  assert.equal(stopped.videoSearch?.state, 'found');
  assert.deepEqual(stopped.videos, []);
  assert.equal(entriesOf(await inbox.readLedger(), 'video').length, 0, 'nothing was set aside');

  const roomy = { ...deps(sources), settings: { ...DEFAULT_SETTINGS, dailyVideoMinutes: 10 } };
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, roomy), { state: 'done' });
  assert.equal(asked.listings, 1);
  assert.equal(asked.searches, 1);
  assert.deepEqual(asked.reads, ['v1']);
});

await test('a Google lookup needs room for two lookups on the Pacific date', async () => {
  const lookups = (units: number, at = NOW.toISOString()) => spent({ kind: 'places', units, at });
  const full = await setup();
  await full.inbox.appendLedger(lookups(29));
  const none = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, full.deps(none.sources)), {
    state: 'stopped',
    reason: 'daily allowance: Google lookups',
  });
  assert.equal(none.asked.listings, 0);
  assert.equal(await full.evidence.read(NGUYET).then((r) => r?.google), null);

  const room = await setup();
  await room.inbox.appendLedger(lookups(28));
  // 07:59 UTC on 2 January is still 1 January in California
  await room.inbox.appendLedger(lookups(30, '2027-01-02T07:59:00Z'));
  const some = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, room.deps(some.sources)), { state: 'done' });
  assert.equal(some.asked.listings, 1);
});

await test('a lookup that was sent twice counts two, and one that was not sent counts nothing', async () => {
  const twice = await setup();
  const retried = fakeSources({ listings: ok([listing()], 2) });
  await gatherEvidence(RUN_1, NGUYET, twice.deps(retried.sources));
  assert.deepEqual(entriesOf(await twice.inbox.readLedger(), 'places'), [
    { usd: 0, units: 2, held: false },
  ]);

  const never = await setup();
  const unsent = fakeSources({ listings: failed('unknown city: nowhere', true, 0) });
  await gatherEvidence(RUN_1, NGUYET, never.deps(unsent.sources));
  assert.deepEqual(entriesOf(await never.inbox.readLedger(), 'places'), []);
});

await test('a video read needs room for twice its cost in the month', async () => {
  const { deps, inbox } = await setup({ monthlyLimitUsd: 1 });
  await inbox.appendLedger(spent({ usd: 0.91 }));
  const { sources, asked } = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), {
    state: 'stopped',
    reason: 'monthly limit',
  });
  assert.deepEqual(asked.reads, []);
});

await test('warnings need room in the month too', async () => {
  const { deps, inbox, record } = await setup({ monthlyLimitUsd: 1 });
  await inbox.appendLedger(spent({ usd: 0.96 }));
  const { sources, asked } = fakeSources({ hits: ok([]) });
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), {
    state: 'stopped',
    reason: 'monthly limit',
  });
  assert.equal(asked.warnings.length, 0);
  assert.equal((await record()).warnings, null);
});

const videoEntries = async (result: ReturnType<typeof reading>) => {
  const { deps, inbox, record } = await setup();
  const { sources } = fakeSources({ hits: ok([hit('v1')]), reads: () => result });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  const [video] = (await record()).videos;
  return { entries: entriesOf(await inbox.readLedger(), 'video'), state: video?.state };
};

await test('what a video read leaves in the spending record', async () => {
  const twice = await videoEntries({ ...reading(), requests: 2 });
  assert.deepEqual(twice.entries, [{ usd: 0.00808, units: 10, held: false }], 'sent twice');

  const refused = await videoEntries({ ...failed('Gemini answered 400: no', true), usage: null });
  assert.deepEqual(refused, { entries: [], state: 'unavailable' });

  const silent = await videoEntries({
    ...failed('Gemini did not answer in time', false, 2),
    usage: null,
  });
  assert.deepEqual(silent.entries, [{ usd: 0.1, units: 10, held: true }], 'kept as set aside');

  const partial = { totalTokens: 500, inputTokens: null, outputTokens: null };
  const unknown = await videoEntries({ ...reading(), usage: partial });
  assert.deepEqual(unknown, { entries: [{ usd: 0.1, units: 10, held: true }], state: 'read' });

  const used = { totalTokens: 9000, inputTokens: 9000, outputTokens: 0 };
  const useless = await videoEntries({
    ...failed('Gemini did not return the fields'),
    usage: used,
  });
  assert.deepEqual(useless.entries, [{ usd: 0.0027, units: 5, held: false }]);
});

await test('warnings rejected outright cost nothing; an unknown cost stays set aside', async () => {
  const rejected = await setup();
  const refusal = Object.assign(new Error('invalid key'), { status: 401 });
  const first = fakeSources({ hits: ok([]), warnings: () => Promise.reject(refusal) });
  await gatherEvidence(RUN_1, NGUYET, rejected.deps(first.sources));
  assert.deepEqual(entriesOf(await rejected.inbox.readLedger(), 'claude'), []);
  const saved = await rejected.record();
  assert.equal(saved.warnings?.state, 'unavailable');
  assert.ok(saved.finishedAt, 'an unavailable source does not stop the candidate');

  const broken = await setup();
  const second = fakeSources({ hits: ok([]), warnings: () => Promise.reject(new Error('reset')) });
  await gatherEvidence(RUN_1, NGUYET, broken.deps(second.sources));
  assert.deepEqual(entriesOf(await broken.inbox.readLedger(), 'claude'), [
    { usd: 0.05, units: 0, held: true },
  ]);
});

await test('a source that fails marks the candidate, and the others are still asked', async () => {
  const { deps, record } = await setup();
  const { sources, asked } = fakeSources({
    listings: failed('Google Places answered 403: denied', true),
    comments: () => failed('YouTube comments answered 500: oops'),
  });
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), { state: 'done' });
  const saved = await record();
  assert.deepEqual(saved.google, {
    state: 'unavailable',
    at: NOW.toISOString(),
    reason: 'Google Places answered 403: denied',
  });
  const [video] = saved.videos.filter(isRead);
  assert.equal(video?.comments?.state, 'unavailable');
  assert.deepEqual(asked.reads, ['v1']);
  assert.equal(saved.warnings?.state, 'read', 'no texts: read without asking a model');
  assert.equal(asked.warnings.length, 0);
});

await test('a source whose key is not set is unavailable, and nothing is sent to it', async () => {
  const { deps, record, inbox } = await setup();
  const { sources, asked } = fakeSources({ listings: null, hits: null, reads: null });
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), { state: 'done' });
  const saved = await record();
  const reasons = [saved.google, saved.videoSearch, saved.videoReading].map(
    (part) => part?.state === 'unavailable' && part.reason,
  );
  assert.deepEqual(reasons, ['key not set', 'key not set', 'no video search']);
  assert.deepEqual(await inbox.readLedger(), []);
  assert.equal(asked.warnings.length, 0);

  const noModel = await setup();
  const withoutGemini = fakeSources({ reads: null });
  await gatherEvidence(RUN_1, NGUYET, noModel.deps(withoutGemini.sources));
  assert.deepEqual(withoutGemini.asked.details, [], 'no details without the model that reads');
  const reading = (await noModel.record()).videoReading;
  assert.equal(reading?.state === 'unavailable' && reading.reason, 'key not set');
});

await test('reading is unavailable after two videos in a row that could not be read', async () => {
  const { deps, record } = await setup();
  const { sources, asked } = fakeSources({
    hits: ok(['v1', 'v2', 'v3', 'v4'].map(hit)),
    details: (id) =>
      id === 'v1'
        ? failed('YouTube has no video v1')
        : ok({ seconds: 60, description: '', paidLabel: false }),
    reads: () => ({ ...failed('Gemini answered 429: quota', true, 2), usage: null }),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  const saved = await record();
  assert.deepEqual(asked.details, ['v1', 'v2']);
  assert.deepEqual(asked.reads, ['v2']);
  assert.deepEqual(
    saved.videos.map((video) => video.state),
    ['unavailable', 'unavailable'],
  );
  assert.deepEqual(saved.videoReading, {
    state: 'unavailable',
    at: NOW.toISOString(),
    reason: 'Gemini answered 429: quota',
  });
  assert.ok(saved.finishedAt);
});

await test('one video that could not be read does not end the reading', async () => {
  const { deps, record } = await setup();
  const { sources, asked } = fakeSources({
    reads: (id) =>
      id === 'v1' ? { ...failed('Gemini answered 400: private', true), usage: null } : reading(),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  assert.deepEqual(asked.reads, ['v1', 'v2']);
  assert.equal((await record()).videoReading?.state, 'finished');
});

await test('warnings are read from the taken listing and the kept videos only', async () => {
  const taken = await setup();
  const first = fakeSources({
    warnings: () =>
      Promise.resolve(warningsAnswer([{ kind: 'closed', quote: 'đã đóng cửa từ tháng 10' }])),
  });
  await gatherEvidence(RUN_1, NGUYET, taken.deps(first.sources));
  const prompt = first.asked.warnings[0]?.messages[0]?.content ?? '';
  assert.ok(prompt.includes('Quán này đã đóng cửa từ tháng 10 rồi'));
  assert.ok(prompt.includes('Bình luận dưới v1'));
  const saved = await taken.record();
  assert.deepEqual(saved.warnings?.state === 'read' && saved.warnings.warnings, [
    { kind: 'closed', quote: 'đã đóng cửa từ tháng 10' },
  ]);

  const notTaken = await setup();
  const other = listing({ name: 'Phở Gà Huyền Hương', reviews: ['Đánh giá của quán khác'] });
  const second = fakeSources({
    listings: ok([other]),
    reads: () => NOT_THE_PLACE,
    hits: ok([hit('v1')]),
  });
  await gatherEvidence(RUN_1, NGUYET, notTaken.deps(second.sources));
  assert.equal(second.asked.warnings.length, 0, 'a suggestion may be another business');
  const unresolved = await notTaken.record();
  assert.equal(
    unresolved.google?.state === 'found' && unresolved.google.resolution.outcome,
    'to_admin',
  );
  assert.equal(
    unresolved.google?.state === 'found' && unresolved.google.resolution.reason,
    'no_match',
  );
});

await test('warnings are never read from texts that were deleted', async () => {
  const { deps, record, clock, evidence } = await setup();
  const { sources, asked } = fakeSources({ hits: ok([]) });
  const tight = { ...deps(sources), settings: { ...DEFAULT_SETTINGS, monthlyLimitUsd: 0.04 } };
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, tight), {
    state: 'stopped',
    reason: 'monthly limit',
  });
  assert.equal((await record()).warnings, null);

  clock.now = new Date(NOW.getTime() + 31 * 86_400_000);
  assert.equal(await evidence.deleteOldTexts(clock.now), 1);
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, deps(sources)), { state: 'done' });
  assert.equal(asked.warnings.length, 0);
  assert.deepEqual((await record()).warnings, {
    state: 'unavailable',
    at: clock.now.toISOString(),
    reason: 'texts deleted',
  });
});

await test('a later run keeps finished evidence and asks nothing', async () => {
  const { deps, record } = await setup();
  const first = fakeSources();
  await gatherEvidence(RUN_1, NGUYET, deps(first.sources));
  const later = fakeSources();
  assert.deepEqual(await gatherEvidence(RUN_2, NGUYET, deps(later.sources)), { state: 'done' });
  assert.equal(later.asked.listings + later.asked.searches + later.asked.warnings.length, 0);
  assert.equal((await record()).runId, RUN_1.id);
});

await test('a later run continues evidence that was not finished', async () => {
  const { deps, record } = await setup({ dailyVideoMinutes: 9 });
  const first = fakeSources();
  await gatherEvidence(RUN_1, NGUYET, deps(first.sources));
  const later = fakeSources();
  const roomy = { ...deps(later.sources), settings: DEFAULT_SETTINGS };
  assert.deepEqual(await gatherEvidence(RUN_2, NGUYET, roomy), { state: 'done' });
  assert.equal(later.asked.listings, 0, 'the lookup of the first run is kept');
  assert.deepEqual(later.asked.reads, ['v1']);
  const saved = await record();
  assert.deepEqual({ runId: saved.runId, attempt: saved.attempt }, { runId: RUN_2.id, attempt: 1 });
});

await test('a later run gathers again, once, what had a source unavailable', async () => {
  const { deps, record } = await setup();
  const down = fakeSources({ listings: failed('Google Places did not answer in time', false, 2) });
  await gatherEvidence(RUN_1, NGUYET, deps(down.sources));
  assert.equal((await record()).google?.state, 'unavailable');

  const up = fakeSources();
  await gatherEvidence(RUN_2, NGUYET, deps(up.sources));
  assert.deepEqual(
    { listings: up.asked.listings, searches: up.asked.searches, reads: up.asked.reads },
    { listings: 1, searches: 1, reads: ['v1'] },
    'from nothing',
  );
  const again = await record();
  assert.deepEqual(
    { runId: again.runId, attempt: again.attempt, google: again.google?.state },
    { runId: RUN_2.id, attempt: 2, google: 'found' },
  );

  const resumed = fakeSources();
  await gatherEvidence(RUN_2, NGUYET, deps(resumed.sources));
  assert.equal(resumed.asked.listings, 0, 'a resume of the same run starts nothing over');
});

await test('evidence that was gathered again stays as it is, whatever it lacks', async () => {
  const { deps, record } = await setup();
  const down = () => fakeSources({ listings: failed('Google Places answered 500: oops') });
  await gatherEvidence(RUN_1, NGUYET, deps(down().sources));
  await gatherEvidence(RUN_2, NGUYET, deps(down().sources));
  assert.equal((await record()).attempt, 2);
  const third = fakeSources();
  const run3 = { ...RUN_2, id: '20270116100000000-cccccccc' };
  await gatherEvidence(run3, NGUYET, deps(third.sources));
  assert.equal(third.asked.listings, 0);
  assert.equal((await record()).runId, RUN_2.id);
});

await test('nothing is gathered again while a key is missing', async () => {
  const { deps, record } = await setup();
  await gatherEvidence(RUN_1, NGUYET, deps(fakeSources({ listings: null }).sources));
  const stillMissing = fakeSources({ reads: null });
  await gatherEvidence(RUN_2, NGUYET, deps(stillMissing.sources));
  assert.equal(stillMissing.asked.listings, 0);
  assert.deepEqual(
    await record().then((r) => ({ runId: r.runId, attempt: r.attempt })),
    { runId: RUN_1.id, attempt: 1 },
    'the one retry is not used up',
  );
});

await test('warnings lost to deleted texts, or one unreadable video, start nothing over', async () => {
  const { deps, record } = await setup();
  const { sources } = fakeSources({
    reads: (id) =>
      id === 'v1' ? { ...failed('Gemini answered 400: private', true), usage: null } : reading(),
  });
  await gatherEvidence(RUN_1, NGUYET, deps(sources));
  const later = fakeSources();
  await gatherEvidence(RUN_2, NGUYET, deps(later.sources));
  assert.equal(later.asked.listings, 0);
  assert.equal((await record()).runId, RUN_1.id);
});

await test('an older run leaves evidence alone that a newer run owns', async () => {
  const { deps, record } = await setup({ dailyVideoMinutes: 9 });
  await gatherEvidence(RUN_2, NGUYET, deps(fakeSources().sources));
  const older = fakeSources();
  const roomy = { ...deps(older.sources), settings: DEFAULT_SETTINGS };
  assert.deepEqual(await gatherEvidence(RUN_1, NGUYET, roomy), { state: 'done' });
  assert.deepEqual(older.asked.reads, []);
  assert.equal((await record()).runId, RUN_2.id);
});
