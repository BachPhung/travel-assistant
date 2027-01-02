import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  describeEvidence,
  evidenceKey,
  linesOf,
  sameGooglePlaces,
  scoreInputOf,
} from '../restaurants/evidence-report.ts';
import { gatherEvidence, type Sources } from '../restaurants/evidence-run.ts';
import {
  isRead,
  openEvidenceStore,
  withoutOldTexts,
  type EvidenceRecord,
} from '../restaurants/evidence-store.ts';
import { openInbox, type FoundSource } from '../restaurants/inbox.ts';
import { DEFAULT_SETTINGS } from '../restaurants/spending.ts';
import {
  candidateOf,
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

const NOW = new Date('2027-01-02T10:00:00Z');
const DAY = 86_400_000;
const RUN = { id: '20270102100000000-aaaaaaaa', city: 'vietnam_hanoi' };
const folders: string[] = [];
after(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true, force: true }))));

async function gathered(sources: Sources, candidate = NGUYET, dir?: string) {
  const folder = dir ?? (await mkdtemp(path.join(tmpdir(), 'report-')));
  if (!dir) folders.push(folder);
  const evidence = openEvidenceStore(folder);
  const deps = {
    inbox: openInbox(folder),
    evidence,
    sources,
    now: () => NOW,
    settings: DEFAULT_SETTINGS,
  };
  await gatherEvidence(RUN, candidate, deps);
  const record = await evidence.read(candidate);
  assert.ok(record);
  return { record, evidence, folder };
}

const source = (site: string, overrides: Partial<FoundSource> = {}): FoundSource => ({
  url: `https://${site}/bai-viet`,
  site,
  title: `Bài trên ${site}`,
  pageAge: null,
  suggestedDate: null,
  dateBasis: null,
  ...overrides,
});

await test('the score reads the taken listing, the articles and the kept videos', async () => {
  const { record } = await gathered(fakeSources().sources);
  const sources = [
    source('a.vn', { suggestedDate: '2026-09-01', dateBasis: 'link' }),
    source('b.vn', { suggestedDate: '2026-12-01', dateBasis: null }),
  ];
  assert.deepEqual(scoreInputOf({ sources }, record), {
    rating: 4.4,
    ratingCount: 3971,
    closed: false,
    articles: [
      { site: 'a.vn', title: 'Bài trên a.vn', date: '2026-09-01', dateConfirmed: false },
      { site: 'b.vn', title: 'Bài trên b.vn', date: null, dateConfirmed: false },
    ],
    videos: [
      {
        publishedOn: '2026-11-02T10:00:00Z',
        verdict: 'yes',
        confirmed: false,
        strongPaymentSign: false,
      },
    ],
  });
});

await test('a listing that was not taken gives no rating, and a closed one is closed', async () => {
  const other = fakeSources({ listings: ok([listing({ name: 'Quán Khác' })]) });
  const unresolved = await gathered(other.sources);
  const input = scoreInputOf({ sources: [] }, unresolved.record);
  assert.deepEqual([input.rating, input.ratingCount, input.closed], [null, null, false]);

  const shut = fakeSources({ listings: ok([listing({ status: 'CLOSED_PERMANENTLY' })]) });
  assert.equal(scoreInputOf({ sources: [] }, (await gathered(shut.sources)).record).closed, true);
});

await test('an unconfirmed video is passed on as unconfirmed; a "no" video is not passed on', async () => {
  const { sources } = fakeSources({
    hits: ok(['v1', 'v2'].map(hit)),
    reads: (id) => (id === 'v1' ? NOT_THE_PLACE : UNCONFIRMED),
  });
  const { record } = await gathered(sources);
  assert.deepEqual(
    scoreInputOf({ sources: [] }, record).videos.map((video) => [video.verdict, video.confirmed]),
    [['unconfirmed', false]],
  );
});

await test('the lines of a finished candidate end with its score', async () => {
  const closed = warningsAnswer([{ kind: 'closed', quote: 'đã đóng cửa từ tháng 10' }]);
  const { sources } = fakeSources({ warnings: () => Promise.resolve(closed) });
  const { record } = await gathered(sources);
  const dated = source('a.vn', { suggestedDate: '2026-09-01', dateBasis: 'text' });
  assert.deepEqual(describeEvidence({ sources: [dated] }, record, null), [
    'Google: Phở Gà Nguyệt, 5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội (4.4 from 3971)',
    'video yes: https://www.youtube.com/watch?v=v1 (full_name_same_street)',
    'warnings: closed',
    'score 71 of 100',
    '  Customers 36 of 50: 4.4 from 3,971 ratings',
    '  Sources 35 of 50: 2 counted',
    "  The date of a.vn is the model's suggestion, unconfirmed",
  ]);
});

