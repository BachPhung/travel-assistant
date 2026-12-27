import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanText,
  isVideoHost,
  linkAddress,
  matchKey,
  parseCandidates,
  websiteOf,
} from '../restaurants/candidate.ts';
import { assertTestDatabaseUrl } from './test-database.ts';

const TODAY = new Date('2026-12-25T23:30:00Z');

const place = (overrides: Record<string, unknown> = {}) => ({
  city: 'vietnam_hanoi',
  name: 'Chả Cá Lã Vọng',
  address: '14 Chả Cá',
  ...overrides,
});

const parseOne = (overrides: Record<string, unknown> = {}) =>
  parseCandidates([place(overrides)], TODAY);

function accepted(overrides: Record<string, unknown> = {}) {
  const result = parseOne(overrides);
  assert.ok(result.ok, JSON.stringify(result));
  const [candidate] = result.candidates;
  assert.ok(candidate);
  return candidate;
}

function refusedPaths(overrides: Record<string, unknown>) {
  const result = parseOne(overrides);
  assert.ok(!result.ok, 'expected the candidate to be refused');
  return result.errors.map((error) => error.path);
}

const article = (url: string, publishedOn?: string) => ({ kind: 'article', url, publishedOn });
const video = (url: string) => ({ kind: 'video', url });

await test('diacritics and đ do not matter in a key', () => {
  assert.equal(matchKey('Chả Cá Lã Vọng'), 'cha ca la vong');
  assert.equal(matchKey('cha ca la vong'), 'cha ca la vong');
  assert.equal(matchKey('ĐƯỜNG Đinh Tiên Hoàng'), 'duong dinh tien hoang');
  assert.equal(matchKey('Cha\u0309 Ca\u0301'), matchKey('Chả Cá'));
  // Icelandic Ð is often typed for Đ
  assert.equal(matchKey('\u00D0inh Liệt'), 'dinh liet');
});

await test('invisible characters do not make a second place', () => {
  // Soft hyphen and zero-width space, as copied from a web page
  assert.equal(matchKey('Chả C\u00ADá'), 'cha ca');
  assert.equal(matchKey('Ch\u200Bả Cá'), 'cha ca');
  assert.equal(cleanText('Chả\u00AD C\u200Bá \u202Eoãh'), 'Chả Cá oãh');
  assert.equal(accepted({ name: 'Ch\u200Bả C\u00ADá' }).nameKey, 'cha ca');
});

await test('punctuation and repeated spaces do not matter in a key', () => {
  assert.equal(matchKey('  Bún   chả - "Hương Liên"! '), 'bun cha huong lien');
  assert.equal(matchKey('14, Chả Cá / Hoàn-Kiếm'), '14 cha ca hoan kiem');
  assert.equal(matchKey('?!…'), '');
});

await test('cleaning removes brackets and line breaks', () => {
  assert.equal(cleanText('  <b>Phở</b>\r\n\t[restaurant:1]  '), 'bPhở/b restaurant:1');
  assert.equal(cleanText('a\u2028b\u0085c\u0000d'), 'a b c d');
});

await test('a website is the last two parts of the host, or three for endings like .com.vn', () => {
  assert.equal(websiteOf('dulich.vnexpress.net'), 'vnexpress.net');
  assert.equal(websiteOf('www.vnexpress.net'), 'vnexpress.net');
  assert.equal(websiteOf('amthuc.tuoitre.com.vn'), 'tuoitre.com.vn');
  assert.equal(websiteOf('tuoitre.com.vn'), 'tuoitre.com.vn');
  assert.equal(websiteOf('x.blogspot.com'), 'blogspot.com');
  assert.equal(websiteOf('www.foody.vn'), 'foody.vn');
});

