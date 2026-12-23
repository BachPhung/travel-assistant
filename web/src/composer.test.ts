import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Composer } from './Composer.tsx';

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
  assert.match(button(render({ value: 'Hanoi?' })), /type="submit"[^>]*aria-label="Ask"/);
  assert.doesNotMatch(button(render({ value: 'Hanoi?' })), /disabled/);
  assert.match(button(render({ value: '   ' })), /disabled/);
  assert.match(textarea(render({})), /maxLength="2000"/i);
});

await test('while an answer streams the button stops it, and the next question can be typed', () => {
  const html = render({ value: 'next', busy: true });
  assert.match(button(html), /type="button"[^>]*aria-label="Stop"/);
  assert.doesNotMatch(textarea(html), /disabled/);
});

await test('the question box is disabled while the history loads', () => {
  const html = render({ value: 'Hanoi?', loading: true });
  assert.match(textarea(html), /disabled/);
  assert.match(button(html), /disabled/);
});
