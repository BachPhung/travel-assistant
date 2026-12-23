import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CityCarousel } from '../CityCarousel.tsx';
import { Composer } from '../Composer.tsx';
import { LanguageSwitch } from '../LanguageSwitch.tsx';
import { MessageView } from '../MessageView.tsx';
import { Sidebar } from '../Sidebar.tsx';
import { ThemeToggle } from '../ThemeToggle.tsx';
import { TripIdeas } from '../TripIdeas.tsx';
import { failed } from './failure-text.ts';
import { initLanguage } from './language.ts';
import { LANGUAGES, LANGUAGE_CODES } from './languages.ts';

type Text = { path: string; value: unknown };

/** Every text of a dictionary, with where it is */
function textsOf(node: object, path = ''): Text[] {
  return Object.entries(node).flatMap(([key, value]: [string, unknown]) =>
    typeof value === 'object' && value !== null
      ? textsOf(value, `${path}${key}.`)
      : [{ path: `${path}${key}`, value }],
  );
}

type TextWithValues = (values: Record<string, string>) => unknown;
const takesValues = (text: unknown): text is TextWithValues => typeof text === 'function';

/** Calls a text that takes values with a marker for each, and says which values it asked for */
function callWithMarkers(text: TextWithValues) {
  const asked: string[] = [];
  const markers = new Proxy<Record<string, string>>(
    {},
    {
      get(_target, name) {
        asked.push(String(name));
        return `⟦${String(name)}⟧`;
      },
    },
  );
  return { asked: asked.sort(), result: String(text(markers)) };
}

const english = textsOf(LANGUAGES.en.messages);

await test('no text is empty in any language', () => {
  for (const code of LANGUAGE_CODES) {
    for (const { path, value } of textsOf(LANGUAGES[code].messages)) {
      if (typeof value === 'string') assert.ok(value.trim(), `${code} ${path}`);
    }
  }
});

await test('a text with values uses every one of them, in every language', () => {
  for (const code of LANGUAGE_CODES) {
    const texts = new Map(textsOf(LANGUAGES[code].messages).map((t) => [t.path, t.value]));
    for (const { path, value } of english) {
      const translated = texts.get(path);
      if (!takesValues(value) || !takesValues(translated)) {
        assert.equal(typeof translated, typeof value, `${code} ${path}`);
        continue;
      }
      const original = callWithMarkers(value);
      const { asked, result } = callWithMarkers(translated);
      assert.deepEqual(asked, original.asked, `${code} ${path}`);
      for (const name of asked) assert.ok(result.includes(`⟦${name}⟧`), `${code} ${path}: ${name}`);
    }
  }
});

/** What a visitor reads or hears: text between tags, and the labels on elements */
function shownTexts(html: string): Set<string> {
  const between = [...html.matchAll(/>([^<>]+)</g)].map((m) => m[1]);
  const labels = [
    ...html.matchAll(/(?:aria-label|aria-roledescription|placeholder|title|alt)="([^"]*)"/g),
  ].map((m) => m[1]);
  return new Set([...between, ...labels].flatMap((text) => (text ? [text.trim()] : [])));
}

await test('in Vietnamese, the components show no text that has an English wording of its own', () => {
  Object.assign(globalThis, { document: { documentElement: {} } });
  initLanguage(['vi']); // nothing is stored, so the page follows this browser
  const noop = () => undefined;
  const thread = { threadId: 'a', title: 'Phở ở đâu ngon?', updatedAt: new Date().toISOString() };
  const html = [
    createElement(CityCarousel),
    createElement(TripIdeas, { disabled: false, onPick: noop }),
    createElement(Composer, {
      value: '',
      busy: false,
      loading: false,
      onChange: noop,
      onSubmit: noop,
      onStop: noop,
    }),
    createElement(Sidebar, {
      threads: [thread],
      activeThreadId: 'a',
      error: failed('threadsFailed'),
      email: 'traveler@example.com',
      onNewChat: noop,
      onOpen: noop,
      onSignOut: noop,
    }),
    createElement(MessageView, {
      onRate: noop,
      message: {
        id: '1',
        role: 'assistant',
        text: 'Đóng cửa thứ Ba [vietnam_hanoi.md].',
        status: { code: 'sending' },
        error: failed('connectionLost'),
        stopped: true,
        traceId: 't',
      },
    }),
    createElement(ThemeToggle),
    createElement(LanguageSwitch),
  ]
    .map((element) => renderToStaticMarkup(element))
    .join('');
  const shown = shownTexts(html);

  const vietnamese = new Map(textsOf(LANGUAGES.vi.messages).map((t) => [t.path, t.value]));
  const leftInEnglish = english.filter(
    ({ path, value }) =>
      typeof value === 'string' && vietnamese.get(path) !== value && shown.has(value),
  );
  assert.deepEqual(leftInEnglish, []);

  for (const expected of [
    '3 ngày ở Đà Nẵng',
    'Cầu Vàng - Đà Nẵng',
    'Hà Nội',
    'Hôm nay',
    'Tiếng Việt',
  ]) {
    assert.ok(shown.has(expected), expected);
  }
});
