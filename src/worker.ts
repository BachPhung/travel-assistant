import 'dotenv/config';
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { ingestDocument, removeDocument } from './ingest.js';
import { closeVectorStore } from './vector-store.js';
import { runMigrations } from './migrate.js';
import { onShutdown } from './shutdown.js';

const QUEUE_URL = z.url().parse(process.env.INGEST_QUEUE_URL);
const sqs = new SQSClient({});
const s3 = new S3Client({});

// Back off after a failed ReceiveMessage (expired credentials, network) instead of crashing
const RECEIVE_RETRY_DELAY_MS = 5_000;

// Set on shutdown: ends the loop after the current batch and cancels a long poll in progress
let running = true;
const polling = new AbortController();

async function receiveMessages() {
  try {
    const { Messages = [] } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: QUEUE_URL,
        MaxNumberOfMessages: 5,
        WaitTimeSeconds: 20, // long polling
      }),
      { abortSignal: polling.signal },
    );
    return Messages;
  } catch (err) {
    if (polling.signal.aborted) return []; // shutting down, not a failure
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

async function pollLoop() {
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
}

let loop: Promise<void> = Promise.resolve();

// A batch cut off by the shutdown deadline is safe: its messages were not deleted, so SQS
// redelivers them after the visibility timeout, and ingest is idempotent
onShutdown(async () => {
  running = false;
  // End a 20s long poll now instead of waiting it out. Messages SQS was already returning become
  // visible again after the visibility timeout: delayed, not lost.
  polling.abort();
  await loop; // let the batch in progress finish
  await closeVectorStore();
  sqs.destroy(); // close the SDKs' keep-alive sockets
  s3.destroy();
});

// The worker may start before the API on a fresh database; ingest_log must exist first
await runMigrations();
if (running) loop = pollLoop(); // a SIGTERM during migrations has already started the shutdown
await loop;
