// The only place that counts money and daily allowances
// (specs/features/restaurant-curation.md, "Spending"). Pure: it reads the spending record it is given.
import { z } from 'zod';

import type { LedgerEntry, Usage } from './inbox.ts';

export type Settings = {
  readonly monthlyLimitUsd: number;
  readonly dailyPlacesCalls: number;
  readonly dailyVideoMinutes: number;
};

export const DEFAULT_SETTINGS: Settings = {
  monthlyLimitUsd: 8,
  dailyPlacesCalls: 30,
  dailyVideoMinutes: 400,
};

const override = z.coerce.number().positive().optional();
const environmentSchema = z.object({
  RESTAURANT_MONTHLY_LIMIT_USD: override,
  RESTAURANT_DAILY_PLACES_CALLS: override,
  RESTAURANT_DAILY_VIDEO_MINUTES: override,
});

export function readSettings(env: Readonly<Record<string, string | undefined>>): Settings {
  const result = environmentSchema.safeParse(env);
  if (!result.success) {
    throw new Error(
      `Invalid setting, a positive number is needed: ${z.prettifyError(result.error)}`,
    );
  }
  const { data } = result;
  return {
    monthlyLimitUsd: data.RESTAURANT_MONTHLY_LIMIT_USD ?? DEFAULT_SETTINGS.monthlyLimitUsd,
    dailyPlacesCalls: data.RESTAURANT_DAILY_PLACES_CALLS ?? DEFAULT_SETTINGS.dailyPlacesCalls,
    dailyVideoMinutes: data.RESTAURANT_DAILY_VIDEO_MINUTES ?? DEFAULT_SETTINGS.dailyVideoMinutes,
  };
}

// Haiku 5.5, dollars per million tokens; a long prompt is billed at the higher price
const SHORT_PROMPT_TOKENS = 100_000;
const SHORT_PRICES = { input: 0.1, output: 0.5 };
const LONG_PRICES = { input: 0.5, output: 2.5 };
const USD_PER_SEARCH = 0.01;
// Tokens of one turn: its searches add their results to the prompt, and a continuation sends it again
const RESERVED_TOKENS_USD = 0.5;

/** What one request cost. Cache tokens are priced as input */
export function claudeCostUsd(usage: Usage): number {
  const prompt =
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  const prices = prompt > SHORT_PROMPT_TOKENS ? LONG_PRICES : SHORT_PRICES;
  const tokens = prompt * prices.input + usage.output_tokens * prices.output;
  return tokens / 1_000_000 + (usage.server_tool_use?.web_search_requests ?? 0) * USD_PER_SEARCH;
}

export const searchReserveUsd = (maxUses: number) => maxUses * USD_PER_SEARCH + RESERVED_TOKENS_USD;

const sum = (numbers: readonly number[]) => numbers.reduce((total, value) => total + value, 0);

export const turnCostUsd = (usages: readonly Usage[]) => sum(usages.map(claudeCostUsd));

/** A continuation sends the whole turn again, so it is expected to cost up to twice the last request */
export function mayContinueTurn(usages: readonly Usage[], reserveUsd: number): boolean {
  const last = usages.at(-1);
  return turnCostUsd(usages) + (last ? 2 * claudeCostUsd(last) : 0) <= reserveUsd;
}
const utcMonth = (date: Date) => date.toISOString().slice(0, 7);

export function monthSpendUsd(ledger: readonly LedgerEntry[], now: Date): number {
  const month = utcMonth(now);
  return sum(ledger.filter((e) => utcMonth(new Date(e.at)) === month).map((e) => e.usd));
}

export const runCostUsd = (ledger: readonly LedgerEntry[], runId: string) =>
  sum(ledger.filter((entry) => entry.runId === runId).map((entry) => entry.usd));

export function canSpend(
  ledger: readonly LedgerEntry[],
  now: Date,
  reserveUsd: number,
  settings: Settings,
): boolean {
  return monthSpendUsd(ledger, now) + reserveUsd <= settings.monthlyLimitUsd;
}

// Google's quota day starts at midnight Pacific
const pacificDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const pacificDate = (now: Date) => pacificDay.format(now);

export function unitsLeftToday(
  ledger: readonly LedgerEntry[],
  kind: 'places' | 'video',
  now: Date,
  settings: Settings,
): number {
  const today = pacificDate(now);
  const used = ledger.filter((e) => e.kind === kind && pacificDate(new Date(e.at)) === today);
  const limit = kind === 'places' ? settings.dailyPlacesCalls : settings.dailyVideoMinutes;
  return Math.max(0, limit - sum(used.map((e) => e.units)));
}

/** A request to an outside source may be sent twice: room is needed for both before it goes out */
export const MAX_REQUESTS = 2;

// gemini-3.5-flash-lite, dollars per million tokens, read on 2027-01-01. Video is priced as text.
const GEMINI_PRICES = { input: 0.3, output: 2.5 };
/** Set aside for one request that reads a video: about ten times what one has cost so far */
export const VIDEO_REQUEST_RESERVE_USD = 0.05;
export const WARNINGS_RESERVE_USD = 0.05;

export type VideoUsage = {
  readonly totalTokens: number | null;
  readonly inputTokens: number | null;
};

/**
 * What one video read cost, or null when the model did not tell enough to know. Everything
 * that is not input is priced as output, so that thinking is not left out.
 */
export function geminiCostUsd(usage: VideoUsage | null): number | null {
  const { totalTokens, inputTokens } = usage ?? { totalTokens: null, inputTokens: null };
  if (totalTokens === null || inputTokens === null || totalTokens < inputTokens) return null;
  const other = totalTokens - inputTokens;
  return (inputTokens * GEMINI_PRICES.input + other * GEMINI_PRICES.output) / 1_000_000;
}
