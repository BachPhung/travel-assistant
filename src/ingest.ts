import { Document } from '@langchain/core/documents';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { pool } from './db.ts';
import { embeddings, getVectorStore } from './vector-store.ts';
import { ImageRejected, MEDIA_VERSION, processImage, type MediaStore } from './media.ts';
import {
  extractImageRefs,
  ingestHash,
  replaceRefs,
  sha256,
  type ImageRefInMd,
} from './image-refs.ts';
import { commitGuide, findBySha, forgetGuideImages, saveImage, type GuideImage } from './images.ts';

const LOCK_NS = 7340219; // advisory lock namespace for ingest

/** Two messages for the same guide (two workers, or a guide and its image) run one after the other */
async function withSourceLock<T>(source: string, fn: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1, hashtext($2))', [LOCK_NS, source]);
    try {
      return await fn();
    } finally {
      await client.query('SELECT pg_advisory_unlock($1, hashtext($2))', [LOCK_NS, source]);
    }
  } finally {
    client.release();
  }
}

type IngestInput = {
  source: string;
  text: string;
  extra?: Record<string, string>;
  readImage: (key: string) => Promise<Uint8Array | null>; // null = not there
  media: MediaStore;
};

export type IngestResult = {
  source: string;
  status: 'unchanged' | 'ingested';
  chunks: number;
  /** Image keys the guide references that are not in the docs store (or were rejected) */
  missing: string[];
};

type ImageFile = { key: string; bytes: Uint8Array | null; sha256: string | null };

const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 800, chunkOverlap: 100 });

export async function ingestDocument(input: IngestInput): Promise<IngestResult> {
  const result = await withSourceLock(input.source, () => ingestLocked(input));
  // An image uploaded while we held the lock found no guide waiting for it (image_keys is
  // written last). Look once more: if it is there now the hash differs, otherwise it's a no-op.
  if (result.missing.length === 0) return result;
  return withSourceLock(input.source, () => ingestLocked(input));
}

async function ingestLocked({
  source,
  text,
  extra = {},
  readImage,
  media,
}: IngestInput): Promise<IngestResult> {
  // 1. Which images, and the hash of their bytes
  const refs = extractImageRefs(source, text);
  const keys = [...new Set(refs.flatMap((r) => (r.key ? [r.key] : [])))];
  const files = await Promise.all(keys.map(async (key) => withSha(key, await readImage(key))));

  // 2. Unchanged? Checked before any sharp, S3 or Voyage work
  const hash = ingestHash(
    text,
    files.map(({ key, sha256 }) => ({ key, sha256 })),
    MEDIA_VERSION,
  );
  if ((await loggedHash(source)) === hash)
    return { source, status: 'unchanged', chunks: 0, missing: [] };

  // 3. An id for each image: known bytes are reused, new ones are resized and uploaded
  const idByKey = await ensureImages(files, media, source);

  // 4. Text with markers → chunks → embed, BEFORE touching the DB
  const body = replaceRefs(source, text, (key) => idByKey.get(key));
  const chunks = await toChunks(source, body, extra);
  const vectors = chunks.length
    ? await embeddings.embedDocuments(chunks.map((c) => c.pageContent))
    : [];

  // 5. Swap chunks, then guide_images + ingest_log LAST (the commit marker)
  const store = await getVectorStore();
  await store.delete({ filter: { source } });
  if (chunks.length) await store.addVectors(vectors, chunks);
  await commitGuide(source, guideImages(refs, idByKey), {
    hash,
    chunks: chunks.length,
    imageKeys: keys,
  });

  return {
    source,
    status: 'ingested',
    chunks: chunks.length,
    missing: keys.filter((k) => !idByKey.has(k)),
  };
}

const withSha = (key: string, bytes: Uint8Array | null): ImageFile => ({
  key,
  bytes,
  sha256: bytes ? sha256(bytes) : null,
});

async function loggedHash(source: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ hash: string }>(
    'SELECT hash FROM public.ingest_log WHERE source = $1',
    [source],
  );
  return rows.at(0)?.hash;
}

/** key → image id, for the files that exist and can be used. One image at a time: sharp is memory-heavy */
async function ensureImages(files: ImageFile[], media: MediaStore, source: string) {
  const idByKey = new Map<string, number>();
  for (const file of files) {
    if (!file.bytes || !file.sha256) {
      console.warn(JSON.stringify({ source, image: file.key, status: 'missing' }));
      continue;
    }
    try {
      idByKey.set(file.key, await ensureImage(file.sha256, file.bytes, media));
    } catch (err) {
      if (!(err instanceof ImageRejected)) throw err; // S3 or DB failure: let SQS retry
      console.warn(
        JSON.stringify({ source, image: file.key, status: 'rejected', reason: err.message }),
      );
    }
  }
  return idByKey;
}

/** Known bytes at the current encoder: reuse the id. Otherwise encode, upload, then record */
async function ensureImage(sha: string, bytes: Uint8Array, media: MediaStore): Promise<number> {
  const known = await findBySha(sha);
  if (known?.mediaVersion === MEDIA_VERSION) return known.id;
  const variants = await processImage(sha, bytes);
  // Uploaded before the row is written: an id never points at variants that aren't there
  for (const v of variants) await media.put(v.key, v.body);
  const largest = variants.at(-1);
  if (!largest) throw new Error(`no variants for image ${sha}`);
  return saveImage({
    sha256: sha,
    mediaVersion: MEDIA_VERSION,
    width: largest.width,
    height: largest.height,
  });
}

async function toChunks(source: string, body: string, extra: Record<string, string>) {
  // Get heading H1 as title, otherwise fallback to source.
  const title = body.match(/^#\s+(.+)$/m)?.[1] ?? source;
  const rawChunks = await splitter.createDocuments([body], [{ source, title, ...extra }]);
  // Prefix each chunk with its title so it keeps its context (which city) when retrieved alone
  return rawChunks.map((c) => new Document({ ...c, pageContent: `[${title}]\n${c.pageContent}` }));
}

/** One row per image: the same photo referenced twice keeps its first alt text */
function guideImages(refs: ImageRefInMd[], idByKey: Map<string, number>): GuideImage[] {
  const byId = new Map<number, GuideImage>();
  for (const { key, alt } of refs) {
    const imageId = key ? idByKey.get(key) : undefined;
    if (key && imageId && !byId.has(imageId)) byId.set(imageId, { imageId, refKey: key, alt });
  }
  return [...byId.values()];
}

export async function removeDocument(source: string) {
  await withSourceLock(source, async () => {
    const store = await getVectorStore();
    await store.delete({ filter: { source } });
    await forgetGuideImages(source);
    await pool.query(`DELETE from public.ingest_log WHERE source = $1`, [source]);
  });
}
