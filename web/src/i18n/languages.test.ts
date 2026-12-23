import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLanguage, initLanguage, onLanguageChange, setLanguage } from './language.ts';
import { LANGUAGE_CODES, pickLanguage } from './languages.ts';

await test('the visitor’s choice wins; else the browser’s first supported language; else English', () => {
  assert.equal(pickLanguage('vi', ['en-US']), 'vi');
  assert.equal(pickLanguage(null, ['fr-FR', 'vi-VN', 'en']), 'vi');
  assert.equal(pickLanguage(null, ['en-GB', 'vi']), 'en');
  assert.equal(pickLanguage(null, ['fr', 'de']), 'en');
  assert.equal(pickLanguage(null, []), 'en');
});

await test('a stored value that is not a language is ignored', () => {
  assert.equal(pickLanguage('purple', ['vi']), 'vi');
  assert.equal(pickLanguage('constructor', ['constructor', 'vi']), 'vi');
});

/** The few browser parts the language touches */
function fakeBrowser({
  stored,
  storageRefused = false,
}: {
  stored?: string;
  storageRefused?: boolean;
}) {
  const store = new Map(stored === undefined ? [] : [['language', stored]]);
  const refuse = () => {
    throw new Error('storage refused');
  };
  const root = { lang: 'en' };
  Object.assign(globalThis, {
    document: { documentElement: root },
    localStorage: storageRefused
      ? { getItem: refuse, setItem: refuse }
      : {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => void store.set(key, value),
        },
  });
  return { root, store };
}

await test('a first visit follows the browser and stores nothing', () => {
  const { root, store } = fakeBrowser({});
  initLanguage(['vi-VN', 'en']);
  assert.equal(getLanguage(), 'vi');
  assert.equal(root.lang, 'vi');
  assert.equal(store.size, 0);
});

await test('a stored choice is used on the next visit, whatever the browser prefers', () => {
  const { root } = fakeBrowser({ stored: 'en' });
  initLanguage(['vi-VN']);
  assert.deepEqual([getLanguage(), root.lang], ['en', 'en']);
});

await test('choosing a language shows it, announces it and keeps it', () => {
  const { root, store } = fakeBrowser({});
  initLanguage(['en']);
  const seen: string[] = [];
  const stop = onLanguageChange(() => seen.push(getLanguage()));
  setLanguage('vi');
  stop();
  setLanguage('en');
  assert.deepEqual(seen, ['vi']);
  assert.equal(root.lang, 'en');
  assert.equal(store.get('language'), 'en');
});

await test('a choice holds when the browser refuses to store it', () => {
  fakeBrowser({ storageRefused: true });
  initLanguage(['en']);
  setLanguage('vi');
  assert.equal(getLanguage(), 'vi');
});

await test('English and Vietnamese are offered', () => {
  assert.deepEqual([...LANGUAGE_CODES].sort(), ['en', 'vi']);
});
