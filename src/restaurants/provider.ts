// One request to an outside source, and a failure as an answer instead of an exception
// (specs/features/restaurant-curation.md, "Evidence": when a source does not answer)
import { z } from 'zod';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type Transport = {
  readonly fetch: Fetch;
  readonly retryDelayMs: number;
  readonly timeoutMs: number;
};

export const LIVE_TRANSPORT: Transport = {
  fetch: (url, init) => fetch(url, init),
  retryDelayMs: 20_000, // a rate limit or a busy server usually clears within seconds
  timeoutMs: 180_000, // a model listening to ten minutes of video takes a while
};

/** Who is asked: its name for reasons, and the keys that must never appear in one */
export type Source = {
  readonly name: string;
  readonly secrets: readonly string[];
  readonly transport: Transport;
};

export type Failure = {
  readonly ok: false;
  readonly reason: string;
  /** Requests that went out, 0 to 2: what a daily allowance counts */
  readonly requests: number;
  /** True when no request can have been carried out, so none can have been billed */
  readonly refused: boolean;
  /** The source's own word for the error, when it gave one */
  readonly code: string | null;
};

export type Answer<T> =
  { readonly ok: true; readonly value: T; readonly requests: number } | Failure;

const MAX_REASON_LENGTH = 300;

const errorBodySchema = z.object({
  error: z.object({
    message: z.string(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

/** The value of a JSON text, or undefined when it is not JSON */
export function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (err) {
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
}

/** What went wrong, safe to show and to save: no key, and not a whole page of it */
function safeReason(text: string, secrets: readonly string[]): string {
  return secrets
    .flatMap((secret) => [secret, secret.trim()])
    .filter((secret) => secret !== '')
    .reduce((clean, secret) => clean.replaceAll(secret, '[key]'), text)
    .slice(0, MAX_REASON_LENGTH);
}

type Attempt =
  | { readonly kind: 'answered'; readonly status: number; readonly text: string }
  | { readonly kind: 'silent' }
  | { readonly kind: 'unreachable'; readonly detail: string };

const isTimeout = (err: unknown) =>
  err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');

function failureDetail(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause: unknown = err.cause;
  const code = z.object({ code: z.string() }).safeParse(cause);
  return code.success ? `${err.message} (${code.data.code})` : err.message;
}

/** One request, read to its end: a body that stops coming is no answer either */
async function attempt(url: string, init: RequestInit, transport: Transport): Promise<Attempt> {
  try {
    const signal = AbortSignal.timeout(transport.timeoutMs);
    const response = await transport.fetch(url, { ...init, signal });
    return { kind: 'answered', status: response.status, text: await response.text() };
  } catch (err) {
    return isTimeout(err)
      ? { kind: 'silent' }
      : { kind: 'unreachable', detail: failureDetail(err) };
  }
}

const isOk = (status: number) => status >= 200 && status < 300;
const isBusy = (tried: Attempt) =>
  tried.kind === 'silent' ||
  (tried.kind === 'answered' && (tried.status === 429 || tried.status >= 500));
/** Turned away before any work was done: a 4xx answer */
const wasTurnedAway = (tried: Attempt) =>
  tried.kind === 'answered' && tried.status >= 400 && tried.status < 500;

type Outcome =
  { readonly value: unknown } | { readonly reason: string; readonly code: string | null };

function outcomeOf(name: string, last: Attempt): Outcome {
  if (last.kind === 'silent') return { reason: `${name} did not answer in time`, code: null };
  if (last.kind === 'unreachable') {
    return { reason: `${name} could not be reached: ${last.detail}`, code: null };
  }
  const body = parseJson(last.text);
  if (isOk(last.status)) {
    if (body !== undefined) return { value: body };
    return { reason: `${name} answered with something that is not JSON`, code: null };
  }
  const error = errorBodySchema.safeParse(body);
  const message = error.success ? error.data.error.message : last.text;
  const code = error.success ? (error.data.error.errors?.[0]?.reason ?? null) : null;
  return { reason: `${name} answered ${last.status}: ${message}`, code };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The JSON a source answers with. Sent once more, after a pause, when the source is busy (429,
 * 5xx) or silent; never a third time. Never throws.
 */
export async function ask(
  source: Source,
  url: string,
  init: RequestInit,
): Promise<Answer<unknown>> {
  const first = await attempt(url, init, source.transport);
  const retried = isBusy(first);
  if (retried) await pause(source.transport.retryDelayMs);
  const attempts = retried ? [first, await attempt(url, init, source.transport)] : [first];
  const outcome = outcomeOf(source.name, attempts.at(-1) ?? first);
  const requests = attempts.length;
  if ('value' in outcome) return { ok: true, value: outcome.value, requests };
  return {
    ok: false,
    reason: safeReason(outcome.reason, source.secrets),
    requests,
    refused: attempts.every(wasTurnedAway),
    code: outcome.code,
  };
}

/** Reads an answer into a value. An answer of another shape than expected is a failure. */
export function readAnswer<T>(
  source: Source,
  sent: Answer<unknown>,
  read: (body: unknown) => T,
): Answer<T> {
  if (!sent.ok) return sent;
  const { requests } = sent;
  try {
    return { ok: true, value: read(sent.value), requests };
  } catch (err) {
    const text =
      err instanceof z.ZodError
        ? `${source.name} answered in a shape that cannot be read`
        : failureDetail(err);
    const reason = safeReason(text, source.secrets);
    return { ok: false, reason, requests, refused: false, code: null };
  }
}

/** A failure before anything was sent */
export const notSent = (reason: string): Failure => ({
  ok: false,
  reason,
  requests: 0,
  refused: true,
  code: null,
});
