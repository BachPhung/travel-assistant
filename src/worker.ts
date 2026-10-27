import 'dotenv/config';
import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { S3Client, GetObjectCommand, NoSuchKey } from '@aws-sdk/client-s3';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { closeVectorStore } from './vector-store.js';
import { runMigrations } from './migrate.js';
import { onShutdown } from './shutdown.js';
import { handleS3Message } from './s3-events.ts';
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

async function pollLoop() {
  while (running) {
    console.log('Start polling');
    const Messages = await receiveMessages();

    for (const m of Messages) {
      try {
        await handleS3Message(m.Body!, readObject, media);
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
