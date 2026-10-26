import 'dotenv/config';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { metrics } from '@opentelemetry/api';
import { LangfuseSpanProcessor } from '@langfuse/otel';

const COLLECTOR = process.env.OTEL_COLLECTOR_URL ?? 'http://localhost:4318';

export const sdk = new NodeSDK({
  resource: resourceFromAttributes({ 'service.name': process.env.SERVICE_NAME ?? 'travel-api' }),
  // LLM traces → Langfuse (reads LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL)
  spanProcessors: [new LangfuseSpanProcessor()],
  // Metrics → OTel Collector → Prometheus → Grafana, every 15 seconds
  metricReaders: [
    new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: `${COLLECTOR}/v1/metrics` }),
      exportIntervalMillis: 15_000,
    }),
  ],
});
sdk.start();

// Flushes buffered spans and metrics. Called by the server's shutdown (see shutdown.ts); a SIGTERM
// handler here would stop Node from exiting on SIGTERM.
export const shutdownTelemetry = async () => sdk.shutdown();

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
  ingested: meter.createCounter('ingest_documents', {
    description: 'Documents processed by the ingest worker, by status',
  }),
};
