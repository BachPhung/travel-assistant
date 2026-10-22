import { PGVectorStore } from '@langchain/community/vectorstores/pgvector';
import { VoyageEmbeddings } from '@langchain/community/embeddings/voyage';
import { pool } from './db.js';

export const EMBED_DIMS = 1024;

export const embeddings = new VoyageEmbeddings({
  apiKey: process.env.VOYAGE_API_KEY,
  modelName: 'voyage-3.5',
  // One request per document instead of the default 8 chunks/request (free tier is 3 RPM)
  batchSize: 128,
});

let store: PGVectorStore | undefined;

// Closes the shared pg pool. PGVectorStore keeps one pool client checked out, so pool.end()
// alone would wait for it forever; store.end() releases that client first.
export async function closeVectorStore() {
  if (store) {
    await store.end();
  } else {
    await pool.end();
  }
}

export async function getVectorStore() {
  store ??= await PGVectorStore.initialize(embeddings, {
    pool,
    tableName: 'travel_chunks',
    columns: {
      idColumnName: 'id',
      vectorColumnName: 'embeddings',
      contentColumnName: 'content',
      metadataColumnName: 'metadata',
    },
    dimensions: EMBED_DIMS,
    distanceStrategy: 'cosine',
    scoreNormalization: 'similarity',
  });
  return store;
}
