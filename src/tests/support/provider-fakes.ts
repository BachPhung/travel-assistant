// A fake `fetch` that answers from a queue and records what was asked
import { z } from 'zod';

import type { Fetch, Transport } from '../../restaurants/provider.ts';

export type Call = { readonly url: URL; readonly headers: Headers; readonly body: unknown };

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

export const timeout = () => new DOMException('The operation timed out', 'TimeoutError');

export function fakeTransport(...answers: readonly (Response | Error)[]) {
  const calls: Call[] = [];
  const fetch: Fetch = (url, init) => {
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url: new URL(url), headers: new Headers(init.headers), body });
    const answer = answers[calls.length - 1];
    if (answer === undefined) return Promise.reject(new Error('no answer queued'));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const transport: Transport = { fetch, retryDelayMs: 0, timeoutMs: 1000 };
  return { transport, calls };
}

/** The one request a test expects, with its JSON body as a record */
export function onlyCall(calls: readonly Call[]) {
  const [call, ...others] = calls;
  if (call === undefined || others.length > 0) {
    throw new Error(`expected one request, got ${calls.length}`);
  }
  const fields = z.record(z.string(), z.unknown()).safeParse(call.body);
  return { ...call, fields: fields.success ? fields.data : {} };
}
