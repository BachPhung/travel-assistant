import { z } from 'zod';
import { getAccessToken } from './auth.ts';
import { readSse, type SseMessage } from './sse.ts';
import { ImageRef } from './image-markers.ts';

// Mirrors the server's SSE contract (src/chat-routes.ts)
const StreamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), label: z.string() }),
  z.object({ type: z.literal('token'), text: z.string() }),
  z.object({ type: z.literal('reset') }), // the text so far came before a tool call: drop it
  z.object({ type: z.literal('images'), images: z.array(ImageRef).max(12) }),
  z.object({
    type: z.literal('done'),
    sources: z.array(z.string()),
    traceId: z.string().optional(), // absent when tracing is off
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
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

// Every error body the API sends carries a user-facing `message` (quota, rate limit, timeout)
const ErrorBody = z.object({ message: z.string() });

/** A failed API call with a message that is safe to show to the user */
export class ApiError extends Error {
  readonly status: number; // declared as a field: parameter properties aren't erasable syntax

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }

  get isSignedOut() {
    return this.status === 401;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new ApiError('Please sign in again.', 401);
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);
  return res;
}

async function errorMessage(res: Response): Promise<string> {
  if (res.status === 401) return 'Please sign in again.';
  const body = ErrorBody.safeParse(await res.json().catch(() => null));
  if (body.success) return body.data.message;
  return res.status === 429
    ? 'Too many requests, please wait a moment and try again.'
    : `Something went wrong (${res.status}). Please try again.`;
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
  if (!res.body) throw new ApiError('The server sent no answer.', res.status);

  let finished = false;
  for await (const sse of readSse(res.body)) {
    const event = toStreamEvent(sse);
    if (!event) continue;
    if (event.type === 'done' || event.type === 'error') finished = true;
    yield event;
  }
  // The connection closed without done/error: a deploy, a crash or a network drop
  if (!finished) throw new ApiError('The connection was lost. Please try again.', 0);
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
