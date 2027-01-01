import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ask, notSent, readAnswer, type Source, type Transport } from '../restaurants/provider.ts';
import { fakeTransport, json, timeout } from './support/provider-fakes.ts';

const URL_ASKED = 'https://provider.test/v1/things';
const KEY = 'key-1234567890';

const source = (transport: Transport, secrets: readonly string[] = [KEY]): Source => ({
  name: 'Provider',
  secrets,
  transport,
});
const send = (transport: Transport) => ask(source(transport), URL_ASKED, { method: 'POST' });

const failed = (
  reason: string,
  requests: number,
  refused: boolean,
  code: string | null = null,
) => ({
  ok: false,
  reason,
  requests,
  refused,
  code,
});

await test('an answer is returned as it came, with the number of requests sent', async () => {
  const { transport, calls } = fakeTransport(json({ things: [1] }));
  assert.deepEqual(await send(transport), { ok: true, value: { things: [1] }, requests: 1 });
  assert.equal(calls.length, 1);
});

for (const [name, busy] of [
  ['429', json({}, 429)],
  ['503', json({}, 503)],
  ['no answer in time', timeout()],
] as const) {
  await test(`a request answered with ${name} is sent once more`, async () => {
    const { transport, calls } = fakeTransport(busy, json({ ok: 1 }));
    assert.deepEqual(await send(transport), { ok: true, value: { ok: 1 }, requests: 2 });
    assert.equal(calls.length, 2);
  });
}

await test('an answer whose body stops coming is sent once more too', async () => {
  const stalled = new Response(
    new ReadableStream({
      pull(controller) {
        controller.error(timeout());
      },
    }),
  );
  const { transport } = fakeTransport(stalled, json({ ok: 1 }));
  assert.deepEqual(await send(transport), { ok: true, value: { ok: 1 }, requests: 2 });
});

await test('a request is never sent a third time', async () => {
  const { transport, calls } = fakeTransport(json({}, 429), json({}, 429), json({ ok: 1 }));
  const result = await send(transport);
  assert.equal(!result.ok && result.reason, 'Provider answered 429: {}');
  assert.equal(result.requests, 2);
  assert.equal(calls.length, 2);

  const silent = fakeTransport(timeout(), timeout());
  assert.deepEqual(
    await send(silent.transport),
    failed('Provider did not answer in time', 2, false),
  );
});

await test('a refused request is not sent again, and the reason names the provider', async () => {
  const refusal = {
    error: { code: 400, message: 'Invalid field mask', errors: [{ reason: 'badRequest' }] },
  };
  const { transport, calls } = fakeTransport(json(refusal, 400));
  assert.deepEqual(
    await send(transport),
    failed('Provider answered 400: Invalid field mask', 1, true, 'badRequest'),
  );
  assert.equal(calls.length, 1);
});

await test('a failure is "refused" only when no request can have been carried out', async () => {
  const refusedOf = async (...answers: readonly (Response | Error)[]) => {
    const result = await send(fakeTransport(...answers).transport);
    return !result.ok && result.refused;
  };
  assert.equal(await refusedOf(json({}, 403)), true);
  assert.equal(await refusedOf(json({}, 429), json({}, 429)), true, 'turned away twice');
  assert.equal(await refusedOf(json({}, 429), json({}, 400)), true);
  assert.equal(await refusedOf(json({}, 500), json({}, 400)), false, 'the first may have run');
  assert.equal(await refusedOf(timeout(), json({}, 400)), false);
  assert.equal(await refusedOf(json({}, 503), json({}, 503)), false);
  assert.equal(await refusedOf(new TypeError('fetch failed')), false);
  assert.equal(await refusedOf(new Response('<html>', { status: 200 })), false);
});

await test('an error that is not JSON is reported by its text, cut short', async () => {
  const { transport } = fakeTransport(new Response('x'.repeat(900), { status: 404 }));
  const result = await send(transport);
  assert.equal(result.ok ? 0 : result.reason.length, 300);
});

await test('a network failure is reported with the provider and the cause, not retried', async () => {
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND provider.test'), {
    code: 'ENOTFOUND',
  });
  const { transport, calls } = fakeTransport(new TypeError('fetch failed', { cause }));
  assert.deepEqual(
    await send(transport),
    failed('Provider could not be reached: fetch failed (ENOTFOUND)', 1, false),
  );
  assert.equal(calls.length, 1);
  const bare = fakeTransport(new TypeError('fetch failed'));
  const result = await send(bare.transport);
  assert.equal(!result.ok && result.reason, 'Provider could not be reached: fetch failed');
});

await test('an answer that is not JSON is a failure', async () => {
  const { transport } = fakeTransport(new Response('<html>', { status: 200 }));
  assert.deepEqual(
    await send(transport),
    failed('Provider answered with something that is not JSON', 1, false),
  );
});

await test('no key appears in a reason, also when the key was written with spaces around it', async () => {
  const echo = { error: { message: `API key ${KEY} is not valid` } };
  const { transport } = fakeTransport(json(echo, 403));
  const result = await send(transport);
  assert.equal(!result.ok && result.reason, 'Provider answered 403: API key [key] is not valid');

  const padded = fakeTransport(new TypeError(`"${KEY}" is an invalid header value`));
  const failure = await ask(source(padded.transport, [` ${KEY}\n`, '']), URL_ASKED, {});
  assert.equal(
    !failure.ok && failure.reason,
    'Provider could not be reached: "[key]" is an invalid header value',
  );
});

await test('each request carries a time limit', async () => {
  const seen: (AbortSignal | null | undefined)[] = [];
  const transport: Transport = {
    fetch: (_url, init) => {
      seen.push(init.signal);
      return Promise.resolve(json({}));
    },
    retryDelayMs: 0,
    timeoutMs: 1000,
  };
  await send(transport);
  assert.ok(seen[0] instanceof AbortSignal);
});

await test('an answer is read into a value, and a failure stays as it is', () => {
  const { transport } = fakeTransport();
  const from = source(transport);
  const sent = { ok: true, value: { n: 2 }, requests: 2 } as const;
  assert.deepEqual(
    readAnswer(from, sent, () => 4),
    { ok: true, value: 4, requests: 2 },
  );
  const failure = failed('Provider answered 403: no', 1, true);
  assert.deepEqual(
    readAnswer(from, { ...failure, ok: false }, () => 4),
    failure,
  );
});

await test('an answer that cannot be read is a failure that may have been carried out', () => {
  const { transport } = fakeTransport();
  const sent = { ok: true, value: {}, requests: 1 } as const;
  const thrown = readAnswer(source(transport), sent, () => {
    throw new Error(`Provider has no video ${KEY}`);
  });
  assert.deepEqual(thrown, failed('Provider has no video [key]', 1, false));
});

await test('what was never sent counts no request and was refused', () => {
  assert.deepEqual(notSent('unknown city: nowhere'), failed('unknown city: nowhere', 0, true));
});
