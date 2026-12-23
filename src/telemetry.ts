import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { metrics } from '@opentelemetry/api';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { awaitAllCallbacks } from '@langchain/core/callbacks/promises';
import { settleWithin } from './settle-within.ts';

const COLLECTOR = process.env.OTEL_COLLECTOR_URL ?? 'http://localhost:4318';

// LLM traces → Langfuse (reads LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL)
const spanProcessor = new LangfuseSpanProcessor();
// Metrics → OTel Collector → Prometheus → Grafana, every 15 seconds
const metricReader = new PeriodicExportingMetricReader({
  exporter: new OTLPMetricExporter({ url: `${COLLECTOR}/v1/metrics` }),
  exportIntervalMillis: 15_000,
});

export const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    'service.name': process.env.SERVICE_NAME ?? 'travel-api',
    // Several instances can run at once: without an id they would overwrite each other's counters
    'service.instance.id': randomUUID(),
  }),
  spanProcessors: [spanProcessor],
  metricReaders: [metricReader],
});
sdk.start();

// Flushes buffered spans and metrics. Called by the server's shutdown (see shutdown.ts); a SIGTERM
// handler here would stop Node from exiting on SIGTERM.
export const shutdownTelemetry = async () => sdk.shutdown();

// Lambda sets this. It freezes the process as soon as a response ends, so nothing is sent in the
// background there; elsewhere the exporters send on their own schedule.
const FREEZES_BETWEEN_REQUESTS = process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined;
const FLUSH_LIMIT_MS = 3_000;

/** On Lambda, sends buffered traces and metrics, and `alsoFlush`. Call it before a response ends. */
export async function flushTelemetry(alsoFlush: () => Promise<unknown>): Promise<void> {
  if (!FREEZES_BETWEEN_REQUESTS) return;
  await settleWithin(FLUSH_LIMIT_MS, [
    async () => {
      await awaitAllCallbacks(); // LangChain reports to Langfuse in the background: spans end here
      await spanProcessor.forceFlush();
    },
    () => metricReader.forceFlush(),
    alsoFlush,
  ]);
}

const meter = metrics.getMeter('travel-rag');
export const m = {
  requestDuration: meter.createHistogram('rag_request_duration', {
    unit: 's',
    description: 'Time to answer a chat request, by route and status',
  }),
  timeToFirstToken: meter.createHistogram('rag_time_to_first_token', {
    unit: 's',
    description: 'Time until the first streamed sentence reaches the client',
  }),
  docsRetrieved: meter.createHistogram('rag_docs_retrieved', {
    description: 'Number of chunks kept after grading',
  }),
  topSimilarity: meter.createHistogram('rag_top_similarity', {
    description: 'Similarity score of the best-matching chunk',
  }),
  llmTokens: meter.createCounter('llm_tokens', {
    description: 'LLM tokens by model and direction (input/output)',
  }),
  feedback: meter.createCounter('rag_user_feedback', {
    description: 'Number of 👍/👎 user feedback votes',
  }),
};
