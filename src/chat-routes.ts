import type { FastifyInstance } from 'fastify';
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
import { m } from './telemetry.js';
import { addUsage, startChatTrace } from './chat-trace.js';
import { consumeDailyQuestion, secondsUntilUtcMidnight } from './quota.js';
import { env } from './env.js';

const REQUEST_TIMEOUT_MS = env.CHAT_TIMEOUT_MS; // whole graph: rewrite, retrieve, grade, generate, remember

const langfuse = new LangfuseClient();

const ChatBody = z.object({
  threadId: z.string().min(1),
  message: z.string().min(1).max(2000),
});

const isString = (value: unknown): value is string => typeof value === 'string';

const checkpointThreadId = (userId: string, threadId: string) => `${userId}:${threadId}`;

// Checkpoint values are untyped (`any`), so narrow them instead of trusting the shape
function messagesOf(values: unknown): BaseMessage[] {
  if (typeof values !== 'object' || values === null || !('messages' in values)) return [];
  const { messages } = values;
  return Array.isArray(messages)
    ? messages.filter((m): m is BaseMessage => BaseMessage.isInstance(m))
    : [];
}

// Sentence end: punctuation (optionally followed by closing quotes/brackets) then whitespace,
// or a line break. Requiring whitespace keeps "3.5" and "file.md" from splitting.
const SENTENCE_END = /[.!?…]+["')\]]*\s+|\n+/g;

// Splits buffered text into complete sentences and the unfinished remainder
function splitCompleteSentences(text: string): { sentences: string[]; rest: string } {
  const ends = [...text.matchAll(SENTENCE_END)].map((m) => m.index + m[0].length);
  const starts = [0, ...ends];
  return {
    sentences: ends.map((end, i) => text.slice(starts[i], end)),
    rest: text.slice(ends.at(-1) ?? 0),
  };
}

export async function chatRoutes(app: FastifyInstance) {
  const { graph, close: closeGraph } = await buildGraph();

  // app.close() runs this after in-flight requests finish
  app.addHook('onClose', async () => {
    await closeGraph();
    await langfuse.flush(); // queued 👍/👎 scores
  });

  app.post('/chat', async (req, res) => {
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
        answer: last?.text,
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

  app.post('/feedback', async (req, reply) => {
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

    res.hijack();
    res.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });

    // Stop the graph (and its LLM calls) when the client disconnects mid-stream
    const abort = new AbortController();
    res.raw.on('close', () => abort.abort());

    const trace = startChatTrace({ userId, threadId, route: '/chat/stream' });

    try {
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

      const sendText = (text: string) => {
        trace.markFirstToken();
        res.raw.write(`data: ${JSON.stringify({ text })}\n\n`);
      };

      // Buffer tokens and emit one event per complete sentence
      let pending = '';
      let usage: UsageMetadata | undefined;
      let docs: Document[] = [];
      for await (const [mode, payload] of stream) {
        if (mode === 'updates') {
          // An update may also be an OverwriteValue wrapper; only a plain array is the docs list
          const graded = payload.grade?.docs;
          if (Array.isArray(graded)) docs = graded;
          continue;
        }
        const [chunk, meta] = payload;
        if (meta.langgraph_node !== 'generate') continue;
        if (AIMessageChunk.isInstance(chunk) && chunk.usage_metadata) {
          usage = addUsage(usage, chunk.usage_metadata);
        }
        if (!chunk.text) continue;
        const { sentences, rest } = splitCompleteSentences(pending + chunk.text);
        sentences.forEach(sendText);
        pending = rest;
      }
      if (pending) sendText(pending);

      trace.recordAnswer({ docsCount: docs.length, usage });
      trace.finish('ok');
      // Sent last: the frontend needs the trace id to submit 👍/👎 feedback
      res.raw.write(`event: meta\ndata: ${JSON.stringify({ traceId: trace.traceId() })}\n\n`);
      res.raw.write('data: [DONE]\n\n');
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        trace.finish('timeout');
        req.log.warn({ threadId, timeoutMs: REQUEST_TIMEOUT_MS }, 'chat stream timed out');
        res.raw.write(
          `event: error\ndata: ${JSON.stringify({ message: 'This is taking too long, please try again' })}\n\n`,
        );
      } else if (abort.signal.aborted) {
        trace.finish('aborted');
        req.log.info({ threadId }, 'chat stream aborted by client');
      } else {
        trace.finish('error');
        req.log.error({ err, threadId }, 'chat stream failed');
        res.raw.write(
          `event: error\ndata: ${JSON.stringify({ message: 'Something went wrong, please try again' })}\n\n`,
        );
      }
    } finally {
      res.raw.end();
    }
  });

  app.get('/thread/:threadId', async (req) => {
    const { threadId } = z.object({ threadId: z.string() }).parse(req.params);
    const userId = req.userId;
    const snapshot = await graph.getState({
      configurable: { thread_id: checkpointThreadId(userId, threadId) },
    });

    return messagesOf(snapshot.values).map((m) => ({
      role: m.type,
      text: m.text,
    }));
  });
}
