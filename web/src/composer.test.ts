import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Composer } from './Composer.tsx';
import { en } from './i18n/en.ts';

const noop = () => undefined;
const render = (props: { value?: string; busy?: boolean; loading?: boolean }) =>
  renderToStaticMarkup(
    createElement(Composer, {
      value: '',
      busy: false,
      loading: false,
      onChange: noop,
      onSubmit: noop,
      onStop: noop,
      ...props,
    }),
  );

const button = (html: string) => /<button[^>]*>/.exec(html)?.[0] ?? '';
const textarea = (html: string) => /<textarea[^>]*>/.exec(html)?.[0] ?? '';

await test('a typed question can be asked, an empty one cannot', () => {
  const ask = button(render({ value: 'Hanoi?' }));
  assert.match(ask, /type="submit"/);
  assert.ok(ask.includes(`aria-label="${en.composer.ask}"`));
  assert.doesNotMatch(button(render({ value: 'Hanoi?' })), /disabled/);
  assert.match(button(render({ value: '   ' })), /disabled/);
  assert.match(textarea(render({})), /maxLength="2000"/i);
});

await test('while an answer streams the button stops it, and the next question can be typed', () => {
  const html = render({ value: 'next', busy: true });
  assert.match(button(html), /type="button"/);
  assert.ok(button(html).includes(`aria-label="${en.composer.stop}"`));
  assert.doesNotMatch(textarea(html), /disabled/);
});

await test('the question box is disabled while the history loads', () => {
  const html = render({ value: 'Hanoi?', loading: true });
  assert.match(textarea(html), /disabled/);
  assert.match(button(html), /disabled/);
});