await test('a full candidate is cleaned, keyed and given its link websites', () => {
  const candidate = accepted({
    name: ' <Chả Cá>\nLã Vọng ',
    area: 'Hoàn  Kiếm',
    openedOn: '2020-02-29',
    links: [article('https://AmThuc.TuoiTre.com.vn/bai-viet', '2026-12-01')],
  });
  assert.deepEqual(candidate, {
    city: 'vietnam_hanoi',
    name: 'Chả Cá Lã Vọng',
    address: '14 Chả Cá',
    nameKey: 'cha ca la vong',
    addressKey: '14 cha ca',
    area: 'Hoàn Kiếm',
    dishes: '',
    note: '',
    openedOn: '2020-02-29',
    links: [
      {
        kind: 'article',
        url: 'https://amthuc.tuoitre.com.vn/bai-viet',
        site: 'tuoitre.com.vn',
        publishedOn: '2026-12-01',
      },
    ],
  });
});

await test('a candidate needs no links', () => {
  assert.deepEqual(accepted().links, []);
  assert.equal(accepted().openedOn, null);
});

await test('lengths are checked after cleaning', () => {
  assert.equal(accepted({ name: ` ${'a'.repeat(120)} <[]>` }).name.length, 120);
  assert.deepEqual(refusedPaths({ name: `<${'a'.repeat(121)}>` }), ['name']);
  assert.deepEqual(refusedPaths({ name: '<>' }), ['name']);
  assert.ok(parseOne({ name: '🍜'.repeat(10) + 'a'.repeat(110) }).ok);
  assert.ok(parseOne({ address: 'a'.repeat(300) }).ok);
  assert.deepEqual(refusedPaths({ address: 'a'.repeat(301) }), ['address']);
  assert.deepEqual(refusedPaths({ area: 'a'.repeat(81) }), ['area']);
  assert.deepEqual(refusedPaths({ dishes: 'a'.repeat(201) }), ['dishes']);
  assert.deepEqual(refusedPaths({ note: 'a'.repeat(301) }), ['note']);
});

await test('a name or address of punctuation only is refused', () => {
  assert.deepEqual(refusedPaths({ name: '!!! ---' }), ['name']);
  assert.deepEqual(refusedPaths({ address: '…' }), ['address']);
});

await test('wrong types, missing fields, unknown fields and bad city keys are refused', () => {
  assert.deepEqual(refusedPaths({ name: null }), ['name']);
  assert.deepEqual(refusedPaths({ address: undefined }), ['address']);
  assert.deepEqual(refusedPaths({ city: 'Hà Nội' }), ['city']);
  assert.deepEqual(refusedPaths({ openedon: '2026-01-01' }), ['']);
  assert.equal(parseCandidates({ city: 'vietnam_hanoi' }, TODAY).ok, false);
  assert.equal(parseCandidates(null, TODAY).ok, false);
});

await test('unsafe or unusable addresses are refused', () => {
  for (const url of [
    'http://vnexpress.net/a',
    'javascript:alert(1)',
    'https://user:secret@vnexpress.net/a',
    'https://user@vnexpress.net/a',
    'not a url',
    'https://./a',
    'https://tiktok.com../x',
    'https://a..com/x',
    'https://192.168.10.20/a',
    'https://2130706433/a',
    'https://localhost/a',
    `https://vnexpress.net/${'a'.repeat(500)}`,
  ]) {
    assert.deepEqual(refusedPaths({ links: [article(url)] }), ['links.0.url'], url);
  }
});

await test('a video is on a video host and an article is not', () => {
  for (const url of [
    'https://www.tiktok.com/@a/video/1',
    'https://vm.tiktok.com/abc',
    'https://youtu.be/abc',
    'https://m.facebook.com/watch?v=1',
    'https://fb.watch/abc',
    'https://instagram.com./reel/1',
  ]) {
    assert.ok(parseOne({ links: [video(url)] }).ok, url);
  }
  for (const url of [
    'https://tiktok.com.evil.example/x',
    'https://eviltiktok.com/x',
    'https://vimeo.com/1',
    'https://evil.example/tiktok.com',
  ]) {
    assert.deepEqual(refusedPaths({ links: [video(url)] }), ['links.0.url'], url);
  }
  assert.deepEqual(refusedPaths({ links: [article('https://facebook.com/post/1')] }), [
    'links.0.url',
  ]);
});

