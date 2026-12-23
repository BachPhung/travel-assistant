import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGE_CODES } from './languages.ts';
import { cityName, GUIDES, placeNames } from './places.ts';

await test('a Vietnamese city, its country and its landmark are named in the interface language', () => {
  assert.deepEqual(placeNames('vietnam_hanoi.md', 'vi'), {
    city: 'Hà Nội',
    country: 'Việt Nam',
    landmark: 'Chùa Trấn Quốc',
    isCityState: false,
  });
  assert.equal(placeNames('vietnam_hanoi.md', 'en').city, 'Hanoi');
});

await test('a foreign city keeps its international spelling; its country is translated', () => {
  const london = placeNames('uk_london.md', 'vi');
  assert.deepEqual([london.city, london.country], ['London', 'Anh']);
});

await test('a city that is its own country is told apart by the guide, not by its names', () => {
  assert.equal(placeNames('singapore_singapore.md', 'vi').isCityState, true);
  assert.equal(placeNames('usa_new-york.md', 'en').isCityState, false);
});

await test('a citation of a guide the page does not know names it after its file', () => {
  assert.equal(cityName('peru_machu-picchu.md', 'vi'), 'Machu Picchu');
  assert.equal(cityName('constructor', 'en'), 'Constructor');
  assert.equal(cityName('vietnam_hanoi.md', 'vi'), 'Hà Nội');
});

await test('every guide has a city, a country and a landmark in every language', () => {
  for (const guide of GUIDES) {
    for (const language of LANGUAGE_CODES) {
      const { city, country, landmark } = placeNames(guide, language);
      for (const name of [city, country, landmark]) assert.ok(name.trim(), `${guide} ${language}`);
    }
  }
});
