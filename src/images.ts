import { pool } from './db.ts';

export type KnownImage = { id: number; mediaVersion: string; width: number; height: number };
export type GuideImage = { imageId: number; refKey: string; alt: string };

/** What the browser needs: id to match markers, hash + version to build the URL */
export type ImageInfo = {
  id: number;
  hash: string;
  version: string;
  alt: string;
  width: number;
  height: number;
};

export async function findBySha(sha256: string): Promise<KnownImage | undefined> {
  const { rows } = await pool.query<KnownImage>(
    `
        SELECT
            id,
            media_version AS "mediaVersion",
            width,
            height
        FROM public.images
        WHERE sha256 = $1
    `,
    [sha256],
  );
  return rows.pop();
}

/** The id for these bytes: a new row, or the existing one with its variants' version updated */
export async function saveImage(img: {
  sha256: string;
  mediaVersion: string;
  width: number;
  height: number;
}) {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO images (sha256, media_version, width, height) VALUES ($1, $2, $3, $4)
     ON CONFLICT (sha256) DO UPDATE SET media_version = EXCLUDED.media_version,
       width = EXCLUDED.width, height = EXCLUDED.height
     RETURNING id::int`,
    [img.sha256, img.mediaVersion, img.width, img.height],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('saveImage returned no id');
  return id;
}

/** One transaction, written LAST in an ingest: the guide's images, then its ingest_log row */
export async function commitGuide(
  source: string,
  images: GuideImage[],
  log: { hash: string; chunks: number; imageKeys: string[] },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM guide_images WHERE source = $1', [source]);
    await client.query(
      `INSERT INTO guide_images (source, image_id, ref_key, alt)
       SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::text[])`,
      [source, images.map((i) => i.imageId), images.map((i) => i.refKey), images.map((i) => i.alt)],
    );
    await client.query(
      `INSERT INTO ingest_log (source, hash, chunks, image_keys, ingested_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (source) DO UPDATE SET hash = EXCLUDED.hash, chunks = EXCLUDED.chunks,
         image_keys = EXCLUDED.image_keys, ingested_at = now()`,
      [source, log.hash, log.chunks, log.imageKeys],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function forgetGuideImages(source: string) {
  await pool.query('DELETE FROM guide_images WHERE source = $1', [source]);
}

export async function sourcesReferencing(key: string): Promise<string[]> {
  const { rows } = await pool.query<{ source: string }>(
    'SELECT source FROM ingest_log WHERE image_keys @> ARRAY[$1]::text[]',
    [key],
  );
  return rows.map((r) => r.source);
}

export async function findImages(ids: number[]): Promise<ImageInfo[]> {
  const valid = ids.filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!valid.length) return [];
  const { rows } = await pool.query<ImageInfo>(
    `
        SELECT DISTINCT ON (i.id)
            i.id,
            left(i.sha256, 16) AS hash, 
            i.media_version AS version,
            coalesce(g.alt, '') AS alt, 
            i.width, 
            i.height
        FROM images i 
        LEFT JOIN guide_images g ON g.image_id = i.id
        WHERE i.id = ANY($1::bigint[]) ORDER BY i.id, g.source
    `,
    [valid],
  );
  return rows;
}
