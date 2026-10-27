import { z } from 'zod';
import { ingestDocument, removeDocument } from './ingest.ts';
import { classifyKey } from './image-refs.ts';
import { sourcesReferencing } from './images.ts';
import type { MediaStore } from './media.ts';

/** The object's bytes, or null when it isn't in the bucket */
export type ReadObject = (bucket: string, key: string) => Promise<Uint8Array | null>;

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

async function readText(readObject: ReadObject, bucket: string, key: string) {
  const bytes = await readObject(bucket, key);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

/** Everything ingestDocument needs for one guide: country/city from "country_city.md" */
function guideInput(
  readObject: ReadObject,
  media: MediaStore,
  bucket: string,
  source: string,
  text: string,
) {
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

/** One SQS message body: the S3 events of a guide or an image added, changed or deleted */
export async function handleS3Message(body: string, readObject: ReadObject, media: MediaStore) {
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
        const text = await readText(readObject, bucket, source);
        if (text !== null)
          log(await ingestDocument(guideInput(readObject, media, bucket, source, text)));
      }
      continue;
    }
    if (r.eventName.startsWith('ObjectRemoved')) {
      await removeDocument(key);
      continue;
    }
    const text = await readText(readObject, bucket, key);
    if (text !== null) log(await ingestDocument(guideInput(readObject, media, bucket, key, text)));
  }
}
