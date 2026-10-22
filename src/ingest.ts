import { createHash } from 'node:crypto';
import { Document } from '@langchain/core/documents';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { pool } from './db.ts';
import { getVectorStore } from './vector-store.ts';

const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 800, chunkOverlap: 100 });

export async function ingestDocument(
  source: string,
  text: string,
  extra: Record<string, string> = {},
) {
  const hash = createHash('sha256').update(text).digest('hex');
  const { rows } = await pool.query<{ hash: string }>(
    `SELECT hash from public.ingest_log WHERE source = $1`,
    [source],
  );
  if (rows.at(0)?.hash === hash) {
    return {
      source,
      status: 'unchanged',
      chunks: 0,
    };
  }

  // Get heading H1 as title, otherwise fallback to source.
  const title = text.match(/^#\s+(.+)$/m)?.[1] ?? source;
  const rawChunks = await splitter.createDocuments([text], [{ source, title, ...extra }]);
  // Prefix each chunk with its title so it keeps its context (which city) when retrieved alone
  const chunks = rawChunks.map(
    (c) => new Document({ ...c, pageContent: `[${title}]\n${c.pageContent}` }),
  );

  const store = await getVectorStore();
  // remove old version
  await store.delete({ filter: { source } });
  await store.addDocuments(chunks);
  await pool.query(
    `INSERT INTO ingest_log (
        source, 
        hash, 
        chunks, 
        ingested_at
    ) VALUES ($1, $2, $3, now())
     ON CONFLICT (source) 
        DO UPDATE SET 
            hash = EXCLUDED.hash, 
            chunks = EXCLUDED.chunks, 
            ingested_at = now()`,
    [source, hash, chunks.length],
  );
  return { source, status: 'ingested', chunks: chunks.length };
}

export async function removeDocument(source: string) {
  const store = await getVectorStore();
  await store.delete({ filter: { source } });
  await pool.query(`DELETE from public.ingest_log WHERE source = $1`, [source]);
}
