import { z } from 'zod';
import { getAccessToken } from './auth.ts';
import { readSse, type SseMessage } from './sse.ts';
import { ImageRef } from './image-markers.ts';
import { failed, failureOf, type Failure } from './i18n/failure-text.ts';

// Mirrors the server's SSE contract (src/chat-routes.ts). `code` names a status or an error so that
// it can be told in the visitor's language; it is optional, and any string: an event that failed
// this check would be dropped, and a dropped error shows as a lost connection
const StreamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), label: z.string(), code: z.string().optional() }),
  z.object({ type: z.literal('token'), text: z.string() }),
  z.object({ type: z.literal('reset') }), // the text so far came before a tool call: drop it
  z.object({ type: z.literal('images'), images: z.array(ImageRef).max(12) }),
  z.object({
    type: z.literal('done'),
    sources: z.array(z.string()),
    traceId: z.string().optional(), // absent when tracing is off
  }),
  z.object({ type: z.literal('error'), message: z.string(), code: z.string().optional() }),
]);

export type StreamEvent = z.infer<typeof StreamEvent>;

const HistoryMessage = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  // A bad images field loses that answer's pictures, not the whole conversation
  images: z.array(ImageRef).max(2).optional().catch(undefined),
});
export type HistoryMessage = z.infer<typeof HistoryMessage>;

const ThreadSummary = z.object({ threadId: z.string(), title: z.string(), updatedAt: z.string() });
export type ThreadSummary = z.infer<typeof ThreadSummary>;

/** A failed API call; `failure` is what to tell the user about it, in whatever language they read */
export class ApiError extends Error {
  readonly failure: Failure; // declared as a field: parameter properties aren't erasable syntax

  constructor(failure: Failure) {
    super(failure.code ?? failure.serverText ?? `HTTP ${failure.status}`);
    this.name = 'ApiError';
    this.failure = failure;
  }

  get isSignedOut() {
    return this.failure.status === 401;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new ApiError(failed('signedOut', 401));
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
  if (!res.ok) throw new ApiError(failureOf(res.status, await res.json().catch(() => null)));
  return res;
}

/** Streams one answer; aborting `signal` stops the server's graph too */
export async function* streamChat(
  threadId: string,
  message: string,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const res = await request('/chat/stream', {
    method: 'POST',
    body: JSON.stringify({ threadId, message }),
    signal,
  });
  if (!res.body) throw new ApiError(failed('noAnswer', res.status));

  let finished = false;
  for await (const sse of readSse(res.body)) {
    const event = toStreamEvent(sse);
    if (!event) continue;
    if (event.type === 'done' || event.type === 'error') finished = true;
    yield event;
  }
  // The connection closed without done/error: a deploy, a crash or a network drop
  if (!finished) throw new ApiError(failed('connectionLost'));
}

export async function loadHistory(threadId: string): Promise<HistoryMessage[]> {
  const res = await request(`/threads/${encodeURIComponent(threadId)}`);
  return z.array(HistoryMessage).parse(await res.json());
}

/** The user's recent conversations, newest first */
export async function listThreads(): Promise<ThreadSummary[]> {
  const res = await request('/threads');
  return z.array(ThreadSummary).parse(await res.json());
}

export async function sendFeedback(traceId: string, value: 0 | 1): Promise<void> {
  await request('/feedback', { method: 'POST', body: JSON.stringify({ traceId, value }) });
}

// Unknown or malformed events are skipped: a newer server may send types this build doesn't know
function toStreamEvent(sse: SseMessage): StreamEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(sse.data);
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;
  const parsed = StreamEvent.safeParse({ ...payload, type: sse.event }); // the event name wins
  return parsed.success ? parsed.data : null;
}
