import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { getVectorStore, embeddings, EMBED_DIMS } from '../src/vector-store.js';

const docsDir = 'data/docs';
const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 800,
  chunkOverlap: 100,
});

// Voyage rate limits are per minute, so waiting a full minute resets the window
const RATE_LIMIT_WAIT_MS = 60_000;
const MAX_EMBED_ATTEMPTS = 5;

function isRateLimitError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'status' in err && err.status === 429;
}

async function embedWithRetry(texts: string[], attempt = 1): Promise<number[][]> {
  try {
    return await embeddings.embedDocuments(texts);
  } catch (err) {
    if (!isRateLimitError(err) || attempt >= MAX_EMBED_ATTEMPTS) throw err;
    console.warn(
      `Voyage rate limit hit, retrying in ${RATE_LIMIT_WAIT_MS / 1000}s (attempt ${attempt}/${MAX_EMBED_ATTEMPTS})`,
    );
    await sleep(RATE_LIMIT_WAIT_MS);
    return embedWithRetry(texts, attempt + 1);
  }
}

const store = await getVectorStore();
await store.createHnswIndex({ dimensions: EMBED_DIMS });

for (const file of await readdir(docsDir)) {
  if (!file.endsWith('.md')) continue;
  const text = await readFile(path.join(docsDir, file), 'utf8');
  const title = text.match(/^#\s+(.+)$/m)?.[1] ?? file;
  const [country, city] = file.replace('.md', '').split('_');

  // Split chunks
  const chunks = await splitter.createDocuments(
    [text],
    [
      {
        source: file,
        title,
        country,
        city,
      },
    ],
  );

  // Add title to each chunk
  for (const c of chunks) {
    c.pageContent = `[${title}]\n${c.pageContent}`;
  }

  // Embed before deleting, so a failed embedding never leaves the document missing
  const vectors = await embedWithRetry(chunks.map((c) => c.pageContent));

  // Replace existing chunks for this document
  await store.delete({ filter: { source: file } });
  await store.addVectors(vectors, chunks);

  console.log(`${file}: ${chunks.length} chunks`);
}

// store.end() releases the client PGVectorStore holds, then closes the pool;
// pool.end() alone would wait forever for that client.
await store.end();
