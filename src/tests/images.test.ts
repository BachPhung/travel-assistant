import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

type Rows = { rows: unknown[] };

let rowsToReturn: unknown[] = [];
const poolQuery = mock.fn((_sql: string, _params?: unknown[]): Promise<Rows> =>
  Promise.resolve({ rows: rowsToReturn }),
);

let failOn: RegExp | undefined;
const clientQuery = mock.fn((sql: string, _params?: unknown[]): Promise<Rows> =>
  failOn?.test(sql) ? Promise.reject(new Error('db down')) : Promise.resolve({ rows: [] }),
);
const release = mock.fn();
const connect = mock.fn(() => Promise.resolve({ query: clientQuery, release }));

mock.module('../db.ts', {
  namedExports: { pool: { query: poolQuery, connect }, POOL_TIMEOUTS: {} },
});

const { commitGuide, findBySha, findImages, saveImage, sourcesReferencing } =
  await import('../images.ts');

function reset(rows: unknown[] = []) {
  rowsToReturn = rows;
  failOn = undefined;
  poolQuery.mock.resetCalls();
  clientQuery.mock.resetCalls();
  release.mock.resetCalls();
}

const clientStatements = () =>
  clientQuery.mock.calls.map((c) => c.arguments[0].trim().split(/\s+/).slice(0, 3).join(' '));

await test('looking up only invalid image ids returns nothing without asking the database', async () => {
  reset([{ id: 1 }]);
  assert.deepEqual(await findImages([0, -1, 1.5, NaN, 2 ** 60]), []);
  assert.deepEqual(await findImages([]), []);
  assert.equal(poolQuery.mock.callCount(), 0);
});

await test('looking up images passes only positive safe integer ids to the database', async () => {
  const row = { id: 3, hash: 'a'.repeat(16), version: 'v1', alt: '', width: 1200, height: 800 };
  reset([row]);
  assert.deepEqual(await findImages([3, 0, -1, 1.5, NaN, 2 ** 60, 7]), [row]);
  assert.deepEqual(poolQuery.mock.calls[0]?.arguments[1], [[3, 7]]);
});

await test('an unknown image hash is not found', async () => {
  reset([]);
  assert.equal(await findBySha('abc'), undefined);
  assert.deepEqual(poolQuery.mock.calls[0]?.arguments[1], ['abc']);
});

await test('saving an image returns its id', async () => {
  reset([{ id: 12 }]);
  const id = await saveImage({ sha256: 'abc', mediaVersion: 'v1', width: 1200, height: 600 });
  assert.equal(id, 12);
  assert.deepEqual(poolQuery.mock.calls[0]?.arguments[1], ['abc', 'v1', 1200, 600]);
});

await test('saving an image fails when the database returns no id', async () => {
  reset([]);
  await assert.rejects(
    saveImage({ sha256: 'abc', mediaVersion: 'v1', width: 1200, height: 600 }),
    /no id/,
  );
});

await test('the guides referencing an image are found by its key', async () => {
  reset([{ source: 'docs/a.md' }, { source: 'docs/b.md' }]);
  assert.deepEqual(await sourcesReferencing('docs/images/x.jpg'), ['docs/a.md', 'docs/b.md']);
  assert.deepEqual(poolQuery.mock.calls[0]?.arguments[1], ['docs/images/x.jpg']);
});

const images = [
  { imageId: 4, refKey: 'docs/images/a.jpg', alt: 'Hồ Gươm' },
  { imageId: 9, refKey: 'docs/images/b.jpg', alt: 'Phố cổ' },
];
const log = { hash: 'h1', chunks: 3, imageKeys: ['docs/images/a.jpg', 'docs/images/missing.jpg'] };

await test('committing a guide replaces its images then writes its ingest record, in one transaction', async () => {
  reset();
  await commitGuide('docs/vietnam_hanoi.md', images, log);

  assert.deepEqual(clientStatements(), [
    'BEGIN',
    'DELETE FROM guide_images',
    'INSERT INTO guide_images',
    'INSERT INTO ingest_log',
    'COMMIT',
  ]);
  const args = clientQuery.mock.calls.map((c) => c.arguments[1]);
  assert.deepEqual(args[1], ['docs/vietnam_hanoi.md']);
  assert.deepEqual(args[2], [
    'docs/vietnam_hanoi.md',
    [4, 9],
    ['docs/images/a.jpg', 'docs/images/b.jpg'],
    ['Hồ Gươm', 'Phố cổ'],
  ]);
  assert.deepEqual(args[3], ['docs/vietnam_hanoi.md', 'h1', 3, log.imageKeys]);
  assert.equal(release.mock.callCount(), 1);
});

await test('a failing write rolls the guide commit back and still releases the connection', async () => {
  reset();
  failOn = /INSERT INTO ingest_log/;
  await assert.rejects(commitGuide('docs/vietnam_hanoi.md', images, log), /db down/);

  const statements = clientStatements();
  assert.equal(statements.at(-1), 'ROLLBACK');
  assert.ok(!statements.includes('COMMIT'));
  assert.equal(release.mock.callCount(), 1);
});
