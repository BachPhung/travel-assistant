import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  mergeWaiting,
  openInbox,
  type FoundCandidate,
  type LedgerEntry,
  type RunRecord,
} from '../restaurants/inbox.ts';
import {
  canSpend,
  claudeCostUsd,
  DEFAULT_SETTINGS,
  mayContinueTurn,
  monthSpendUsd,
  pacificDate,
  readSettings,
  searchReserveUsd,
  unitsLeftToday,
} from '../restaurants/spending.ts';

const NOW = new Date('2026-12-27T10:00:00Z');
const folders: string[] = [];
after(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true, force: true }))));

async function freshFolder(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'inbox-'));
  folders.push(dir);
  return dir;
}

let entries = 0;
const entry = (at: string, usd: number, kind: LedgerEntry['kind'] = 'claude', units = 1) => ({
  id: `entry-${(entries += 1)}`,
  at,
  runId: 'run-1',
  kind,
  usd,
  units,
  held: false,
});

const source = (url: string) => ({
  url,
  site: 'vnexpress.net',
  title: 'A page',
  pageAge: null,
  suggestedDate: null,
  dateBasis: null,
});

const found = (overrides: Partial<FoundCandidate> = {}): FoundCandidate => ({
  city: 'vietnam_hanoi',
  name: 'Quán A',
  address: '1 Hàng Bạc',
  area: '',
  dishes: '',
  nameKey: 'quan a',
  addressKey: '1 hang bac',
  quote: 'Quán A',
  why: 'new',
  sources: [source('https://vnexpress.net/a')],
  catalogPlaceId: null,
  ...overrides,
});

const run = (overrides: Partial<RunRecord> = {}): RunRecord => ({
  id: 'run-1',
  city: 'vietnam_hanoi',
  mode: 'city',
  startedAt: NOW.toISOString(),
  finishedAt: null,
  state: 'running',
  reason: null,
  plan: [{ key: 'new', queries: ['q'], maxUses: 1, place: null }],
  requests: [],
  candidates: [],
  summary: null,
  ...overrides,
});

const prompt = (input: number, cacheRead: number) => ({
  input_tokens: input,
  output_tokens: 1_000_000,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: cacheRead,
  server_tool_use: { web_search_requests: 3 },
});

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

await test('a prompt over 100,000 tokens is priced higher, cache tokens included', () => {
  near(claudeCostUsd(prompt(60_000, 40_000)), 0.01 + 0.5 + 0.03);
  near(claudeCostUsd(prompt(60_000, 40_001)), 0.0500005 + 2.5 + 0.03);
  near(claudeCostUsd({ input_tokens: 0, output_tokens: 0 }), 0);
});

await test('the month of the spending limit is the UTC month', () => {
  const ledger = [
    entry('2026-11-30T23:59:59Z', 5),
    entry('2026-12-01T00:00:00Z', 1),
    // Already January in Vietnam, still December in UTC
    entry('2026-12-31T23:00:00Z', 2),
  ];
  assert.equal(monthSpendUsd(ledger, NOW), 3);
  assert.equal(monthSpendUsd(ledger, new Date('2027-01-01T00:00:00Z')), 0);
});

await test('a request that could pass the monthly limit may not be sent', () => {
  const ledger = [entry('2026-12-01T00:00:00Z', 7.9)];
  assert.equal(canSpend(ledger, NOW, 0.1, DEFAULT_SETTINGS), true);
  assert.equal(canSpend(ledger, NOW, 0.11, DEFAULT_SETTINGS), false);
  assert.equal(canSpend(ledger, NOW, 0.11, { ...DEFAULT_SETTINGS, monthlyLimitUsd: 9 }), true);
});

const calls = (at: string, count: number) =>
  Array.from({ length: count }, () => entry(at, 0, 'places'));

