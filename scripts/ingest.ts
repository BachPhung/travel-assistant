import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { closeVectorStore, getVectorStore, EMBED_DIMS } from '../src/vector-store.js';
import { ingestDocument, removeGuidesNotIn } from '../src/ingest.js';
import { mediaStoreFromEnv } from '../src/media.js';
import { runMigrations } from '../src/migrate.js';

const docsDir = 'data/docs';
// No MEDIA_BUCKET locally: resized images are written to data/media
const media = mediaStoreFromEnv();

// Voyage rate limits are per minute, so waiting a full minute resets the window
const RATE_LIMIT_WAIT_MS = 60_000;
const MAX_EMBED_ATTEMPTS = 5;

function isRateLimitError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'status' in err && err.status === 429;
}

/** An image next to the guides, or null when it isn't there */
async function readImage(key: string): Promise<Uint8Array | null> {
  try {
    return await readFile(path.join(docsDir, key));
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
}

// Ingest embeds before it touches the database, so retrying after a 429 is safe
async function ingestWithRetry(file: string, text: string, attempt = 1) {
  const [country = '', city = ''] = file.replace('.md', '').split('_');
  try {
    return await ingestDocument({ source: file, text, extra: { country, city }, readImage, media });
  } catch (err) {
    if (!isRateLimitError(err) || attempt >= MAX_EMBED_ATTEMPTS) throw err;
    console.warn(
      `Voyage rate limit hit, retrying in ${RATE_LIMIT_WAIT_MS / 1000}s (attempt ${attempt}/${MAX_EMBED_ATTEMPTS})`,
    );
    await sleep(RATE_LIMIT_WAIT_MS);
    return ingestWithRetry(file, text, attempt + 1);
  }
}

// The ingest tables (ingest_log, images, guide_images) come from migrations: CI starts from an empty database
await runMigrations();
const store = await getVectorStore();
await store.createHnswIndex({ dimensions: EMBED_DIMS });

const guides = (await readdir(docsDir)).filter((file) => file.endsWith('.md'));
for (const file of guides) {
  const text = await readFile(path.join(docsDir, file), 'utf8');
  const { status, chunks, missing } = await ingestWithRetry(file, text);
  const note = missing.length ? `, missing images: ${missing.join(', ')}` : '';
  console.log(`${file}: ${status}, ${chunks} chunks${note}`);
}

for (const removed of await removeGuidesNotIn(guides)) console.log(`${removed}: removed`);

await closeVectorStore();
