import 'dotenv/config';
import { ChatAnthropic } from '@langchain/anthropic';
import { weatherTools } from './tools/weather.js';

const ANSWER_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5';
const FAST_MODEL = process.env.ANTHROPIC_FAST_MODEL ?? 'claude-haiku-4-5';
const BACKUP_MODEL = 'claude-haiku-4-5';

// The SDK timeout covers the wait for response headers, not a long streamed body. Budget: primary
// 2 attempts × 20s, then backup 2 × 20s = 80s, inside CHAT_TIMEOUT_MS (90s), so a hung primary
// still leaves time for the backup to answer.
const MODEL_TIMEOUT = { timeout: 20_000 };

// The prompt keeps answers under 250 words; Vietnamese takes ~3.3 tokens a word, so 2000 leaves room
const ANSWER_MAX_TOKENS = 2000;

const primary = new ChatAnthropic({
  model: ANSWER_MODEL,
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
export const fastLlm = new NonStreamingChatAnthropic({
  model: FAST_MODEL,
  temperature: 0,
  maxTokens: 512, // short structured outputs (query, grades, facts)
  maxRetries: 1,
  clientOptions: MODEL_TIMEOUT, // up to 40s per step, so one slow step cannot use the whole request
});
