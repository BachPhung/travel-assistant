import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestHash, sha256 } from '../image-refs.ts';

const MEDIA_VERSION = 'vtest0001';
class ImageRejected extends Error {}

type Known = { id: number; mediaVersion: string; width: number; height: number };
type Doc = { pageContent: string; metadata: Record<string, unknown> };
type Commit = {
  source: string;
  images: unknown[];
  log: { hash: string; chunks: number; imageKeys: string[] };
};

/** Every fake writes here, so a test can check what happened in which order */
let calls: string[] = [];
let loggedHash: string | undefined;
let rememberCommits = false;
let knownBySha = new Map<string, Known>();
let processFailure = new Map<string, Error>();
let embedFailure: Error | undefined;
let added: Doc[] = [];
let commits: Commit[] = [];
let lockParams: unknown[][] = [];
let nextId = 100;
let stored: string[] = [];
let addFailure: Error | undefined;

function reset() {
  calls = [];
  loggedHash = undefined;
  rememberCommits = false;
  knownBySha = new Map();
  processFailure = new Map();
  embedFailure = undefined;
  added = [];
  commits = [];
  lockParams = [];
  nextId = 100;
  stored = [];
  addFailure = undefined;
  processImage.mock.resetCalls();
  saveImage.mock.resetCalls();
}

const pool = {
  query(sql: string, params: unknown[]) {
    if (sql.includes('UNION'))
      return Promise.resolve({ rows: stored.map((source) => ({ source })) });
    if (sql.includes('SELECT hash FROM public.ingest_log')) {
      calls.push('read version');
      return Promise.resolve({ rows: loggedHash ? [{ hash: loggedHash }] : [] });
    }
    calls.push(`delete ingest_log ${String(params[0])}`);
    return Promise.resolve({ rows: [] });
  },
  connect() {
    return Promise.resolve({
      query(sql: string, params: unknown[]) {
        if (sql.includes('pg_advisory_lock')) {
          lockParams.push(params);
          calls.push('lock');
        }
        if (sql.includes('pg_advisory_unlock')) calls.push('unlock');
        return Promise.resolve({ rows: [] });
      },
      release() {
        calls.push('release');
      },
    });
  },
};

const store = {
  delete(arg: { filter: { source: string } }) {
    calls.push(`delete passages ${arg.filter.source}`);
    return Promise.resolve();
  },
  addVectors(_vectors: number[][], docs: Doc[]) {
    if (addFailure) return Promise.reject(addFailure);
    calls.push('add passages');
    added = docs;
    return Promise.resolve();
  },
};

const processImage = mock.fn((sha: string, _bytes: Uint8Array) => {
  calls.push('encode');
  const failure = processFailure.get(sha);
  if (failure) return Promise.reject(failure);
  const base = `media/${MEDIA_VERSION}/${sha.slice(0, 16)}`;
  return Promise.resolve([
    { key: `${base}-480.webp`, body: Buffer.from('s'), width: 480, height: 240 },
    { key: `${base}-1200.webp`, body: Buffer.from('l'), width: 1200, height: 600 },
  ]);
});

const saveImage = mock.fn(
  (_img: { sha256: string; mediaVersion: string; width: number; height: number }) => {
    calls.push('save image');
    return Promise.resolve(nextId++);
  },
);

mock.module('../db.ts', { namedExports: { pool, POOL_TIMEOUTS: {} } });
mock.module('../vector-store.ts', {
  namedExports: {
    embeddings: {
      embedDocuments(texts: string[]) {
        calls.push('embed');
        if (embedFailure) return Promise.reject(embedFailure);
        return Promise.resolve(texts.map(() => [0.1, 0.2]));
      },
    },
    CHUNKS_TABLE: 'travel_chunks',
    getVectorStore: () => Promise.resolve(store),
  },
});
mock.module('../media.ts', { namedExports: { ImageRejected, MEDIA_VERSION, processImage } });
mock.module('../images.ts', {
  namedExports: {
    findBySha: (sha: string) => Promise.resolve(knownBySha.get(sha)),
    saveImage,
    commitGuide(source: string, images: unknown[], log: Commit['log']) {
      calls.push('commit');
      commits.push({ source, images, log });
      if (rememberCommits) loggedHash = log.hash;
      return Promise.resolve();
    },
    forgetGuideImages(source: string) {
      calls.push(`forget images ${source}`);
      return Promise.resolve();
    },
  },
});

// Missing and rejected images are logged as warnings; keep the test output readable
mock.method(console, 'warn', () => {});

const { ingestDocument, removeDocument, removeGuidesNotIn } = await import('../ingest.ts');

const media = {
  put(key: string) {
    calls.push(`put ${key}`);
    return Promise.resolve();
  },
};

const SOURCE = 'docs/vietnam_hanoi.md';
const photo = new Uint8Array([1, 2, 3]);
const photoSha = sha256(photo);

