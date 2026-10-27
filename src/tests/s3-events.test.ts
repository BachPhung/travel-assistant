import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

type GuideInput = {
  source: string;
  text: string;
  extra: Record<string, string>;
  readImage: (key: string) => Promise<Uint8Array | null>;
  media: unknown;
};

const ingestDocument = mock.fn((input: GuideInput) =>
  Promise.resolve({ source: input.source, status: 'ingested', chunks: 1, missing: [] }),
);
const removeDocument = mock.fn((_source: string) => Promise.resolve());
let referencing = new Map<string, string[]>();
const sourcesReferencing = mock.fn((key: string) => Promise.resolve(referencing.get(key) ?? []));

mock.module('../ingest.ts', { namedExports: { ingestDocument, removeDocument } });
mock.module('../images.ts', { namedExports: { sourcesReferencing } });
// Each handled guide logs its ingest result; keep the test output readable
mock.method(console, 'log', () => {});
mock.method(console, 'warn', () => {});

const { handleS3Message } = await import('../s3-events.ts');

const BUCKET = 'travel-docs';
const media = { put: () => Promise.resolve() };
const encode = (text: string) => new TextEncoder().encode(text);

let objects = new Map<string, Uint8Array>();
const readObject = mock.fn((bucket: string, key: string) =>
  Promise.resolve(objects.get(`${bucket}/${key}`) ?? null),
);

function reset(stored: Record<string, string | Uint8Array> = {}) {
  objects = new Map(
    Object.entries(stored).map(([key, v]) => [
      `${BUCKET}/${key}`,
      typeof v === 'string' ? encode(v) : v,
    ]),
  );
  referencing = new Map();
  for (const fn of [ingestDocument, removeDocument, sourcesReferencing, readObject]) {
    fn.mock.resetCalls();
  }
}

const record = (eventName: string, key: string) => ({
  eventName,
  s3: { bucket: { name: BUCKET }, object: { key } },
});
const message = (...records: ReturnType<typeof record>[]) => JSON.stringify({ Records: records });
const put = (key: string) => record('ObjectCreated:Put', key);
const del = (key: string) => record('ObjectRemoved:Delete', key);

const handle = (body: string) => handleS3Message(body, readObject, media);
const ingestedSources = () => ingestDocument.mock.calls.map((c) => c.arguments[0].source);

await test('a malformed message is skipped without failing', async () => {
  reset();
  await handle('not json {');
  await handle(JSON.stringify({ Service: 'Amazon S3', Event: 's3:TestEvent' }));
  await handle(JSON.stringify({ Records: [{ eventName: 'ObjectCreated:Put' }] }));
  assert.equal(ingestDocument.mock.callCount(), 0);
  assert.equal(removeDocument.mock.callCount(), 0);
  assert.equal(readObject.mock.callCount(), 0);
});

await test('an uploaded guide is ingested with its text, country and city', async () => {
  reset({ 'docs/vietnam_hanoi.md': '# Hà Nội', 'docs/images/a.jpg': new Uint8Array([7]) });

  await handle(message(put('docs/vietnam_hanoi.md')));

  assert.equal(ingestDocument.mock.callCount(), 1);
  const input = ingestDocument.mock.calls[0]?.arguments[0];
  assert.ok(input);
  assert.equal(input.source, 'docs/vietnam_hanoi.md');
  assert.equal(input.text, '# Hà Nội');
  assert.deepEqual(input.extra, { country: 'vietnam', city: 'hanoi' });
  assert.equal(input.media, media);
  assert.deepEqual(await input.readImage('docs/images/a.jpg'), new Uint8Array([7]));
  assert.equal(await input.readImage('docs/images/none.jpg'), null);
  assert.deepEqual(readObject.mock.calls.at(-1)?.arguments, [BUCKET, 'docs/images/none.jpg']);
});

await test('an event key is URL-decoded, with + as a space', async () => {
  const key = 'docs/vietnam_ho chi minh,city.md';
  reset({ [key]: '# HCMC' });

  await handle(message(put('docs/vietnam_ho+chi+minh%2Ccity.md')));

  assert.deepEqual(ingestedSources(), [key]);
  assert.deepEqual(ingestDocument.mock.calls[0]?.arguments[0].extra, {
    country: 'vietnam',
    city: 'ho chi minh,city',
  });
});

await test('a deleted guide that is gone from the docs store is removed', async () => {
  reset();
  await handle(message(del('docs/vietnam_hanoi.md')));
  assert.deepEqual(
    removeDocument.mock.calls.map((c) => c.arguments[0]),
    ['docs/vietnam_hanoi.md'],
  );
  assert.equal(ingestDocument.mock.callCount(), 0);
});

await test.todo(
  'a delete then re-upload delivered out of order leaves the guide in place (Latest State Wins)',
);

await test('an uploaded guide that is no longer in the docs store is not ingested', async () => {
  reset();
  await handle(message(put('docs/vietnam_hanoi.md')));
  assert.equal(ingestDocument.mock.callCount(), 0);
});

await test('an uploaded image ingests again every guide referencing it that still exists', async () => {
  reset({ 'docs/vietnam_hanoi.md': '# Hà Nội', 'docs/vietnam_hue.md': '# Huế' });
  referencing.set('docs/images/lake view.jpg', [
    'docs/vietnam_hanoi.md',
    'docs/vietnam_gone.md',
    'docs/vietnam_hue.md',
  ]);

  await handle(message(put('docs/images/lake+view.jpg')));

  assert.deepEqual(sourcesReferencing.mock.calls[0]?.arguments, ['docs/images/lake view.jpg']);
  assert.deepEqual(ingestedSources(), ['docs/vietnam_hanoi.md', 'docs/vietnam_hue.md']);
  assert.deepEqual(ingestDocument.mock.calls[1]?.arguments[0].extra, {
    country: 'vietnam',
    city: 'hue',
  });
  assert.equal(removeDocument.mock.callCount(), 0);
});

await test('an image nobody references starts nothing', async () => {
  reset();
  await handle(message(put('docs/images/unused.png')));
  assert.equal(ingestDocument.mock.callCount(), 0);
  assert.equal(removeDocument.mock.callCount(), 0);
});

await test.todo('an uploaded file that is neither a guide nor an image starts nothing');

await test('every record of a message is handled, in order', async () => {
  reset({ 'docs/finland_tampere.md': '# Tampere', 'docs/vietnam_hanoi.md': '# Hà Nội' });

  await handle(
    message(
      put('docs/finland_tampere.md'),
      del('docs/vietnam_hue.md'),
      put('docs/vietnam_hanoi.md'),
    ),
  );

  assert.deepEqual(ingestedSources(), ['docs/finland_tampere.md', 'docs/vietnam_hanoi.md']);
  assert.deepEqual(
    removeDocument.mock.calls.map((c) => c.arguments[0]),
    ['docs/vietnam_hue.md'],
  );
});
