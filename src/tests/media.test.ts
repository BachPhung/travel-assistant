import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { sha256 } from '../image-refs.ts';
import { ImageRejected, MEDIA_VERSION, mediaStoreFromEnv, processImage } from '../media.ts';

const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } });

await test('the media version names the encoder settings', () => {
  assert.match(MEDIA_VERSION, /^v[0-9a-f]{8}$/);
});

await test('an image becomes two WebP variants, 480 and 1200 wide, keyed by version and hash', async () => {
  const bytes = await solid(2000, 1000).png().toBuffer();
  const sha = sha256(bytes);

  const variants = await processImage(sha, bytes);

  const prefix = `media/${MEDIA_VERSION}/${sha.slice(0, 16)}`;
  assert.deepEqual(
    variants.map(({ key, width, height }) => ({ key, width, height })),
    [
      { key: `${prefix}-480.webp`, width: 480, height: 240 },
      { key: `${prefix}-1200.webp`, width: 1200, height: 600 },
    ],
  );
  for (const v of variants) {
    const meta = await sharp(v.body).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, v.width);
  }
});

await test('a small image is never enlarged', async () => {
  const bytes = await solid(300, 200).jpeg().toBuffer();
  const variants = await processImage(sha256(bytes), bytes);
  assert.deepEqual(
    variants.map(({ width, height }) => ({ width, height })),
    [
      { width: 300, height: 200 },
      { width: 300, height: 200 },
    ],
  );
});

await test('a variant is upright per its EXIF orientation and carries no metadata', async () => {
  // Orientation 6: stored landscape, shown rotated 90° (portrait)
  const bytes = await solid(2000, 1000).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const [small] = await processImage(sha256(bytes), bytes);
  assert.ok(small);
  assert.deepEqual({ width: small.width, height: small.height }, { width: 480, height: 960 });

  const meta = await sharp(small.body).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(meta.orientation, undefined);
});

await test('an original larger than 15 MB is rejected', async () => {
  const bytes = new Uint8Array(15 * 1024 * 1024 + 1);
  await assert.rejects(processImage('a'.repeat(64), bytes), ImageRejected);
});

await test('an SVG is rejected whatever its name, judged by its content', async () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
  );
  await assert.rejects(processImage(sha256(svg), svg), ImageRejected);
});

await test('bytes that are not an image are rejected', async () => {
  const garbage = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 256));
  await assert.rejects(processImage(sha256(garbage), garbage), ImageRejected);
});

const savedEnv = { MEDIA_BUCKET: process.env.MEDIA_BUCKET, NODE_ENV: process.env.NODE_ENV };
const restoreEnv = (name: 'MEDIA_BUCKET' | 'NODE_ENV') => {
  const value = savedEnv[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};
after(() => {
  restoreEnv('MEDIA_BUCKET');
  restoreEnv('NODE_ENV');
});

await test('production without a media bucket fails at startup', () => {
  delete process.env.MEDIA_BUCKET;
  process.env.NODE_ENV = 'production';
  assert.throws(() => mediaStoreFromEnv(), /MEDIA_BUCKET/);
});

await test('local development without a media bucket gets a store', () => {
  delete process.env.MEDIA_BUCKET;
  process.env.NODE_ENV = 'development';
  assert.equal(typeof mediaStoreFromEnv().put, 'function');
});
