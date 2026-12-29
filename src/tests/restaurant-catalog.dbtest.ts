import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCandidates } from '../restaurants/candidate.ts';
import type { Candidate } from '../restaurants/candidate.ts';
import { prepareTestDatabase, resetCatalog } from './test-database.ts';

// The guard has to run before anything that reads DATABASE_URL is loaded
await prepareTestDatabase();
const { pool } = await import('../db.ts');
const { importCandidates, listRestaurants } = await import('../restaurants/catalog.ts');

const TODAY = new Date('2026-12-25T00:00:00Z');
const ADMIN = 'cli:tester';
const URL_A = 'https://vnexpress.net/cha-ca';
const URL_B = 'https://tuoitre.com.vn/cha-ca';

beforeEach(resetCatalog);

function candidates(...entries: Record<string, unknown>[]): readonly Candidate[] {
  const input = entries.map((entry) => ({
    city: 'vietnam_hanoi',
    name: 'Chả Cá Lã Vọng',
    address: '14 Chả Cá',
    ...entry,
  }));
  const result = parseCandidates(input, TODAY);
  assert.ok(result.ok, JSON.stringify(result));
  return result.candidates;
}

const article = (url: string, publishedOn?: string) => ({ kind: 'article', url, publishedOn });

async function imported(...entries: Record<string, unknown>[]) {
  const result = await importCandidates(candidates(...entries), ADMIN);
  assert.ok(result.ok);
  return result.imported;
}

async function rowCounts() {
  const { rows } = await pool.query<{ places: number; links: number; decisions: number }>(
    `SELECT (SELECT count(*)::int FROM restaurants) AS places,
            (SELECT count(*)::int FROM restaurant_links) AS links,
            (SELECT count(*)::int FROM moderation_decisions) AS decisions`,
  );
  return rows[0];
}

const markListed = (id: number) =>
  pool.query(`UPDATE restaurants SET status = 'listed', checked_at = now() WHERE id = $1`, [id]);

async function publishedOn(url: string) {
  const [restaurant] = await listRestaurants({});
  return restaurant?.links.find((link) => link.url === url)?.publishedOn;
}

await test('the five cities are seeded and switched off', async () => {
  const { rows } = await pool.query<{ city: string; enabled: boolean }>(
    'SELECT city, enabled FROM restaurant_cities ORDER BY city',
  );
  assert.deepEqual(
    rows.map((row) => row.city),
    [
      'vietnam_da-nang',
      'vietnam_ha-giang',
      'vietnam_hanoi',
      'vietnam_ho-chi-minh-city',
      'vietnam_long-xuyen',
    ],
  );
  assert.ok(rows.every((row) => !row.enabled));
});

await test('a new place enters as pending with its proposer and links', async () => {
  const [entry] = await imported({
    openedOn: '2026-10-01',
    links: [article(URL_A, '2026-12-01')],
  });
  assert.deepEqual(entry, { id: 1, name: 'Chả Cá Lã Vọng', created: true, linksAdded: 1 });

  const [restaurant] = await listRestaurants({});
  assert.ok(restaurant);
  const { proposedAt, links, ...details } = restaurant;
  assert.deepEqual(details, {
    id: 1,
    city: 'vietnam_hanoi',
    name: 'Chả Cá Lã Vọng',
    address: '14 Chả Cá',
    area: '',
    dishes: '',
    note: '',
    openedOn: '2026-10-01',
    status: 'pending',
    statusReason: null,
    proposedBy: ADMIN,
    checkedAt: null,
    keptAt: null,
  });
  assert.equal(new Date(proposedAt).toISOString(), proposedAt);
  assert.equal(links.length, 1);
  assert.equal(links[0]?.publishedOn, '2026-12-01');
  assert.equal(links[0]?.site, 'vnexpress.net');
  assert.equal(links[0]?.addedBy, ADMIN);
});

await test('importing the same file twice adds nothing', async () => {
  const file = [{ links: [article(URL_A)] }, { name: 'Bún Chả', links: [article(URL_B)] }];
  await imported(...file);
  const before = await rowCounts();
  const second = await imported(...file);
  assert.deepEqual(
    second.map(({ created, linksAdded }) => ({ created, linksAdded })),
    [
      { created: false, linksAdded: 0 },
      { created: false, linksAdded: 0 },
    ],
  );
  assert.deepEqual(await rowCounts(), before);
});

await test('two spellings merge into one place that keeps the first details', async () => {
  const result = await imported(
    { area: 'Hoàn Kiếm', links: [article(URL_A)] },
    { name: 'cha ca la vong!', address: '14, Cha Ca', area: 'Ba Đình', links: [article(URL_B)] },
  );
  assert.deepEqual(result, [
    { id: 1, name: 'Chả Cá Lã Vọng', created: true, linksAdded: 1 },
    { id: 1, name: 'Chả Cá Lã Vọng', created: false, linksAdded: 1 },
  ]);
  const places = await listRestaurants({});
  assert.equal(places.length, 1);
  assert.equal(places[0]?.area, 'Hoàn Kiếm');
  assert.equal(places[0]?.address, '14 Chả Cá');
  assert.deepEqual(
    places[0]?.links.map((link) => link.url),
    [URL_A, URL_B],
  );
});

