import { mock } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import Fastify from 'fastify';
import type { BaseMessage } from '@langchain/core/messages';
import { Document } from '@langchain/core/documents';
import { errorHandler } from '../../error-handler.ts';
import { stripImageMarkers } from '../../image-refs.ts';

export type GraphInput = { messages: BaseMessage[]; attempts: number };
export type GraphConfig = {
  configurable: { thread_id: string; user_id?: string };
  signal?: AbortSignal;
  streamMode?: string[];
};
export type StreamPart = [string, unknown];

export const TRACE_ID = 'trace-1';
export const SECONDS_TO_MIDNIGHT = 3600;
// Short, so a test can let a request run out of time; still far above a faked answer's duration
export const CHAT_TIMEOUT_MS = 1000;

const instrument = () => ({
  record: mock.fn((_value: number, _attributes?: Record<string, string>) => undefined),
  add: mock.fn((_value: number, _attributes?: Record<string, string>) => undefined),
});

export const fakes = {
  graph: {
    invoke: mock.fn(
      (
        _input: GraphInput,
        _config: GraphConfig,
      ): Promise<{ messages: unknown[]; docs: unknown[] }> =>
        Promise.resolve({ messages: [], docs: [] }),
    ),
    stream: mock.fn(
      (_input: GraphInput, _config: GraphConfig): Promise<AsyncIterable<StreamPart>> =>
        Promise.resolve(streamOf([])),
    ),
    getState: mock.fn((_config: GraphConfig): Promise<{ values: unknown }> =>
      Promise.resolve({ values: {} }),
    ),
  },
  closeGraph: mock.fn(() => Promise.resolve()),
  consumeDailyQuestion: mock.fn((_userId: string): Promise<string> => Promise.resolve('ok')),
  secondsUntilUtcMidnight: mock.fn(() => SECONDS_TO_MIDNIGHT),
  touchThread: mock.fn((_userId: string, _threadId: string, _question: string): Promise<void> =>
    Promise.resolve(),
  ),
  listThreads: mock.fn((_userId: string): Promise<unknown[]> => Promise.resolve([])),
  allowlistFor: mock.fn((_docs: Document[]): Promise<unknown[]> => Promise.resolve([])),
  scoreCreate: mock.fn((_score: Record<string, unknown>) => undefined),
  langfuseFlush: mock.fn(() => Promise.resolve()),
  flushTelemetry: mock.fn((alsoFlush: () => Promise<unknown>): Promise<unknown> => alsoFlush()),
  metrics: {
    requestDuration: instrument(),
    timeToFirstToken: instrument(),
    docsRetrieved: instrument(),
    topSimilarity: instrument(),
    llmTokens: instrument(),
    feedback: instrument(),
  },
};

class FakeLangfuseClient {
  score = { create: fakes.scoreCreate };
  flush = fakes.langfuseFlush;
}

class FakeCallbackHandler {
  last_trace_id = TRACE_ID;
}

mock.module('../../graph.ts', {
  namedExports: {
    buildGraph: () => Promise.resolve({ graph: fakes.graph, close: fakes.closeGraph }),
  },
});
mock.module('../../quota.ts', {
  namedExports: {
    consumeDailyQuestion: fakes.consumeDailyQuestion,
    secondsUntilUtcMidnight: fakes.secondsUntilUtcMidnight,
  },
});
mock.module('../../threads.ts', {
  namedExports: { touchThread: fakes.touchThread, listThreads: fakes.listThreads },
});
mock.module('../../answer-images.ts', {
  namedExports: { allowlistFor: fakes.allowlistFor, apiAnswerText: stripImageMarkers },
});
// The real module imports the LLM clients; only its round tag matters here
mock.module('../../answer-with-tools.ts', {
  namedExports: { ROUND_TAG_PREFIX: 'answer_round:' },
});
mock.module('../../env.ts', { namedExports: { env: { CHAT_TIMEOUT_MS } } });
mock.module('../../telemetry.ts', {
  namedExports: {
    m: fakes.metrics,
    flushTelemetry: fakes.flushTelemetry,
    shutdownTelemetry: () => Promise.resolve(),
  },
});
mock.module('@langfuse/client', { namedExports: { LangfuseClient: FakeLangfuseClient } });
mock.module('@langfuse/langchain', { namedExports: { CallbackHandler: FakeCallbackHandler } });

const allFakeFns = [
  fakes.graph.invoke,
  fakes.graph.stream,
  fakes.graph.getState,
  fakes.closeGraph,
  fakes.consumeDailyQuestion,
  fakes.secondsUntilUtcMidnight,
  fakes.touchThread,
  fakes.listThreads,
  fakes.allowlistFor,
  fakes.scoreCreate,
  fakes.langfuseFlush,
  fakes.flushTelemetry,
  ...Object.values(fakes.metrics).flatMap((i) => [i.record, i.add]),
];

/** Default fakes and no recorded calls, for the start of each test */
export function resetFakes() {
  for (const fn of allFakeFns) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
}

/** The chat routes on a bare app: the real error handler, the account taken from `x-test-user` */
export async function buildApp() {
  const { chatRoutes } = await import('../../chat-routes.ts');
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.decorateRequest('userId', '');
  app.addHook('preHandler', (req, _reply, done) => {
    const user = req.headers['x-test-user'];
    req.userId = typeof user === 'string' ? user : 'user-a';
    done();
  });
  await app.register(chatRoutes);
  await app.ready();
  return app;
}

export async function* streamOf(parts: StreamPart[], failure?: Error) {
  for (const part of parts) {
    await setImmediate();
    yield part;
  }
  if (failure) throw failure;
}

export const guide = (source: unknown, pageContent = 'A passage.') =>
  new Document({ pageContent, metadata: { source } });

/** Never settles on its own: rejects with the abort reason once the request's signal fires */
export const untilAborted = (config: GraphConfig) =>
  new Promise<never>((_resolve, reject) => {
    const { signal } = config;
    assert.ok(signal);
    // AbortSignal.timeout does not keep the process alive by itself
    const keepAlive = setInterval(() => undefined, CHAT_TIMEOUT_MS);
    signal.addEventListener(
      'abort',
      () => {
        clearInterval(keepAlive);
        reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)));
      },
      { once: true },
    );
  });

export const timeoutError = () => new DOMException('signal timed out', 'TimeoutError');

/** Server-sent events as [event, data] pairs; comment lines are left out */
export function parseSse(body: string): StreamPart[] {
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('event: '))
    .map((block) => {
      const [eventLine = '', dataLine = ''] = block.split('\n');
      const data: unknown = JSON.parse(dataLine.replace(/^data: /, ''));
      return [eventLine.replace(/^event: /, ''), data];
    });
}

/** How each request finished, as recorded on the request duration metric, e.g. ['ok'] */
export const finishedStatuses = () =>
  fakes.metrics.requestDuration.record.mock.calls.map((c) => c.arguments[1]?.status);
