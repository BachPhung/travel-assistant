import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { z } from 'zod';
import { imageIdsIn, placeImages, type ImageRef } from './image-markers.ts';
import { AnswerText } from './MessageView.tsx';

const cases = z
  .array(z.object({ text: z.string(), ids: z.array(z.number()) }))
  .parse(
    JSON.parse(
      readFileSync(new URL('../../test-fixtures/image-markers.json', import.meta.url), 'utf8'),
    ),
  );

const image = (id: number): ImageRef => ({
  id,
  hash: 'a'.repeat(16),
  version: 'v19f59be3',
  alt: `photo ${id}`,
  width: 1200,
  height: 800,
});

await test('the web reads markers the same way as the server (shared fixture)', () => {
  for (const c of cases) assert.deepEqual(imageIdsIn(c.text), c.ids, c.text);
});

await test('allowlisted ids become image links; unknown ids are removed', () => {
  const { text, shown } = placeImages('a [image:1] b [image:9] c', [image(1)]);
  assert.match(text, /\[\]\(#image-1\)/);
  assert.doesNotMatch(text, /image:9|#image-9/);
  assert.deepEqual([...shown.keys()], [1]);
});

await test('at most 2 images, and a repeated marker shows once', () => {
  const allow = [image(1), image(2), image(3)];
  const { shown } = placeImages('[image:1] [image:1] [image:2] [image:3]', allow);
  assert.deepEqual([...shown.keys()], [1, 2]);
});

await test('a marker cut at the end of the stream is hidden; a citation is not', () => {
  assert.equal(placeImages('Hồ Gươm [image:4').text, 'Hồ Gươm ');
  assert.equal(placeImages('Xem [vietnam_hanoi.md]').text, 'Xem [vietnam_hanoi.md]');
});

await test('AnswerText renders exactly one <img> per placed image, on every render', () => {
  const props = {
    text: 'Hồ Gươm.\n\n[image:42]\n\n[x](#image-42) and ![evil](https://evil.example/x.png)',
    inkOf: () => 'blue',
    images: [image(42)],
  };
  for (let i = 0; i < 2; i++) {
    const html = renderToString(createElement(AnswerText, props));
    assert.equal(html.match(/<img /g)?.length, 1, html);
    assert.match(html, /\/media\/v19f59be3\/a{16}-1200\.webp/);
    assert.doesNotMatch(html, /evil\.example/);
  }
});

await test('links to #image- the model wrote are defused before ours are placed', () => {
  const { text } = placeImages('[x](#image-42) and [y]: #IMAGE-42\n\n[image:42]', [image(42)]);
  assert.equal(text.match(/#image-42/g)?.length, 1);
});

await test('a link to #image- the model wrote itself shows no image', () => {
  const html = renderToString(
    createElement(AnswerText, { text: '[x](#image-42)', inkOf: () => 'blue', images: [image(42)] }),
  );
  assert.doesNotMatch(html, /<img /);
});
