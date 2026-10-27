import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { imageIdsIn, ingestHash, replaceRefs, resolveRefKey, sha256 } from '../image-refs.ts';

const cases = z
  .array(z.object({ text: z.string(), ids: z.array(z.number()) }))
  .parse(JSON.parse(readFileSync('test-fixtures/image-markers.json', 'utf8')));

await test('imageIdsIn matches the shared fixture', () => {
  for (const c of cases) {
    assert.deepEqual(imageIdsIn(c.text), c.ids, c.text);
  }
});

await test('resolveRefKey keeps refs inside the guide folder', () => {
  assert.equal(resolveRefKey('docs/vietnam_hanoi.md', 'images/x.jpg'), 'docs/images/x.jpg');
  assert.equal(resolveRefKey('docs/a.md', '../../etc/x.jpg'), null);
  assert.equal(resolveRefKey('docs/a.md', 'https://evil.example/x.jpg'), null);
  assert.equal(resolveRefKey('docs/a.md', 'images/x.JPG'), null);
});

await test('a guide without images keeps its old hash', () => {
  assert.equal(ingestHash('# Hà Nội', [], 'v1'), sha256('# Hà Nội'));
});

await test('new image bytes or a new encoder version change the hash', () => {
  const a = ingestHash('t', [{ key: 'k', sha256: 'aaa' }], 'v1');
  assert.notEqual(a, ingestHash('t', [{ key: 'k', sha256: 'bbb' }], 'v1'));
  assert.notEqual(a, ingestHash('t', [{ key: 'k', sha256: null }], 'v1'));
  assert.notEqual(a, ingestHash('t', [{ key: 'k', sha256: 'aaa' }], 'v2'));
});

await test('replaceRefs: found → marker in its own paragraph, missing → alt text', () => {
  const md = 'A ![Hồ Gươm](images/a.jpg) B ![Phố cổ](images/b.jpg)';
  const out = replaceRefs('docs/x.md', md, (k) => (k === 'docs/images/a.jpg' ? 42 : undefined));
  assert.match(out, /\n\n\[image:42\]\n\nPhoto: Hồ Gươm\n\n/);
  assert.match(out, /B Phố cổ/);
});

await test('replaceRefs drops markers typed into the guide itself', () => {
  const out = replaceRefs('docs/a.md', 'See [image:7] here', () => 1);
  assert.doesNotMatch(out, /\[image:7\]/);
});