function ingest(text: string, images: Record<string, Uint8Array> = {}) {
  return ingestDocument({
    source: SOURCE,
    text,
    extra: { country: 'vietnam', city: 'hanoi' },
    readImage: (key) => Promise.resolve(images[key] ?? null),
    media,
  });
}

/** Each step appears in the call log, in this order */
function assertInOrder(steps: string[]) {
  const positions = steps.map((s) => calls.indexOf(s));
  positions.forEach((p, i) => assert.ok(p >= 0, `${steps[i]} missing from ${calls.join(', ')}`));
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
    `expected ${steps.join(' → ')}, got ${calls.join(' → ')}`,
  );
}

await test('a guide whose version was already ingested is left as it is', async () => {
  reset();
  const text = '# Hà Nội\n\nPhở everywhere.';
  loggedHash = sha256(text);

  const result = await ingest(text);

  assert.deepEqual(result, { source: SOURCE, status: 'unchanged', chunks: 0, missing: [] });
  assert.ok(!calls.includes('embed'));
  assert.ok(!calls.some((c) => c.startsWith('delete')));
  assert.equal(commits.length, 0);
});

await test('an unchanged guide with images is recognised before any image is encoded', async () => {
  reset();
  const text = '# Hà Nội\n\n![Hồ Gươm](images/a.jpg)';
  loggedHash = ingestHash(text, [{ key: 'docs/images/a.jpg', sha256: photoSha }], MEDIA_VERSION);

  const result = await ingest(text, { 'docs/images/a.jpg': photo });

  assert.equal(result.status, 'unchanged');
  assert.equal(processImage.mock.callCount(), 0);
  assert.ok(!calls.includes('embed'));
});

await test('passages start with the guide title and carry its key, title, country and city', async () => {
  reset();
  const result = await ingest('# Hà Nội\n\nPhở everywhere.\n\n## Food\n\nBún chả.');

  assert.equal(result.status, 'ingested');
  assert.equal(result.chunks, added.length);
  assert.ok(added.length > 0);
  for (const doc of added) {
    assert.ok(doc.pageContent.startsWith('[Hà Nội]\n'), doc.pageContent);
    assert.equal(doc.metadata.source, SOURCE);
    assert.equal(doc.metadata.title, 'Hà Nội');
    assert.equal(doc.metadata.country, 'vietnam');
    assert.equal(doc.metadata.city, 'hanoi');
  }
});

await test('a guide without a top-level heading is titled by its key', async () => {
  reset();
  await ingest('## Food\n\nBún chả.');
  assert.ok(added.length > 0);
  for (const doc of added) {
    assert.ok(doc.pageContent.startsWith(`[${SOURCE}]\n`), doc.pageContent);
    assert.equal(doc.metadata.title, SOURCE);
  }
});

await test('a long guide is split into passages of at most 800 characters after the title', async () => {
  reset();
  const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} about the old quarter.`);
  await ingest(`# Hà Nội\n\n${paragraphs.join('\n\n')}`);
  assert.ok(added.length > 1);
  for (const doc of added) {
    assert.ok(doc.pageContent.replace('[Hà Nội]\n', '').length <= 800);
  }
});

await test('new passages are embedded before the old ones are deleted, and the commit comes last', async () => {
  reset();
  await ingest('# Hà Nội\n\nPhở everywhere.');

  assertInOrder([
    'lock',
    'read version',
    'embed',
    `delete passages ${SOURCE}`,
    'add passages',
    'commit',
    'unlock',
    'release',
  ]);
  assert.deepEqual(lockParams[0]?.[1], SOURCE);
  assert.deepEqual(commits[0]?.log, {
    hash: sha256('# Hà Nội\n\nPhở everywhere.'),
    chunks: 1,
    imageKeys: [],
  });
});

await test('a failed embedding deletes nothing and still releases the guide lock', async () => {
  reset();
  embedFailure = new Error('voyage down');

  await assert.rejects(ingest('# Hà Nội\n\nPhở everywhere.'), /voyage down/);

  assert.ok(!calls.some((c) => c.startsWith('delete')));
  assert.equal(commits.length, 0);
  assertInOrder(['lock', 'embed', 'unlock', 'release']);
});

await test('an image known at the current media version is reused without encoding it again', async () => {
  reset();
  knownBySha.set(photoSha, { id: 42, mediaVersion: MEDIA_VERSION, width: 1200, height: 600 });
  const text = '# Hà Nội\n\n![Hồ Gươm](images/a.jpg)\n\nAgain: ![Lake](images/a.jpg)';

  const result = await ingest(text, { 'docs/images/a.jpg': photo });

  assert.equal(processImage.mock.callCount(), 0);
  assert.equal(saveImage.mock.callCount(), 0);
  assert.deepEqual(result.missing, []);
  assert.match(added.map((d) => d.pageContent).join('\n'), /\[image:42\]\n\nPhoto: Hồ Gươm/);
  assert.deepEqual(commits[0]?.images, [
    { imageId: 42, refKey: 'docs/images/a.jpg', alt: 'Hồ Gươm' },
  ]);
  assert.deepEqual(commits[0]?.log.imageKeys, ['docs/images/a.jpg']);
  assert.equal(
    commits[0]?.log.hash,
    ingestHash(text, [{ key: 'docs/images/a.jpg', sha256: photoSha }], MEDIA_VERSION),
  );
});

