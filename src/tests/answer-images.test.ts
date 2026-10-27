import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ImageInfo } from '../images.ts';

// images.ts opens the DB pool, which needs the database settings: not used by these helpers
mock.module('../images.ts', { namedExports: { findImages: () => Promise.resolve([]) } });
const { apiAnswerText, imagesUsed } = await import('../answer-images.ts');

const image = (id: number): ImageInfo => ({
  id,
  hash: 'a'.repeat(16),
  version: 'v19f59be3',
  alt: `photo ${id}`,
  width: 1200,
  height: 800,
});
const allowlist = [image(1), image(2), image(3)];

await test('imagesUsed keeps allowlisted ids in answer order, at most 2', () => {
  assert.deepEqual(
    imagesUsed(allowlist, '[image:3]\n\ntext\n\n[image:1]\n\n[image:2]').map((i) => i.id),
    [3, 1],
  );
});

await test('imagesUsed drops ids that were not offered, and repeats', () => {
  assert.deepEqual(
    imagesUsed(allowlist, '[image:99] [image:2] [image:2]').map((i) => i.id),
    [2],
  );
  assert.deepEqual(imagesUsed([], '[image:1]'), []);
});

await test('apiAnswerText removes markers and the blank lines they leave', () => {
  assert.equal(apiAnswerText('Hồ Gươm.\n\n[image:1]\n\nĐẹp lắm.'), 'Hồ Gươm.\n\nĐẹp lắm.');
});
