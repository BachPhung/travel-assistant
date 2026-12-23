import { z } from 'zod';
import type { Messages } from './en.ts';

// State keeps what happened, never a finished sentence: the text is chosen when it is shown, so it
// follows the language even when that changes afterwards.

/** A failed call */
export type Failure = {
  code?: string; // ours (a key of `errors`) or the API's (a key of `serverErrors`, if we know it)
  serverText?: string; // how the API worded it, in English
  status?: number; // the HTTP status, when there was a response
};

/** What the server is doing while an answer is on its way */
export type Progress = {
  code?: string;
  label?: string; // how the API worded it, in English
};

/** Progress the web app reports itself, before the server says anything */
export const SENDING: Progress = { code: 'sending' satisfies keyof Messages['status'] };

/** A failure the web app noticed itself */
export const failed = (code: keyof Messages['errors'], status?: number): Failure => ({
  code,
  status,
});

const ErrorBody = z.object({ error: z.string().optional(), message: z.string().optional() });

/** What a failed HTTP response says about itself: the API puts its code in `error` */
export function failureOf(status: number, body: unknown): Failure {
  if (status === 401) return failed('signedOut', status);
  const parsed = ErrorBody.safeParse(body);
  if (!parsed.success) return { status };
  return { code: parsed.data.error, serverText: parsed.data.message, status };
}

/** Texts looked up by a code that came from outside: `in` would also find "constructor" */
const textFor = (texts: Record<string, string>, code: string | undefined) =>
  code !== undefined && Object.hasOwn(texts, code) ? texts[code] : undefined;

/**
 * The text for a failure: ours for a code we know, else the API's own words, else what the HTTP
 * status tells.
 */
export function failureText(t: Messages, { code, serverText, status }: Failure): string {
  const known = textFor(t.serverErrors, code) ?? textFor(t.errors, code);
  if (known) return known;
  if (serverText) return serverText;
  if (status === 401) return t.errors.signedOut;
  if (status === 429) return t.errors.tooManyRequests;
  return status ? t.app.httpError({ status }) : t.errors.unknown;
}

/** The text for a progress report: ours for a code we know, else the API's own words */
export const statusText = (t: Messages, { code, label }: Progress): string =>
  textFor(t.status, code) ?? label ?? '';
