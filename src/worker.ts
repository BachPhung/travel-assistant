import 'dotenv/config';
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { S3Client, GetObjectCommand, NoSuchKey } from '@aws-sdk/client-s3';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { ingestDocument, removeDocument } from './ingest.js';
import { closeVectorStore } from './vector-store.js';
import { runMigrations } from './migrate.js';
import { onShutdown } from './shutdown.js';
import { classifyKey } from './image-refs.ts';
import { sourcesReferencing } from './images.ts';
import { mediaStoreFromEnv } from './media.ts';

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

// Fails at startup in production without MEDIA_BUCKET: deploy the infra of this lesson first
const media = mediaStoreFromEnv();

/** The object's bytes, or null when it isn't in the bucket */
async function readObject(bucket: string, key: string): Promise<Uint8Array | null> {
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return (await obj.Body?.transformToByteArray()) ?? null;
  } catch (err) {
    if (err instanceof NoSuchKey) return null; // deleted: not an error
    throw err; // permissions, network: let SQS retry
  }
}

async function readText(bucket: string, key: string): Promise<string | null> {
  const bytes = await readObject(bucket, key);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

/** Everything ingestDocument needs for one guide: country/city from "country_city.md" */
function guideInput(bucket: string, source: string, text: string) {
  const [country = '', city = ''] = (source.split('/').at(-1) ?? '')
    .replace(/\.md$/, '')
    .split('_');
  return {
    source,
    text,
    extra: { country, city },
    readImage: (key: string) => readObject(bucket, key),
    media,
  };
}

const log = (result: unknown) => console.log(JSON.stringify(result));

async function handle(body: string) {
  const parsed = S3Event.safeParse(parseJson(body));
  if (!parsed.success) {
    console.warn('Skip messsages is NOT S3 event');
    return;
  }
  for (const r of parsed.data.Records) {
    const key = decodeURIComponent(r.s3.object.key.replace(/\+/g, ' '));
    const bucket = r.s3.bucket.name;
    const kind = classifyKey(key);

    if (kind === 'image') {
      for (const source of await sourcesReferencing(key)) {
        const text = await readText(bucket, source);
        if (text !== null) log(await ingestDocument(guideInput(bucket, source, text)));
      }
      continue;
    }
    if (r.eventName.startsWith('ObjectRemoved')) {
      await removeDocument(key);
      continue;
    }
    const text = await readText(bucket, key);
    if (text !== null) log(await ingestDocument(guideInput(bucket, key, text)));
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