await test('the lines name every source that was unavailable, and the videos stay links', async () => {
  const { sources } = fakeSources({
    listings: failed('Google Places did not answer in time', false, 2),
    hits: ok(['v1', 'v2'].map(hit)),
    reads: () => ({ ...failed('Gemini answered 429: quota', true, 2), usage: null }),
  });
  const { record } = await gathered(sources);
  assert.deepEqual(describeEvidence({ sources: [source('a.vn')] }, record, null), [
    'Google unavailable: Google Places did not answer in time',
    'videos unavailable: Gemini answered 429: quota',
    '  video link, unjudged: https://www.youtube.com/watch?v=v1',
    '  video link, unjudged: https://www.youtube.com/watch?v=v2',
    'no texts to read for warnings',
    'score 15 of 50, partial',
    '  No Google rating: partial score, out of 50',
    '  Sources 15 of 50: 1 counted',
  ]);
});

await test('the lines tell a listing that went to the admin, a paid video and missing comments', async () => {
  const { sources } = fakeSources({
    listings: ok([
      listing({ address: '9 P. Phủ Doãn, Hoàn Kiếm' }),
      listing({ name: 'Quán Khác' }),
    ]),
    hits: ok([hit('v1')]),
    reads: () => reading({}, { statedSponsorship: true }),
    comments: () => failed('YouTube comments answered 500: oops'),
  });
  const { record } = await gathered(sources);
  assert.deepEqual(describeEvidence({ sources: [] }, record, 'Phở Gà Nguyệt Phủ Doãn'), [
    'Google: to the admin (house_number_differs: 9, the source says 5b), 2 listings suggested',
    'same Google place as Phở Gà Nguyệt Phủ Doãn',
    'video yes, strong sign of payment: https://www.youtube.com/watch?v=v1 (full_name_same_street)',
    '  comments unavailable: YouTube comments answered 500: oops',
    'no texts to read for warnings',
    'score 0 of 50, partial',
    '  No Google rating: partial score, out of 50',
    '  Sources 0 of 50: 0 counted',
    '  1 video with a strong sign of payment counts as no source',
  ]);
});

await test('a place Google reports as closed is marked', async () => {
  const shut = fakeSources({
    listings: ok([listing({ status: 'CLOSED_PERMANENTLY' })]),
    hits: ok([]),
  });
  const lines = describeEvidence({ sources: [] }, (await gathered(shut.sources)).record, null);
  assert.equal(
    lines[0],
    'Google: Phở Gà Nguyệt, 5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội (4.4 from 3971), closed according to Google',
  );
  assert.ok(lines.includes('  Google reports this place as closed'));
});

await test('videos that were kept are shown beside the reason why reading ended', async () => {
  const unreadable = { ...failed('Gemini did not answer in time', false, 2), usage: null };
  const { sources } = fakeSources({
    hits: ok(['v1', 'v2', 'v3', 'v4', 'v5'].map(hit)),
    reads: (id) => (id === 'v1' ? NOT_THE_PLACE : id === 'v2' ? UNCONFIRMED : unreadable),
  });
  const { record } = await gathered(sources);
  const lines = describeEvidence({ sources: [] }, record, null);
  assert.deepEqual(lines.slice(1, 6), [
    'video unconfirmed: https://www.youtube.com/watch?v=v2 (full_name_nothing)',
    'videos unavailable: Gemini did not answer in time',
    '  video link, unjudged: https://www.youtube.com/watch?v=v3',
    '  video link, unjudged: https://www.youtube.com/watch?v=v4',
    '  video link, unjudged: https://www.youtube.com/watch?v=v5',
  ]);
});