await test('a link repeated inside one entry counts once', async () => {
  const [entry] = await imported({ links: [article(URL_A), article(`${URL_A}#again`)] });
  assert.equal(entry?.linksAdded, 1);
});

await test('a re-dated article keeps its first date', async () => {
  await imported({ links: [article(URL_A, '2026-10-01')] });
  await imported({ links: [article(URL_A, '2026-12-01')] });
  assert.equal(await publishedOn(URL_A), '2026-10-01');
});

await test('an earlier date replaces a later one, and a missing date gets filled', async () => {
  await imported({ links: [article(URL_A, '2026-12-01'), article(URL_B)] });
  await imported({ links: [article(URL_A, '2026-10-01'), article(URL_B, '2026-11-05')] });
  assert.equal(await publishedOn(URL_A), '2026-10-01');
  assert.equal(await publishedOn(URL_B), '2026-11-05');
  await imported({ links: [article(URL_A)] });
  assert.equal(await publishedOn(URL_A), '2026-10-01');
});

await test('an unknown city writes nothing, not even the valid entries before it', async () => {
  const result = await importCandidates(
    candidates({ links: [article(URL_A)] }, { city: 'vietnam_hue' }, { city: 'vietnam_hue' }),
    ADMIN,
  );
  assert.deepEqual(result, { ok: false, unknownCities: ['vietnam_hue'] });
  assert.deepEqual(await rowCounts(), { places: 0, links: 0, decisions: 0 });
});

await test('a database failure rolls the whole import back and frees the connection', async () => {
  const [valid] = candidates({ links: [article(URL_A)] });
  assert.ok(valid);
  const tooLong = { ...valid, name: 'a'.repeat(121), nameKey: 'other' };
  await assert.rejects(importCandidates([valid, tooLong], ADMIN), /check constraint/);
  assert.deepEqual(await rowCounts(), { places: 0, links: 0, decisions: 0 });
  assert.equal(pool.idleCount, pool.totalCount);
});

await test('a new link on a listed place is recorded once, on a pending place not', async () => {
  const [entry] = await imported({ links: [article(URL_A)] });
  assert.ok(entry);
  await imported({ links: [article(`${URL_A}-2`)] });
  assert.equal((await rowCounts())?.decisions, 0);

  await markListed(entry.id);
  await imported({ links: [article(URL_A), article(URL_B)] });
  await imported({ links: [article(URL_B)] });

  const { rows } = await pool.query(
    'SELECT restaurant_id, city, action, reason, detail, decided_by FROM moderation_decisions',
  );
  assert.deepEqual(rows, [
    {
      restaurant_id: entry.id,
      city: null,
      action: 'add_link',
      reason: null,
      detail: URL_B,
      decided_by: ADMIN,
    },
  ]);
});

await test('the list filters by city and status, in city and name order', async () => {
  const [first] = await imported(
    { name: 'Bún Chả', links: [article(URL_A)] },
    { name: 'Bánh Mì' },
    { city: 'vietnam_da-nang', name: 'Mì Quảng', links: [article(URL_B)] },
  );
  assert.ok(first);
  await markListed(first.id);

  const names = async (filter: Parameters<typeof listRestaurants>[0]) =>
    (await listRestaurants(filter)).map((restaurant) => restaurant.name);
  assert.deepEqual(await names({}), ['Mì Quảng', 'Bánh Mì', 'Bún Chả']);
  assert.deepEqual(await names({ city: 'vietnam_hanoi' }), ['Bánh Mì', 'Bún Chả']);
  assert.deepEqual(await names({ status: 'listed' }), ['Bún Chả']);
  assert.deepEqual(await names({ city: 'vietnam_da-nang', status: 'listed' }), []);

  const [listed] = await listRestaurants({ status: 'listed' });
  assert.deepEqual(
    listed?.links.map((link) => link.url),
    [URL_A],
  );
  assert.ok(listed?.checkedAt);
});

await test('the database itself refuses what the rules forbid', async () => {
  const [entry] = await imported({});
  assert.ok(entry);
  await assert.rejects(
    pool.query(
      `INSERT INTO restaurant_links (restaurant_id, kind, url, site, added_by)
       VALUES ($1, 'article', 'http://vnexpress.net/a', 'vnexpress.net', 'x')`,
      [entry.id],
    ),
    /restaurant_links_url_check/,
  );
  await assert.rejects(
    pool.query(`UPDATE restaurants SET status = 'listed'`),
    /restaurants_listed_is_checked/,
  );
  await assert.rejects(
    pool.query(`UPDATE restaurants SET status = 'rejected'`),
    /restaurants_reason_fits_status/,
  );
  await assert.rejects(
    pool.query(`UPDATE restaurants SET status = 'unlisted'`),
    /restaurants_reason_fits_status/,
  );
  await assert.rejects(
    pool.query(`UPDATE restaurants SET status = 'rejected', status_reason = 'closed'`),
    /restaurants_reason_fits_status/,
  );
});