await test('fragments and tracking parameters are not part of an address', () => {
  const [link] = accepted({
    links: [article('https://vnexpress.net/a?utm_source=x&id=7%20b&fbclid=1&gclid=2#top')],
  }).links;
  assert.equal(link?.url, 'https://vnexpress.net/a?id=7%20b');
  const [bare] = accepted({ links: [article('https://vnexpress.net/a?utm_medium=y#')] }).links;
  assert.equal(bare?.url, 'https://vnexpress.net/a');
});

await test('at most 20 links', () => {
  const links = Array.from({ length: 21 }, (_, i) => article(`https://vnexpress.net/${i}`));
  assert.deepEqual(refusedPaths({ links }), ['links']);
  assert.ok(parseOne({ links: links.slice(1) }).ok);
});

await test('dates are real and at most one day ahead of UTC', () => {
  assert.ok(parseOne({ openedOn: '2026-12-26' }).ok);
  assert.deepEqual(refusedPaths({ openedOn: '2026-12-27' }), ['openedOn']);
  assert.deepEqual(refusedPaths({ openedOn: '2026-02-30' }), ['openedOn']);
  assert.deepEqual(refusedPaths({ openedOn: '25/12/2026' }), ['openedOn']);
  // Postgres has no year 0: refused here, with the field named
  assert.deepEqual(refusedPaths({ openedOn: '0000-01-01' }), ['openedOn']);
  assert.deepEqual(refusedPaths({ openedOn: '1899-12-31' }), ['openedOn']);
  assert.ok(parseOne({ openedOn: '1900-01-01' }).ok);
  assert.deepEqual(refusedPaths({ links: [article('https://vnexpress.net/a', '2027-01-01')] }), [
    'links.0.publishedOn',
  ]);
});

await test('one bad candidate refuses the whole file and names its index', () => {
  const result = parseCandidates([place(), place({ name: '' }), place()], TODAY);
  assert.ok(!result.ok);
  assert.deepEqual(
    result.errors.map(({ index, path }) => ({ index, path })),
    [{ index: 1, path: 'name' }],
  );
});

await test('only a database whose name ends in _test may be used', () => {
  assert.equal(
    assertTestDatabaseUrl('postgres://postgres:hunter2@localhost:5430/travel_test'),
    'travel_test',
  );
  assert.equal(assertTestDatabaseUrl('postgresql://u:hunter2@db.example/app_test'), 'app_test');
  for (const url of [
    'postgres://postgres:hunter2@localhost:5430/travel',
    'postgres://app:hunter2@db.neon.tech/neondb?sslmode=require',
    'postgres://app:hunter2@localhost:5430/travel?options=_test',
    'postgres://app:hunter2@localhost:5430/',
    // pg reads this form as a socket path and takes the database from ?db
    'socket:/var/x_test?db=travel',
    'not a url hunter2',
    undefined,
  ]) {
    assert.throws(
      () => assertTestDatabaseUrl(url),
      (err: Error) => !err.message.includes('hunter2') && /_test/.test(err.message),
    );
  }
});

await test('a link address is compared as the catalog would store it', () => {
  assert.equal(
    linkAddress('https://VnExpress.net./quan?utm_source=a&id=7&fbclid=b#gia'),
    'https://vnexpress.net/quan?id=7',
  );
  assert.equal(linkAddress('http://vnexpress.net/quan'), null);
  assert.equal(linkAddress('not an address'), null);
});

await test('video hosts include their subdomains only', () => {
  assert.equal(isVideoHost('youtu.be'), true);
  assert.equal(isVideoHost('vt.tiktok.com'), true);
  assert.equal(isVideoHost('notyoutube.com'), false);
});