await test('what comes from outside is printed on one line, without control characters', async () => {
  const odd = listing({ name: 'Phở Gà Nguyệt - \u001b[31mNGON\n' });
  const { sources } = fakeSources({
    listings: ok([odd]),
    hits: failed('YouTube search answered 500: line one\nline two'),
  });
  const lines = describeEvidence({ sources: [] }, (await gathered(sources)).record, null);
  assert.equal(
    lines[0],
    'Google: Phở Gà Nguyệt - 31mNGON, 5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội (4.4 from 3971)',
  );
  assert.equal(
    lines[1],
    'video search unavailable: YouTube search answered 500: line one line two',
  );
  assert.ok(lines.every((line) => !line.includes('\n') && !line.includes('\u001b')));
});

await test('reviews of a listing that was not taken were never texts to read', async () => {
  const other = fakeSources({ listings: ok([listing({ name: 'Quán Khác' })]), hits: ok([]) });
  const { record } = await gathered(other.sources);
  const swept = withoutOldTexts(record, new Date(NOW.getTime() + 40 * DAY));
  assert.equal(swept.google?.state === 'found' && swept.google.textsDeleted, true);
  assert.ok(
    describeEvidence({ sources: [] }, swept, null).includes('no texts to read for warnings'),
  );
});

await test('no score is shown while the evidence is not finished', async () => {
  assert.deepEqual(describeEvidence({ sources: [] }, null, null), [
    'evidence not finished: no score',
  ]);
  const { record } = await gathered(fakeSources().sources);
  const unfinished = { ...record, finishedAt: null, warnings: null };
  assert.equal(
    describeEvidence({ sources: [] }, unfinished, null).at(-1),
    'evidence not finished: no score',
  );
  const none = fakeSources({ hits: ok([]), listings: ok([]) });
  const lines = describeEvidence({ sources: [] }, (await gathered(none.sources)).record, null);
  assert.deepEqual(lines.slice(0, 2), [
    'Google: to the admin (no_match), 0 listings suggested',
    'no video kept, of 0 handled',
  ]);
});

await test('two candidates that took one Google listing are told of each other', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'report-'));
  folders.push(folder);
  const twin = candidateOf('Phở Gà Nguyệt', '5B Phủ Doãn');
  const alone = candidateOf('Phở Gà Nguyệt', '5B Phủ Doãn, Hà Nội');
  const otherPlace = fakeSources({ listings: ok([listing({ placeId: 'ChIJ-other' })]) });
  await gathered(fakeSources().sources, NGUYET, folder);
  await gathered(fakeSources().sources, twin, folder);
  const { evidence } = await gathered(otherPlace.sources, alone, folder);
  const records = await evidence.readCity('vietnam_hanoi');
  assert.equal(records.length, 3);
  const same = sameGooglePlaces(records);
  assert.equal(same.get(evidenceKey(NGUYET)), 'Phở Gà Nguyệt');
  assert.equal(same.get(evidenceKey(twin)), 'Phở Gà Nguyệt');
  assert.equal(same.has(evidenceKey(alone)), false);
  assert.equal(sameGooglePlaces([]).size, 0);
});

const aged = (record: EvidenceRecord, days: number) =>
  withoutOldTexts(record, new Date(NOW.getTime() + days * DAY));

await test('texts are deleted 30 days after they were fetched, and what was decided stays', async () => {
  const closed = warningsAnswer([{ kind: 'closed', quote: 'đã đóng cửa từ tháng 10' }]);
  const { record } = await gathered(
    fakeSources({ warnings: () => Promise.resolve(closed) }).sources,
  );
  assert.equal(aged(record, 29), record, 'nothing is 30 days old: the same record');

  const swept = aged(record, 30);
  const [video] = swept.videos.filter(isRead);
  assert.deepEqual(swept.google?.state === 'found' && swept.google.listings.map((l) => l.reviews), [
    [],
  ]);
  assert.equal(swept.google?.state === 'found' && swept.google.textsDeleted, true);
  assert.deepEqual([video?.description, video?.textsDeleted], ['', true]);
  assert.deepEqual(
    video?.comments?.state === 'found' && [video.comments.texts, video.comments.textsDeleted],
    [[], true],
  );
  assert.deepEqual(swept.warnings?.state === 'read' && swept.warnings.warnings, [
    { kind: 'closed', quote: '' },
  ]);
  assert.equal(swept.google?.state === 'found' && swept.google.resolution.outcome, 'taken');
  assert.equal(video?.verdict, 'yes');
  assert.equal(video?.shown.summary, 'Tóm tắt.');
  assert.deepEqual(scoreInputOf({ sources: [] }, swept), scoreInputOf({ sources: [] }, record));
  assert.equal(aged(swept, 60), swept, 'deleting again changes nothing');
});

