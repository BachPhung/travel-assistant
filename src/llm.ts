import 'dotenv/config';
import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseLanguageModelInput } from '@langchain/core/language_models/base';
import type { Runnable } from '@langchain/core/runnables';
import type { z } from 'zod';
import { weatherTools } from './tools/weather.js';

const ANSWER_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5';
const FAST_MODEL = process.env.ANTHROPIC_FAST_MODEL ?? 'claude-haiku-5-5';
// Not the primary's model: an outage or a bad setting there must not take the backup down too
const BACKUP_MODEL = 'claude-haiku-4-5';

// The internal steps: withStructuredOutput forces a tool call, which thinking does not allow, and
// Haiku 5.5 thinks unless told not to. Do not set a model that cannot turn thinking off (Opus 5.6,
// Sonnet 5.6) as the fast model: it rejects every call.
const NO_THINKING = { type: 'disabled' } as const;

// The SDK timeout covers the wait for response headers, not a long streamed body. One answer call:
// primary 2 attempts × 20s, then backup 2 × 20s = 80s, inside CHAT_TIMEOUT_MS (90s). A model that
// hangs in every step can still run the request out of time; one that fails fast does not.
const MODEL_TIMEOUT = { timeout: 20_000 };

// The prompt keeps answers under 250 words (Vietnamese takes ~3.3 tokens a word); the rest is room
// for thinking, which counts towards the limit
const ANSWER_MAX_TOKENS = 4000;

const primary = new ChatAnthropic({
  model: ANSWER_MODEL,
  // Without it Haiku 5.5 writes its reasoning into the answer ("no date given, so no weather")
  thinking: { type: 'adaptive' },
  outputConfig: { effort: 'low' },
  maxTokens: ANSWER_MAX_TOKENS,
  maxRetries: 1,
  clientOptions: MODEL_TIMEOUT,
});
const backup = new ChatAnthropic({
  model: BACKUP_MODEL,
  maxTokens: ANSWER_MAX_TOKENS,
  maxRetries: 1,
  clientOptions: MODEL_TIMEOUT,
});

// graph.stream() forces every model call to stream, and Anthropic's streamed tool-call JSON
// fails to parse in withStructuredOutput (OUTPUT_PARSING_FAILURE). Passing
// `disableStreaming: true` to the constructor is ignored by @langchain/core 1.2.x, so the
// flag is set as a class field instead.
class NonStreamingChatAnthropic extends ChatAnthropic {
  override disableStreaming = true;
}

// Primary failing after its retries (overloaded, timeout, bad config) → answer with the backup.
// Known limit: if the primary fails mid-stream, /chat/stream has already sent part of its answer
// and the backup's answer follows it. Rare (most failures happen before the first token).
export const llm = primary.withFallbacks([backup]);

// The same pair with the tools bound, for the answer step's tool loop
export const answerLlmWithTools = primary
  .bindTools(weatherTools)
  .withFallbacks([backup.bindTools(weatherTools)]);

// The raw primary model, for code that needs bindTools / withStructuredOutput (no fallback)
export const answerModel = primary;

// Only used for structured output inside the graph; never streamed to the user
const FAST_OPTIONS = {
  maxTokens: 512, // short structured outputs (query, grades, facts)
  maxRetries: 1,
  clientOptions: { timeout: 8_000 }, // they normally take 1-2s; a hung model costs 16s, then the backup runs
};
const fastPrimary = new NonStreamingChatAnthropic({
  model: FAST_MODEL,
  thinking: NO_THINKING,
  ...FAST_OPTIONS,
});
const fastBackup = new NonStreamingChatAnthropic({ model: BACKUP_MODEL, ...FAST_OPTIONS });

/**
 * A fast-model call that returns data matching `schema`. Backed up like the answer: the first graph
 * step runs on it, so without a backup a failing fast model would end every request there.
 */
export const fastStructured = <T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  config: { name: string },
): Runnable<BaseLanguageModelInput, T> =>
  fastPrimary
    .withStructuredOutput<T>(schema, config)
    .withFallbacks([fastBackup.withStructuredOutput<T>(schema, config)]);
