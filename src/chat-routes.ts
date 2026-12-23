import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import {
  BaseMessage,
  HumanMessage,
  AIMessage,
  AIMessageChunk,
  type UsageMetadata,
} from '@langchain/core/messages';
import type { Document } from '@langchain/core/documents';
import { z } from 'zod';
import { buildGraph } from './graph.js';
import { LangfuseClient } from '@langfuse/client';
import { flushTelemetry, m } from './telemetry.js';
import { addUsage, startChatTrace } from './chat-trace.js';
import { consumeDailyQuestion, secondsUntilUtcMidnight } from './quota.js';
import { env } from './env.js';
import { listThreads, touchThread } from './threads.js';
import { allowlistFor, apiAnswerText } from './answer-images.js';
import { ROUND_TAG_PREFIX } from './answer-with-tools.js';

type StreamEvent = 'status' | 'token' | 'reset' | 'images' | 'done' | 'error';

const REQUEST_TIMEOUT_MS = env.CHAT_TIMEOUT_MS; // whole graph: rewrite, retrieve, grade, generate, remember

// Shown while no answer text has arrived yet: what the graph is doing next
const NEXT_STATUS: Record<string, string> = {
  rewrite_query: 'Searching the travel guides…',
  retrieve: 'Picking the relevant passages…',
  grade: 'Writing the answer…',
};

const langfuse = new LangfuseClient();

const ChatBody = z.object({
  threadId: z.string().min(1).max(100),
  message: z.string().min(1).max(2000),
});

const isString = (value: unknown): value is string => typeof value === 'string';

const checkpointThreadId = (userId: string, threadId: string) => `${userId}:${threadId}`;

/** Which model call of the answer step a streamed chunk belongs to (stream metadata is untyped) */
function roundOf(tags: unknown): string {
  const found = Array.isArray(tags)
    ? tags.find((t): t is string => typeof t === 'string' && t.startsWith(ROUND_TAG_PREFIX))
    : undefined;
  return found ?? 'untagged';
}

// Checkpoint values are untyped (`any`), so narrow them instead of trusting the shape
function answerImagesOf(values: unknown): Record<string, unknown> {
  if (typeof values !== 'object' || values === null || !('answerImages' in values)) return {};
  const { answerImages } = values;
  return typeof answerImages === 'object' && answerImages !== null ? { ...answerImages } : {};
}

function messagesOf(values: unknown): BaseMessage[] {
  if (typeof values !== 'object' || values === null || !('messages' in values)) return [];
  const { messages } = values;
  return Array.isArray(messages)
    ? messages.filter((m): m is BaseMessage => BaseMessage.isInstance(m))
    : [];
}

// The sidebar list is bookkeeping: a failure to update it must not stop the answer
async function recordThread(
  log: FastifyBaseLogger,
  userId: string,
  threadId: string,
  question: string,
) {
  try {
    await touchThread(userId, threadId, question);
  } catch (err) {
    log.error({ err, threadId }, 'could not record the thread for the sidebar');
  }
}

const flushAll = () => flushTelemetry(() => langfuse.flush());
// onSend, not the handler's finally: a handler that called send() has already started the response
const flushBeforeSend = { onSend: flushAll };