const decide = (columns: string, values: string, params: readonly unknown[] = []) =>
  pool.query(`INSERT INTO moderation_decisions (${columns}) VALUES (${values})`, [...params]);

await test('a decision is about one restaurant or one city that exists', async () => {
  const [entry] = await imported({});
  assert.ok(entry);
  const about = 'action, decided_by';
  const who = `'unlist', 'cli:tester'`;

  await decide(`restaurant_id, ${about}`, `$1, ${who}`, [entry.id]);
  await decide(`city, ${about}`, `'vietnam_hanoi', ${who}`);
  assert.equal((await rowCounts())?.decisions, 2);

  await assert.rejects(
    decide(`restaurant_id, ${about}`, `999, ${who}`),
    /moderation_decisions_restaurant_id_fkey/,
  );
  await assert.rejects(
    decide(`city, ${about}`, `'vietnam_hue', ${who}`),
    /moderation_decisions_city_fkey/,
  );
  await assert.rejects(decide(about, who), /moderation_decisions_one_item/);
  await assert.rejects(
    decide(`restaurant_id, city, ${about}`, `$1, 'vietnam_hanoi', ${who}`, [entry.id]),
    /moderation_decisions_one_item/,
  );
});

await test('a decision holds codes, and its free text sits apart', async () => {
  const [entry] = await imported({});
  assert.ok(entry);
  const insert = (action: string, reason: string | null, decidedBy: string) =>
    decide('restaurant_id, action, reason, decided_by', '$1, $2, $3, $4', [
      entry.id,
      action,
      reason,
      decidedBy,
    ]);

  await insert('unlist', 'poor_reviews', ADMIN);
  await insert('a'.repeat(40), 'b'.repeat(40), ADMIN);
  await assert.rejects(insert('a'.repeat(41), null, ADMIN), /moderation_decisions_action_check/);
  await assert.rejects(
    insert('unlist', 'b'.repeat(41), ADMIN),
    /moderation_decisions_reason_check/,
  );
  await assert.rejects(insert('', null, ADMIN), /moderation_decisions_action_check/);
  await assert.rejects(insert('Add link', null, ADMIN), /moderation_decisions_action_check/);
  await assert.rejects(insert('add_link', URL_A, ADMIN), /moderation_decisions_reason_check/);
  await assert.rejects(insert('add_link', '', ADMIN), /moderation_decisions_reason_check/);
  await assert.rejects(insert('unlist', 'closed', ''), /moderation_decisions_decided_by_check/);
  const withDetail = (detail: string) =>
    decide('restaurant_id, action, detail, decided_by', `$1, 'add_link', $2, 'x'`, [
      entry.id,
      detail,
    ]);
  await withDetail('a'.repeat(500));
  await assert.rejects(withDetail('a'.repeat(501)), /moderation_decisions_detail_check/);
});

await test('a place and a link always say who brought them in', async () => {
  const [valid] = candidates({ links: [article(URL_A)] });
  assert.ok(valid);
  await assert.rejects(importCandidates([valid], ''), /restaurants_proposed_by_check/);
  assert.deepEqual(await rowCounts(), { places: 0, links: 0, decisions: 0 });

  const [entry] = await imported({});
  assert.ok(entry);
  await assert.rejects(
    pool.query(
      `INSERT INTO restaurant_links (restaurant_id, kind, url, site, added_by)
       VALUES ($1, 'article', $2, 'vnexpress.net', '')`,
      [entry.id, URL_A],
    ),
    /restaurant_links_added_by_check/,
  );
});

await test('renaming a city key carries its restaurants and decisions along', async () => {
  const [entry] = await imported({ city: 'vietnam_da-nang' });
  assert.ok(entry);
  await decide('city, action, decided_by', `'vietnam_da-nang', 'enable_city', 'cli:tester'`);
  const rename = (from: string, to: string) =>
    pool.query('UPDATE restaurant_cities SET city = $2 WHERE city = $1', [from, to]);

  await rename('vietnam_da-nang', 'vietnam_danang');
  try {
    const [restaurant] = await listRestaurants({});
    assert.equal(restaurant?.city, 'vietnam_danang');
    const { rows } = await pool.query('SELECT city FROM moderation_decisions');
    assert.deepEqual(rows, [{ city: 'vietnam_danang' }]);
  } finally {
    // resetCatalog keeps the cities, so the seeded key has to come back for the other tests
    await rename('vietnam_danang', 'vietnam_da-nang');
  }
});

// Not an after() hook: between two top-level tests the runner may already run it
await pool.end();
