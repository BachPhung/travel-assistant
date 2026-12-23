import { PGVectorStore } from '@langchain/community/vectorstores/pgvector';
import { VoyageEmbeddings } from '@langchain/community/embeddings/voyage';
import { pool } from './db.js';

export const EMBED_DIMS = 1024;
export const CHUNKS_TABLE = 'travel_chunks';

export const embeddings = new VoyageEmbeddings({
  apiKey: process.env.VOYAGE_API_KEY,
  modelName: 'voyage-3.5',
  // One request per document instead of the default 8 chunks/request (free tier is 3 RPM)
  batchSize: 128,
});

let store: PGVectorStore | undefined;

// Closes the shared pg pool, through the store when it is in use
export async function closeVectorStore() {
  if (store) {
    await store.end();
  } else {
    await pool.end();
  }
}

export async function getVectorStore() {
  if (store) return store;
  // Not PGVectorStore.initialize(): it also checks a client out of the pool and holds it unused.
  // The pool does not watch a checked-out client, so when the database drops that connection
  // (it suspends when idle) the error would end the process.
  const created = new PGVectorStore(embeddings, {
    pool,
    tableName: CHUNKS_TABLE,
    columns: {
      idColumnName: 'id',
      vectorColumnName: 'embeddings',
      contentColumnName: 'content',
      metadataColumnName: 'metadata',
    },
    distanceStrategy: 'cosine',
    scoreNormalization: 'similarity',
  });
  await created.ensureTableInDatabase(EMBED_DIMS);
  store = created;
  return store;
}