await test('the 31st Places call of a Pacific day is not allowed', () => {
  const ledger = calls('2026-12-27T09:00:00Z', 29);
  assert.equal(unitsLeftToday(ledger, 'places', NOW, DEFAULT_SETTINGS), 1);
  const full = [...ledger, ...calls('2026-12-27T09:30:00Z', 1)];
  assert.equal(unitsLeftToday(full, 'places', NOW, DEFAULT_SETTINGS), 0);
  const more = { ...DEFAULT_SETTINGS, dailyPlacesCalls: 40 };
  assert.equal(unitsLeftToday(full, 'places', NOW, more), 10);
});

await test('the daily count resets at midnight Pacific, not in Vietnam', () => {
  const ledger = [entry('2026-12-27T09:00:00Z', 0, 'video', 400)];
  // 17:00 UTC is midnight in Vietnam; 08:00 UTC is midnight Pacific in winter
  const afterVietnam = new Date('2026-12-27T18:00:00Z');
  const beforePacific = new Date('2026-12-28T07:59:00Z');
  const afterPacific = new Date('2026-12-28T08:00:00Z');
  assert.equal(pacificDate(beforePacific), '2026-12-27');
  assert.equal(unitsLeftToday(ledger, 'video', afterVietnam, DEFAULT_SETTINGS), 0);
  assert.equal(unitsLeftToday(ledger, 'video', beforePacific, DEFAULT_SETTINGS), 0);
  assert.equal(unitsLeftToday(ledger, 'video', afterPacific, DEFAULT_SETTINGS), 400);
});

await test('settings come from the environment and must be positive numbers', () => {
  assert.deepEqual(readSettings({}), DEFAULT_SETTINGS);
  assert.deepEqual(
    readSettings({
      RESTAURANT_MONTHLY_LIMIT_USD: '2.5',
      RESTAURANT_DAILY_PLACES_CALLS: '10',
      RESTAURANT_DAILY_VIDEO_MINUTES: '60',
    }),
    { monthlyLimitUsd: 2.5, dailyPlacesCalls: 10, dailyVideoMinutes: 60 },
  );
  for (const value of ['0', '-1', 'eight', '']) {
    assert.throws(
      () => readSettings({ RESTAURANT_MONTHLY_LIMIT_USD: value }),
      /RESTAURANT_MONTHLY_LIMIT_USD/,
    );
  }
});

await test('a place found again gains the new links and keeps its first name', () => {
  const first = mergeWaiting([], [found()], 'run-1', new Date('2026-12-01T00:00:00Z'));
  const other = found({ name: 'Quán B', nameKey: 'quan b' });
  const again = found({
    name: 'QUAN A',
    sources: [source('https://vnexpress.net/a'), source('https://dantri.com.vn/b')],
    catalogPlaceId: 'p1',
  });
  const merged = mergeWaiting(first, [again, other], 'run-2', NOW);
  assert.equal(merged.length, 2);
  const [a] = merged;
  assert.equal(a?.name, 'Quán A');
  assert.equal(a?.firstFoundAt, '2026-12-01T00:00:00.000Z');
  assert.equal(a?.lastFoundAt, NOW.toISOString());
  assert.deepEqual(a?.runIds, ['run-1', 'run-2']);
  assert.equal(a?.catalogPlaceId, 'p1');
  assert.deepEqual(
    a?.sources.map((s) => [s.url, s.foundAt]),
    [
      ['https://vnexpress.net/a', '2026-12-01T00:00:00.000Z'],
      ['https://dantri.com.vn/b', NOW.toISOString()],
    ],
  );
  // The input is not changed
  assert.equal(first[0]?.sources.length, 1);
});

await test('a missing file is empty, and what was written is read back', async () => {
  const inbox = openInbox(path.join(await freshFolder(), 'not-there'));
  assert.deepEqual(await inbox.readLedger(), []);
  assert.deepEqual(await inbox.readRuns(), []);
  assert.deepEqual(await inbox.readWaiting('vietnam_hanoi'), []);
  assert.deepEqual(await inbox.readDismissed(), []);
  assert.equal(await inbox.readSnapshot(), null);

  await inbox.appendLedger(entry('2026-12-01T00:00:00Z', 1));
  await inbox.appendLedger(entry('2026-12-02T00:00:00Z', 2));
  assert.equal((await inbox.readLedger()).length, 2);
  await inbox.writeRun(run());
  await inbox.writeRun(run({ state: 'done' }));
  assert.deepEqual(await inbox.readRuns(), [run({ state: 'done' })]);
  const waiting = mergeWaiting([], [found()], 'run-1', NOW);
  await inbox.writeWaiting('vietnam_hanoi', waiting);
  assert.deepEqual(await inbox.readWaiting('vietnam_hanoi'), waiting);
});

