import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fadeToTheme, getTheme, onThemeChange, setTheme } from './theme.ts';
import { ThemeToggle } from './ThemeToggle.tsx';

const initScript = readFileSync(new URL('../public/theme-init.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

type Options = {
  stored?: string;
  deviceIsDark?: boolean;
  storageRefused?: boolean;
  lessMotion?: boolean;
};

/** The few browser parts the theme touches */
function fakeBrowser(options: Options = {}) {
  const { stored, deviceIsDark = false, storageRefused = false, lessMotion = false } = options;
  const store = new Map(stored === undefined ? [] : [['theme', stored]]);
  const refuse = () => {
    throw new Error('storage refused');
  };
  const root: { dataset: { theme?: string } } = { dataset: {} };
  const bars = ['light', 'dark'].map((theme) => ({
    dataset: { for: theme },
    media: `(prefers-color-scheme: ${theme})`,
  }));
  const device = Object.assign(new EventTarget(), { matches: deviceIsDark });
  const globals = {
    document: { documentElement: root, querySelectorAll: () => bars },
    localStorage: storageRefused
      ? { getItem: refuse, setItem: refuse }
      : {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => void store.set(key, value),
        },
    window: Object.assign(new EventTarget(), {
      matchMedia: (query: string) =>
        query.includes('reduced-motion') ? { matches: lessMotion } : device,
    }),
  };
  const shown = () => ({ theme: root.dataset.theme, bars: bars.map((b) => b.media) });
  return { globals, device, shown };
}

const DEVICE_BARS = ['(prefers-color-scheme: light)', '(prefers-color-scheme: dark)'];

await test('a stored choice is applied before the page paints', () => {
  const browser = fakeBrowser({ stored: 'dark' });
  runInNewContext(initScript, browser.globals);
  assert.deepEqual(browser.shown(), { theme: 'dark', bars: ['not all', 'all'] });
});

await test('without a usable stored choice the page is left to follow the device', () => {
  for (const options of [{}, { stored: 'purple' }, { storageRefused: true }]) {
    const browser = fakeBrowser(options);
    runInNewContext(initScript, browser.globals);
    assert.deepEqual(browser.shown(), { theme: undefined, bars: DEVICE_BARS });
  }
});

await test('a choice made with the button looks the same after a reload', () => {
  const before = fakeBrowser();
  Object.assign(globalThis, before.globals);
  setTheme('dark');
  const { globals } = before;
  const after = fakeBrowser();
  runInNewContext(initScript, { ...after.globals, localStorage: globals.localStorage });
  assert.deepEqual(after.shown(), before.shown());
});

await test('the theme is the device’s until one is chosen', () => {
  Object.assign(globalThis, fakeBrowser({ deviceIsDark: true }).globals);
  assert.equal(getTheme(), 'dark');
  setTheme('light');
  assert.equal(getTheme(), 'light');
});

await test('a choice holds, and is announced, when the browser refuses to store it', () => {
  const browser = fakeBrowser({ storageRefused: true });
  Object.assign(globalThis, browser.globals);
  const seen: string[] = [];
  const stop = onThemeChange(() => seen.push(getTheme()));
  setTheme('dark');
  browser.device.dispatchEvent(new Event('change'));
  stop();
  setTheme('light');
  assert.deepEqual(seen, ['dark', 'dark']);
});

await test('a switch fades the page, unless the visitor wants less motion or the browser cannot', () => {
  const fades = (options: Options, canFade: boolean) => {
    const { globals } = fakeBrowser(options);
    let count = 0;
    const startViewTransition = (change: () => void) => {
      count += 1;
      change();
      return { ready: Promise.reject(new Error('skipped by a quick second click')) };
    };
    const document = canFade ? { ...globals.document, startViewTransition } : globals.document;
    Object.assign(globalThis, { ...globals, document });
    fadeToTheme('dark');
    assert.equal(getTheme(), 'dark');
    return count;
  };
  assert.equal(fades({}, true), 1);
  assert.equal(fades({ lessMotion: true }, true), 0);
  assert.equal(fades({}, false), 0);
});

await test('the button says what it switches to', () => {
  const html = renderToStaticMarkup(createElement(ThemeToggle));
  assert.match(html, /<button[^>]*aria-label="Switch to dark theme"/);
});

await test('the page loads the script as a file, after what it changes: the CSP blocks inline ones', () => {
  assert.doesNotMatch(indexHtml, /<script(?![^>]*\ssrc=)/);
  const script = indexHtml.indexOf('<script src="/theme-init.js"></script>');
  assert.ok(script > indexHtml.lastIndexOf('name="theme-color"'));
  assert.ok(script < indexHtml.indexOf('</head>'));
});
