import type { FastifyInstance } from 'fastify';
import { BaseMessage, HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { buildGraph } from './graph.js';

const ChatBody = z.object({
  userId: z.string().min(1),
  threadId: z.string().min(1),
  message: z.string().min(1).max(2000),
});

const isString = (value: unknown): value is string => typeof value === 'string';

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
  const graph = await buildGraph();

  app.post('/chat', async (req) => {
    const { message, threadId, userId } = ChatBody.parse(req.body);
    const result = await graph.invoke(
      { messages: [new HumanMessage(message)], attempts: 0 },
      {
        configurable: { thread_id: threadId, user_id: userId },
      },
    );
    return {
      answer: result.messages.at(-1)?.text,
      sources: [...new Set(result.docs.map((d): unknown => d.metadata.source).filter(isString))],
    };
  });

  // Streaming
  app.post('/chat/stream', async (req, res) => {
    const { userId, threadId, message } = ChatBody.parse(req.body);
    res.hijack();
    res.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });

    // Stop the graph (and its LLM calls) when the client disconnects mid-stream
    const abort = new AbortController();
    res.raw.on('close', () => abort.abort());

    try {
      const stream = await graph.stream(
        {
          messages: [new HumanMessage(message)],
          attempts: 0,
        },
        {
          configurable: { thread_id: threadId, user_id: userId },
          streamMode: 'messages',
          signal: abort.signal,
        },
      );

      const sendText = (text: string) => res.raw.write(`data: ${JSON.stringify({ text })}\n\n`);

      // Buffer tokens and emit one event per complete sentence
      let pending = '';
      for await (const [chunk, meta] of stream) {
        if (meta.langgraph_node !== 'generate' || !chunk.text) continue;
        const { sentences, rest } = splitCompleteSentences(pending + chunk.text);
        sentences.forEach(sendText);
        pending = rest;
      }
      if (pending) sendText(pending);
      res.raw.write('data: [DONE]\n\n');
    } catch (err) {
      if (abort.signal.aborted) {
        req.log.info({ threadId }, 'chat stream aborted by client');
      } else {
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
    const snapshot = await graph.getState({ configurable: { thread_id: threadId } });

    return messagesOf(snapshot.values).map((m) => ({
      role: m.type,
      text: m.text,
    }));
  });
}