await test('each part goes by its own age', async () => {
  const { record } = await gathered(fakeSources().sources);
  const later = new Date(NOW.getTime() + 10 * DAY).toISOString();
  const [video] = record.videos.filter(isRead);
  assert.ok(video?.comments?.state === 'found' && record.warnings?.state === 'read');
  const mixed: EvidenceRecord = {
    ...record,
    videos: [{ ...video, at: later, comments: { ...video.comments, at: later } }],
    warnings: { ...record.warnings, at: later },
  };
  const swept = aged(mixed, 30);
  const [kept] = swept.videos.filter(isRead);
  assert.equal(swept.google?.state === 'found' && swept.google.textsDeleted, true);
  assert.equal(kept?.description, 'Mô tả');
  assert.deepEqual(kept?.comments?.state === 'found' && kept.comments.texts, ['Bình luận dưới v1']);
  assert.equal(swept.warnings?.state === 'read' && swept.warnings.textsDeleted, false);
});

await test('a record without any text is left as it is', async () => {
  const { sources } = fakeSources({ listings: null, hits: null, reads: null });
  const { record } = await gathered(sources);
  assert.equal(aged(record, 400), record);
});

await test('the store deletes old texts in every city, once', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'report-'));
  folders.push(folder);
  const saigon = candidateOf('Phở Hòa', '260C Pasteur, Quận 3', 'vietnam_ho-chi-minh-city');
  const { evidence } = await gathered(fakeSources().sources, NGUYET, folder);
  await gathered(fakeSources({ hits: ok([]) }).sources, saigon, folder);
  const late = new Date(NOW.getTime() + 45 * DAY);
  assert.equal(await evidence.deleteOldTexts(new Date(NOW.getTime() + 29 * DAY)), 0);
  assert.equal(await evidence.deleteOldTexts(late), 2);
  assert.equal(await evidence.deleteOldTexts(late), 0);
  const [record] = await evidence.readCity('vietnam_ho-chi-minh-city');
  assert.equal(record?.google?.state === 'found' && record.google.textsDeleted, true);
  assert.equal(await openEvidenceStore(path.join(folder, 'empty')).deleteOldTexts(late), 0);
});

await test('a record is one file per candidate, replaced whole, and can be removed', async () => {
  const { evidence, folder } = await gathered(fakeSources().sources);
  const files = await readdir(path.join(folder, 'evidence', 'vietnam_hanoi'));
  assert.equal(files.length, 1);
  assert.match(files[0] ?? '', /^[0-9a-f]{16}\.json$/);
  assert.equal(await evidence.read(candidateOf('Quán Khác', '1 Hàng Bạc')), null);
  await evidence.remove(NGUYET);
  assert.equal(await evidence.read(NGUYET), null);
  assert.deepEqual(await evidence.readCity('vietnam_da-nang'), []);
});

await test('a record that cannot be read stops the run before anything is sent', async () => {
  const { evidence, folder } = await gathered(fakeSources().sources);
  const [file = ''] = await readdir(path.join(folder, 'evidence', 'vietnam_hanoi'));
  await writeFile(path.join(folder, 'evidence', 'vietnam_hanoi', file), '{"city": 1}');
  await assert.rejects(evidence.read(NGUYET), /cannot be read/);
  await assert.rejects(evidence.deleteOldTexts(NOW), /cannot be read/);
});

await test('the lines of a run: one entry per candidate, none gathered for a catalog place', async () => {
  const { record } = await gathered(fakeSources().sources);
  const inCatalog = { ...candidateOf('Quán Cũ', '2 Hàng Gai'), inCatalog: true };
  const missing = { ...candidateOf('Quán Mới', '3 Hàng Đào'), inCatalog: false };
  const lines = linesOf([{ ...NGUYET, inCatalog: false }, inCatalog, missing], [], [record]);
  assert.deepEqual(
    lines.map(({ name, lines: own }) => [name, own[0]]),
    [
      ['Phở Gà Nguyệt', 'Google: Phở Gà Nguyệt, 5b P. Phủ Doãn, Hoàn Kiếm, Hà Nội (4.4 from 3971)'],
      ['Quán Cũ', 'already in the catalog: no evidence gathered'],
      ['Quán Mới', 'evidence not finished: no score'],
    ],
  );
});
