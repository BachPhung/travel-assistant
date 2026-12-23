import { test } from 'node:test';
import assert from 'node:assert/strict';
import { en } from './en.ts';
import { vi } from './vi.ts';
import { failed, failureOf, failureText, statusText } from './failure-text.ts';

await test('a failure the page knows by its code is told in the interface language', () => {
  const quota = failureOf(429, { error: 'user_limit', message: 'You have reached…' });
  assert.equal(failureText(en, quota), en.serverErrors.user_limit);
  assert.equal(failureText(vi, quota), vi.serverErrors.user_limit);
  assert.equal(failureText(vi, failed('connectionLost')), vi.errors.connectionLost);
});

await test('a code the page does not know is told as the API worded it', () => {
  const failure = failureOf(503, { error: 'maintenance', message: 'Back at noon.' });
  assert.equal(failureText(vi, failure), 'Back at noon.');
  assert.equal(failureText(vi, { code: 'constructor', serverText: 'Odd.' }), 'Odd.');
});

await test('without a known code or a message, the status decides', () => {
  assert.equal(failureText(vi, failureOf(401, { error: 'invalid_token' })), vi.errors.signedOut);
  assert.equal(
    failureText(vi, failureOf(429, { error: 'Too Many Requests' })),
    vi.errors.tooManyRequests,
  );
  assert.equal(failureText(en, failureOf(500, 'not json')), en.app.httpError({ status: 500 }));
  assert.equal(failureText(en, {}), en.errors.unknown);
});

await test('progress is told by its code, else as the API worded it', () => {
  assert.equal(statusText(vi, { code: 'sending' }), vi.status.sending);
  const fromApi = { code: 'searching_guides', label: 'Searching the travel guides…' };
  assert.equal(statusText(vi, fromApi), vi.status.searching_guides);
  assert.equal(
    statusText(vi, { label: 'Searching the travel guides…' }),
    'Searching the travel guides…',
  );
  assert.equal(statusText(vi, { code: 'new_step', label: 'Something new…' }), 'Something new…');
});
