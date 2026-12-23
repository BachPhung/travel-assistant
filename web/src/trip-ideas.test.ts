import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { en } from './i18n/en.ts';
import { GUIDES, placeNames } from './i18n/places.ts';
import { TRIP_IDEAS, type TripIdea } from './trip-ideas.ts';
import { TripIdeas } from './TripIdeas.tsx';

const DOCS = new URL('../../data/docs/', import.meta.url);
const credits = readFileSync(
  new URL('../../data/sources/image-credits.md', import.meta.url),
  'utf8',
);
const tripOf = ({ source, days }: TripIdea) => ({ days, city: placeNames(source, 'en').city });
const DAYS = { 2: /^### .*\b(2|two)[ -]days?\b/im, 3: /^### .*\b(3|three)[ -]days?\b/im };

await test('every guide has one trip idea', () => {
  const sources = TRIP_IDEAS.map((idea) => idea.source).sort();
  assert.deepEqual(
    sources,
    readdirSync(DOCS)
      .filter((name) => name.endsWith('.md'))
      .sort(),
  );
  assert.deepEqual(sources, [...GUIDES].sort());
});

for (const idea of TRIP_IDEAS) {
  await test(`${en.trips.title(tripOf(idea))}: the guide has that itinerary, the photo exists and is credited`, () => {
    const guide = readFileSync(new URL(idea.source, DOCS), 'utf8');
    const itineraries = guide.split(/^## /m).find((section) => section.startsWith('Itineraries'));
    assert.match(itineraries ?? '', DAYS[idea.days]);

    for (const photo of [idea.photo, idea.largePhoto]) {
      assert.ok(existsSync(fileURLToPath(photo)), photo);
    }

    const row = credits.split('\n').find((line) => line.includes(`\`images/${idea.original}\``));
    const { author, page, license, licenseUrl } = idea.credit;
    const licenseCell = licenseUrl ? `[${license}](${licenseUrl})` : license;
    assert.ok(row?.includes(`| ${author} | ${licenseCell} |`), row);
    assert.ok(row?.includes(`](${page}) |`), row);
  });
}

await test('a trip idea asks for the trip its title names', () => {
  const [first] = TRIP_IDEAS;
  assert.ok(first);
  assert.equal(en.trips.title(tripOf(first)), '3 days in Da Nang');
  assert.equal(en.trips.question(tripOf(first)), 'Plan a 3-day trip to Da Nang');
});

const render = (disabled: boolean) =>
  renderToStaticMarkup(createElement(TripIdeas, { disabled, onPick: () => undefined }));

await test('three ideas are shown until "View all"', () => {
  const html = render(false);
  const titles = [...html.matchAll(/(\d days in [^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(titles, ['3 days in Da Nang', '3 days in Hanoi', '3 days in Ha Giang']);
  assert.ok(html.includes(`>${en.trips.viewAll}</button>`));
  assert.match(html, /<button[^>]*aria-expanded="false"/);
});

await test('credits link out from beside the card, never from inside its button', () => {
  const html = render(false);
  assert.doesNotMatch(html, /<button(?:(?!<\/button>).)*<a /s);
  assert.equal(html.match(/href="https:\/\/commons\.wikimedia\.org/g)?.length, 3);
});

await test('no idea can be chosen while a question cannot be asked', () => {
  assert.equal(render(true).match(/<button[^>]*disabled=""/g)?.length, 3);
});
