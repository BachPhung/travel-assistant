import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CityCarousel } from './CityCarousel.tsx';
import { en } from './i18n/en.ts';
import { GUIDES, placeNames } from './i18n/places.ts';
import { wrapIndex } from './wrap-index.ts';

const html = renderToStaticMarkup(createElement(CityCarousel));

await test('every city has a photo with its landmark and name inside', () => {
  const names = [
    ...html.matchAll(
      /<div[^>]*aria-roledescription="slide"[^>]*><img[^>]*><p>([^<]+)<\/p><\/div>/g,
    ),
  ].map((m) => m[1]);
  assert.equal(names[0], 'Golden Bridge - Da Nang');
  assert.deepEqual(
    [...names].sort(),
    GUIDES.map((guide) => en.carousel.caption(placeNames(guide, 'en'))).sort(),
  );
  assert.ok(
    html.includes(`aria-label="${en.carousel.slide({ position: 3, total: GUIDES.length })}"`),
  );
});

await test('the first photo and its neighbours load at once, the others when they come near', () => {
  const loading = [...html.matchAll(/<img[^>]*loading="(\w+)"/g)].map((m) => m[1]);
  const early = loading.flatMap((value, i) => (value === 'eager' ? [i] : []));
  assert.deepEqual(early, [0, 1, GUIDES.length - 1]);
});

await test('it moves by itself from the start, and the controls say what they do', () => {
  for (const label of [en.carousel.previous, en.carousel.next, en.carousel.pause]) {
    assert.match(html, new RegExp(`<button[^>]*aria-label="${label}"`));
  }
});

await test('before the first comes the last, and after the last the first', () => {
  assert.deepEqual(
    [-1, 0, 14, 15].map((index) => wrapIndex(index, 15)),
    [14, 0, 14, 0],
  );
});
