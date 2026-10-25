import { CallbackHandler } from '@langfuse/langchain';
import type { UsageMetadata } from '@langchain/core/messages';
import { m } from './telemetry.js';

export type ChatRoute = '/chat' | '/chat/stream';
export type ChatStatus = 'ok' | 'error' | 'aborted' | 'timeout';

const RUN_NAMES: Record<ChatRoute, string> = {
  '/chat': 'travel-chat',
  '/chat/stream': 'travel-chat-stream',
};

const TAGS: Record<ChatRoute, string[]> = {
  '/chat': ['chat'],
  '/chat/stream': ['chat', 'stream'],
};

const secondsSince = (start: number) => (performance.now() - start) / 1000;

/**
 * Tracing (Langfuse) and metrics (OTel) for one chat request, shared by /chat and /chat/stream.
 * Pass `callbacks` and `runName` to the graph call, then call `finish()` exactly once.
 */
export function startChatTrace(input: { userId: string; threadId: string; route: ChatRoute }) {
  const { userId, threadId, route } = input;
  const started = performance.now();
  const handler = new CallbackHandler({ userId, sessionId: threadId, tags: TAGS[route] });
  let firstTokenRecorded = false;
  let finished = false;

  return {
    callbacks: [handler],
    runName: RUN_NAMES[route],

    /** Langfuse trace id; the client sends it back with 👍/👎 feedback */
    traceId: () => handler.last_trace_id,

    /** Call when the first visible text is sent; later calls are ignored */
    markFirstToken() {
      if (firstTokenRecorded) return;
      firstTokenRecorded = true;
      m.timeToFirstToken.record(secondsSince(started), { route });
    },

    recordAnswer(answer: { docsCount: number; usage?: UsageMetadata }) {
      m.docsRetrieved.record(answer.docsCount, { route });
      m.llmTokens.add(answer.usage?.input_tokens ?? 0, { model: 'main', direction: 'input' });
      m.llmTokens.add(answer.usage?.output_tokens ?? 0, { model: 'main', direction: 'output' });
    },

    /** Records the request duration; only the first call counts, so a later catch can't double-record */
    finish(status: ChatStatus) {
      if (finished) return;
      finished = true;
      m.requestDuration.record(secondsSince(started), { route, status });
    },
  };
}

/**
 * Sums partial usage reported across streamed chunks. Anthropic reports input tokens on the
 * first chunk and output tokens mostly on the last, so the sum matches the call's usage
 * (output may be over by the few tokens the first chunk also reports).
 */
export function addUsage(total: UsageMetadata | undefined, part: UsageMetadata): UsageMetadata {
  return {
    input_tokens: (total?.input_tokens ?? 0) + part.input_tokens,
    output_tokens: (total?.output_tokens ?? 0) + part.output_tokens,
    total_tokens: (total?.total_tokens ?? 0) + part.total_tokens,
  };
}
