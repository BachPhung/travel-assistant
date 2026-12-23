import { test } from 'node:test';
import assert from 'node:assert/strict';
// The only import from web/ in the API: tests are left out of the build and of the image
import { en } from '../../web/src/i18n/en.ts';
import {
  FAILURE_CODES,
  PROGRESS_CODES,
  progress,
  refusal,
  streamFailure,
} from '../display-codes.ts';

// The page looks progress up in `status` and failures in `serverErrors`: a code filed in the other
// section would be shown in English for ever, with nothing failing.

await test('the web app has a text for every progress code, among its progress texts', () => {
  assert.ok(PROGRESS_CODES.length > 0);
  for (const code of PROGRESS_CODES) assert.ok(Object.hasOwn(en.status, code), code);
});

await test('the web app has a text for every failure code, among its server errors', () => {
  assert.ok(FAILURE_CODES.length > 0);
  for (const code of FAILURE_CODES) assert.ok(Object.hasOwn(en.serverErrors, code), code);
});

await test('a code always travels with the API’s own wording', () => {
  assert.deepEqual(progress('checking_weather'), {
    code: 'checking_weather',
    label: 'Checking the weather…',
  });
  assert.deepEqual(streamFailure('timeout'), {
    code: 'timeout',
    message: 'This is taking too long, please try again',
  });
  // In an HTTP answer the code is the `error` field
  assert.deepEqual(refusal('global_limit'), {
    error: 'global_limit',
    message: 'The assistant is busy today. Please try again tomorrow.',
  });
});
