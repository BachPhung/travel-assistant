import type { QuotaResult } from './quota.js';

// Everything the API reports for a person to read: what it is doing while an answer is on its way,
// and why a question failed. Each has a code, so that a client can word it in its own language (the
// web app does: web/src/i18n), and the API's own English wording for a client that does not know
// the code. This module has no side effects: importing it starts nothing.

/** What the API is doing, in the order it happens */
const PROGRESS = {
  reading_question: 'Reading your question...',
  searching_guides: 'Searching the travel guides…',
  picking_passages: 'Picking the relevant passages…',
  writing_answer: 'Writing the answer…',
  no_matching_guides: 'No matching guides yet…',
  checking_weather: 'Checking the weather…',
};

export type ProgressCode = keyof typeof PROGRESS;

type Refusal = Exclude<QuotaResult, 'ok'>;

/** Why a question got no answer. Every way the quota refuses needs a text here to compile */
const FAILURES: Record<Refusal | 'timeout' | 'failed', string> = {
  user_limit: "You have reached today's question limit. It resets at 00:00 UTC.",
  global_limit: 'The assistant is busy today. Please try again tomorrow.',
  timeout: 'This is taking too long, please try again',
  failed: 'Something went wrong, please try again',
};

export const PROGRESS_CODES = Object.keys(PROGRESS);
export const FAILURE_CODES = Object.keys(FAILURES);

/** The data of a `status` event */
export const progress = (code: ProgressCode) => ({ code, label: PROGRESS[code] });

/** The data of an `error` event, which ends a stream */
export const streamFailure = (code: 'timeout' | 'failed') => ({ code, message: FAILURES[code] });

/** The body of an HTTP error answer: there the code is the `error` field */
export const refusal = (code: Refusal | 'timeout') => ({ error: code, message: FAILURES[code] });