await test('an image encoded at an older media version is encoded again', async () => {
  reset();
  knownBySha.set(photoSha, { id: 42, mediaVersion: 'vold00000', width: 1200, height: 600 });

  await ingest('# Hà Nội\n\n![Hồ Gươm](images/a.jpg)', { 'docs/images/a.jpg': photo });

  assert.equal(processImage.mock.callCount(), 1);
  assert.deepEqual(saveImage.mock.calls[0]?.arguments[0], {
    sha256: photoSha,
    mediaVersion: MEDIA_VERSION,
    width: 1200,
    height: 600,
  });
});

await test('a new image is uploaded in every variant before its record is saved', async () => {
  reset();
  await ingest('# Hà Nội\n\n![Hồ Gươm](images/a.jpg)', { 'docs/images/a.jpg': photo });

  const base = `media/${MEDIA_VERSION}/${photoSha.slice(0, 16)}`;
  assertInOrder([
    'encode',
    `put ${base}-480.webp`,
    `put ${base}-1200.webp`,
    'save image',
    'embed',
    'commit',
  ]);
  assert.match(added.map((d) => d.pageContent).join('\n'), /\[image:100\]/);
});

await test('rejected and missing images leave their alt text, are listed as missing, and the run is repeated once', async () => {
  reset();
  const bad = new Uint8Array([9, 9]);
  processFailure.set(sha256(bad), new ImageRejected('unsupported format svg'));
  const text = '# Hà Nội\n\n![Bad photo](images/bad.png)\n\n![Lost photo](images/lost.jpg)';

  const result = await ingest(text, { 'docs/images/bad.png': bad });

  const passages = added.map((d) => d.pageContent).join('\n');
  assert.match(passages, /Bad photo/);
  assert.match(passages, /Lost photo/);
  assert.doesNotMatch(passages, /images\/|\[image:/);
  assert.deepEqual(result.missing, ['docs/images/bad.png', 'docs/images/lost.jpg']);
  assert.equal(calls.filter((c) => c === 'lock').length, 2);
  assert.equal(calls.filter((c) => c === 'unlock').length, 2);
  assert.deepEqual(commits[0]?.images, []);
  assert.deepEqual(commits[0]?.log.imageKeys, ['docs/images/bad.png', 'docs/images/lost.jpg']);
});

await test('the repeat run after a missing image only checks the version', async () => {
  reset();
  rememberCommits = true;

  await ingest('# Hà Nội\n\n![Lost photo](images/lost.jpg)');

  assert.equal(calls.filter((c) => c === 'lock').length, 2);
  assert.equal(calls.filter((c) => c === 'embed').length, 1);
});

await test('a failure other than a rejected image fails the run so it is retried', async () => {
  reset();
  processFailure.set(photoSha, new Error('S3 unavailable'));

  await assert.rejects(
    ingest('# Hà Nội\n\n![Hồ Gươm](images/a.jpg)', { 'docs/images/a.jpg': photo }),
    /S3 unavailable/,
  );

  assert.ok(!calls.includes('embed'));
  assert.equal(commits.length, 0);
  assertInOrder(['lock', 'encode', 'unlock', 'release']);
});

await test('removing a guide deletes its passages, image list and ingest record under its lock', async () => {
  reset();
  await removeDocument(SOURCE);

  assert.deepEqual(calls, [
    'lock',
    `delete passages ${SOURCE}`,
    `forget images ${SOURCE}`,
    `delete ingest_log ${SOURCE}`,
    'unlock',
    'release',
  ]);
  assert.deepEqual(lockParams[0]?.[1], SOURCE);
});

await test('a run that fails while swapping passages leaves no ingest record, so the next one repeats it', async () => {
  reset();
  addFailure = new Error('connection lost');

  await assert.rejects(ingest('# Hà Nội\n\nPhở everywhere.'), /connection lost/);

  assertInOrder(['embed', `delete ingest_log ${SOURCE}`, `delete passages ${SOURCE}`, 'unlock']);
  assert.equal(commits.length, 0);
});

await test('stored guides that are no longer in the docs store are removed, and only those', async () => {
  reset();
  stored = ['a.md', 'gone.md', 'b.md'];
  assert.deepEqual(await removeGuidesNotIn(['a.md', 'b.md', 'new.md']), ['gone.md']);
  assert.deepEqual(
    calls.filter((c) => c.startsWith('delete passages')),
    ['delete passages gone.md'],
  );
});

await test('an empty docs store removes nothing: it is taken for a wrong folder', async () => {
  reset();
  stored = ['a.md'];
  await assert.rejects(removeGuidesNotIn([]), /No guides/);
  assert.deepEqual(calls, []);
});
