import 'dotenv/config';
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { ingestDocument, removeDocument } from './ingest.js';
import { closeVectorStore } from './vector-store.js';
import { runMigrations } from './migrate.js';

const QUEUE_URL = z.url().parse(process.env.INGEST_QUEUE_URL);
const sqs = new SQSClient({});
const s3 = new S3Client({});

// Back off after a failed ReceiveMessage (expired credentials, network) instead of crashing
const RECEIVE_RETRY_DELAY_MS = 5_000;

// Graceful shutdown: finish the current batch, then exit the loop.
// SIGTERM comes from Docker/ECS, SIGINT from Ctrl+C when running locally.
let running = true;
const stop = (signal: NodeJS.Signals) => {
  console.log(`${signal} received, stopping after the current batch`);
  running = false;
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

async function receiveMessages() {
  try {
    const { Messages = [] } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: QUEUE_URL,
        MaxNumberOfMessages: 5,
        WaitTimeSeconds: 20, // long polling
      }),
    );
    return Messages;
  } catch (err) {
    console.error(`ReceiveMessage failed, retrying in ${RECEIVE_RETRY_DELAY_MS / 1000}s:`, err);
    await sleep(RECEIVE_RETRY_DELAY_MS);
    return [];
  }
}

const S3Event = z.object({
  Records: z.array(
    z.object({
      eventName: z.string(),
      s3: z.object({
        bucket: z.object({ name: z.string() }),
        object: z.object({ key: z.string() }),
      }),
    }),
  ),
});

// SQS bodies are raw strings; a malformed one should be skipped, not crash the worker
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function handle(body: string) {
  const parsed = S3Event.safeParse(parseJson(body));
  if (!parsed.success) {
    console.warn('Skip messsages is NOT S3 event');
    return;
  }
  for (const r of parsed.data.Records) {
    const key = decodeURIComponent(r.s3.object.key.replace(/\+/g, ' '));
    if (!key.endsWith('.md')) continue;

    if (r.eventName.startsWith('ObjectRemoved')) {
      await removeDocument(key);
      console.log(JSON.stringify({ source: key, status: 'removed' }));
      continue;
    }

    const obj = await s3.send(new GetObjectCommand({ Bucket: r.s3.bucket.name, Key: key }));
    const text = await obj.Body!.transformToString();
    const [country = '', city = ''] = key.split('/').at(-1)!.replace('.md', '').split('_');
    console.log(JSON.stringify(await ingestDocument(key, text, { country, city })));
  }
}

// The worker may start before the API on a fresh database; ingest_log must exist first
await runMigrations();

while (running) {
  console.log('Start polling');
  const Messages = await receiveMessages();

  for (const m of Messages) {
    try {
      await handle(m.Body!);
      await sqs.send(
        new DeleteMessageCommand({ QueueUrl: QUEUE_URL, ReceiptHandle: m.ReceiptHandle! }),
      );
    } catch (err) {
      console.error('Proceeded fail, SQS will retry later:', err);
    }
  }
}

await closeVectorStore();