await test('a write that fails midway leaves the old file and no partial one', async () => {
  const dir = await freshFolder();
  await openInbox(dir).appendLedger(entry('2026-12-01T00:00:00Z', 1));
  const before = await readFile(path.join(dir, 'ledger.jsonl'), 'utf8');
  const failing = openInbox(dir, async (file, text) => {
    await writeFile(file, text.slice(0, 10));
    throw new Error('disk full');
  });
  await assert.rejects(failing.appendLedger(entry('2026-12-02T00:00:00Z', 2)), /disk full/);
  await assert.rejects(failing.writeWaiting('vietnam_hanoi', []), /disk full/);
  assert.equal(await readFile(path.join(dir, 'ledger.jsonl'), 'utf8'), before);
  assert.deepEqual(await readdir(dir, { recursive: true }), ['candidates', 'ledger.jsonl']);
});

await test('a file that does not parse is an error naming it', async () => {
  const dir = await freshFolder();
  await mkdir(path.join(dir, 'runs'));
  await mkdir(path.join(dir, 'candidates'));
  await writeFile(path.join(dir, 'ledger.jsonl'), '{"at": "yesterday"}\n');
  await writeFile(path.join(dir, 'runs', 'x.json'), '{');
  await writeFile(path.join(dir, 'candidates', 'vietnam_hanoi.json'), '{}');
  await writeFile(path.join(dir, 'dismissed.json'), '[1]');
  await writeFile(path.join(dir, 'snapshot.json'), '[]');
  const inbox = openInbox(dir);
  await assert.rejects(inbox.readLedger(), /ledger\.jsonl/);
  await assert.rejects(inbox.readRuns(), /x\.json/);
  await assert.rejects(inbox.readWaiting('vietnam_hanoi'), /vietnam_hanoi\.json/);
  await assert.rejects(inbox.readDismissed(), /dismissed\.json/);
  await assert.rejects(inbox.readSnapshot(), /snapshot\.json/);
  // A city key is part of a file name
  await assert.rejects(inbox.readWaiting('../x'), /city/);
});

await test('an amount set aside is counted until the real cost replaces it', async () => {
  const inbox = openInbox(await freshFolder());
  const hold = { ...entry('2026-12-27T09:00:00Z', 0.58, 'claude', 8), held: true };
  const other = { ...entry('2026-12-27T09:00:00Z', 0.5), held: true };
  await inbox.appendLedger(hold);
  await inbox.appendLedger(other);
  assert.equal(Math.round(monthSpendUsd(await inbox.readLedger(), NOW) * 100), 108);

  await inbox.settleLedger(hold.id, 0.07, 6);
  const [settled] = await inbox.readLedger();
  assert.deepEqual(settled, { ...hold, usd: 0.07, units: 6, held: false });

  await inbox.releaseLedger(other.id);
  assert.deepEqual(await inbox.readLedger(), [settled]);
  await assert.rejects(inbox.settleLedger('unknown', 1, 1), /unknown/);
});

await test('a turn is continued only while it stays inside what was set aside', () => {
  const reserve = searchReserveUsd(8);
  assert.equal(Math.round(reserve * 100), 58);
  // 100,000 prompt tokens and 1,000 output tokens: about 1 cent a request
  const small = { input_tokens: 100_000, output_tokens: 1000 };
  assert.equal(mayContinueTurn([small], reserve), true);
  // A long prompt: about 25 cents a request, so a second like it and one more would not fit
  const long = { input_tokens: 500_000, output_tokens: 1000 };
  assert.equal(mayContinueTurn([long], reserve), false);
  assert.equal(mayContinueTurn([small, small, long], reserve), false);
});