export async function chatRoutes(app: FastifyInstance) {
  const { graph, close: closeGraph } = await buildGraph();

  // app.close() runs this after in-flight requests finish
  app.addHook('onClose', async () => {
    await closeGraph();
    await langfuse.flush(); // queued 👍/👎 scores
  });

  app.post('/chat', flushBeforeSend, async (req, res) => {
    const { message, threadId } = ChatBody.parse(req.body);
    const userId = req.userId;

    const quota = await consumeDailyQuestion(userId);
    if (quota !== 'ok') {
      return res
        .status(429)
        .header('Retry-After', secondsUntilUtcMidnight())
        .send({
          error: quota,
          message:
            quota === 'user_limit'
              ? "You have reached today's question limit. It resets at 00:00 UTC."
              : 'The assistant is busy today. Please try again tomorrow.',
        });
    }

    await recordThread(req.log, userId, threadId, message);
    const trace = startChatTrace({ userId, threadId, route: '/chat' });

    try {
      const result = await graph.invoke(
        { messages: [new HumanMessage(message)], attempts: 0 },
        {
          configurable: { thread_id: checkpointThreadId(userId, threadId), user_id: userId },
          callbacks: trace.callbacks,
          runName: trace.runName,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );

      const last = result.messages.at(-1);
      trace.recordAnswer({
        docsCount: result.docs.length,
        usage: AIMessage.isInstance(last) ? last.usage_metadata : undefined,
      });
      trace.finish('ok');

      return {
        answer: apiAnswerText(last?.text ?? ''),
        sources: [...new Set(result.docs.map((d): unknown => d.metadata.source).filter(isString))],
        traceId: trace.traceId(), // frontend sends it back when the user clicks 👍/👎
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        trace.finish('timeout');
        req.log.warn({ threadId, timeoutMs: REQUEST_TIMEOUT_MS }, 'chat timed out');
        return res
          .status(504)
          .send({ error: 'timeout', message: 'This is taking too long, please try again' });
      }
      trace.finish('error');
      throw err;
    }
  });

  app.post('/feedback', flushBeforeSend, async (req, reply) => {
    const { traceId, value, comment } = z
      .object({
        traceId: z.string(),
        value: z.union([z.literal(0), z.literal(1)]),
        comment: z.string().max(1000).optional(),
      })
      .parse(req.body);
    langfuse.score.create({ traceId, name: 'user_feedback', value, comment });
    m.feedback.add(1, { value: value ? 'up' : 'down' });
    return reply.status(204).send();
  });

  // Streaming
  app.post('/chat/stream', async (req, res) => {
    const { threadId, message } = ChatBody.parse(req.body);
    const userId = req.userId;

    const quota = await consumeDailyQuestion(userId);
    if (quota !== 'ok') {
      return res
        .status(429)
        .header('Retry-After', secondsUntilUtcMidnight())
        .send({
          error: quota,
          message:
            quota === 'user_limit'
              ? "You have reached today's question limit. It resets at 00:00 UTC."
              : 'The assistant is busy today. Please try again tomorrow.',
        });
    }

    await recordThread(req.log, userId, threadId, message);

    res.hijack();
    res.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });

    const isOpen = () => !res.raw.destroyed && !res.raw.writableEnded;
    const send = (event: StreamEvent, data: unknown) => {
      if (isOpen()) res.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const keepAlive = setInterval(() => isOpen() && res.raw.write(': ping\n\n'), 15_000);

    // Stop the graph (and its LLM calls) when the client disconnects mid-stream
    const abort = new AbortController();
    res.raw.on('close', () => {
      if (!res.raw.writableFinished) abort.abort();
    });

    const trace = startChatTrace({ userId, threadId, route: '/chat/stream' });

    try {
      send('status', { label: 'Reading your question...' });
      const stream = await graph.stream(
        {
          messages: [new HumanMessage(message)],
          attempts: 0,
        },
        {
          configurable: { thread_id: checkpointThreadId(userId, threadId), user_id: userId },
          // 'messages' for answer tokens, 'updates' to read the graded docs for metrics
          streamMode: ['messages', 'updates'],
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
          callbacks: trace.callbacks,
          runName: trace.runName,
        },
      );

      let usage: UsageMetadata | undefined;
      let docs: Document[] = [];
      // The answer step may call tools first: text from such a turn is withdrawn, not kept.
      // Turns are told apart by the round tag answerWithTools puts on each model call.
      let turn: string | undefined;
      let turnHasText = false;
      const toolTurns = new Set<string>();
      for await (const [mode, payload] of stream) {
        if (mode === 'updates') {
          // An update may also be an OverwriteValue wrapper; only a plain array is the docs list
          const graded = payload.grade?.docs;
          if (Array.isArray(graded)) {
            docs = graded;
            // Before the first token: the images the answer may place. A retried search sends it again
            const images = await allowlistFor(graded).catch((err: unknown) => {
              req.log.error({ err }, 'could not load answer images'); // the answer still works, without images
              return [];
            });
            send('images', { images });
          }
          const node = Object.keys(payload)[0];
          const label =
            node === 'grade' && Array.isArray(graded) && graded.length === 0
              ? 'No matching guides yet…'
              : node && NEXT_STATUS[node];
          if (label) {
            send('status', { label });
          }
          continue;
        }
        const [chunk, meta] = payload;
        if (meta.langgraph_node !== 'generate' || chunk.type === 'tool') continue;
        if (AIMessageChunk.isInstance(chunk) && chunk.usage_metadata) {
          usage = addUsage(usage, chunk.usage_metadata);
        }
        const round = roundOf(meta.tags);
        if (round !== turn) {
          turn = round;
          turnHasText = false;
        }
        if (AIMessageChunk.isInstance(chunk) && chunk.tool_call_chunks?.length) {
          if (!toolTurns.has(round)) {
            toolTurns.add(round);
            if (turnHasText) send('reset', {});
            send('status', { label: 'Checking the weather…' });
          }
          continue;
        }
        if (!chunk.text || toolTurns.has(round)) continue;
        turnHasText = true;
        trace.markFirstToken();
        send('token', { text: chunk.text });
      }

      trace.recordAnswer({ docsCount: docs.length, usage });
      trace.finish('ok');
      // Sent last: the frontend shows the sources and needs the trace id for 👍/👎
      const sources = [...new Set(docs.map((d) => String(d.metadata.source)))];
      send('done', { sources, traceId: trace.traceId() });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        trace.finish('timeout');
        req.log.warn({ threadId, timeoutMs: REQUEST_TIMEOUT_MS }, 'chat stream timed out');
        send('error', { message: 'This is taking too long, please try again' });
      } else if (abort.signal.aborted) {
        trace.finish('aborted');
        req.log.info({ threadId }, 'chat stream aborted by client');
      } else {
        trace.finish('error');
        req.log.error({ err, threadId }, 'chat stream failed');
        send('error', { message: 'Something went wrong, please try again' });
      }
    } finally {
      await flushAll();
      clearInterval(keepAlive);
      if (isOpen()) {
        res.raw.end();
      }
    }
  });

  // The sidebar: the user's recent conversations, newest first
  app.get('/threads', async (req) => listThreads(req.userId));

  app.get('/threads/:threadId', async (req) => {
    const { threadId } = z.object({ threadId: z.string().min(1).max(100) }).parse(req.params);
    const userId = req.userId;
    const snapshot = await graph.getState({
      configurable: { thread_id: checkpointThreadId(userId, threadId) },
    });

    const imagesByAnswer = answerImagesOf(snapshot.values);
    return messagesOf(snapshot.values).map((m) =>
      m.type === 'human'
        ? { role: 'user', text: m.text }
        : { role: 'assistant', text: m.text, images: (m.id && imagesByAnswer[m.id]) || [] },
    );
  });
}
