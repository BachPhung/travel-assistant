import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { sha256 } from './image-refs.ts';

// One image at a time, no cache: the worker has 1 GB and ingest is not latency-sensitive
sharp.concurrency(1);
sharp.cache(false);

const ENCODER = { format: 'webp', quality: 80, widths: [480, 1200] } as const;
// Any change to ENCODER gives new URLs: nothing cached under the old ones can go stale
export const MEDIA_VERSION = `v${sha256(JSON.stringify(ENCODER)).slice(0, 8)}`;
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PIXELS = 40_000_000; // a tiny PNG can decode to gigabytes without this
const FORMATS = new Set(['jpeg', 'png', 'webp']);

/** Named by the source's hash: a URL always means the same picture, so it can be cached forever */
export const mediaKey = (version: string, hash: string, width: number) =>
  `media/${version}/${hash}-${width}.webp`;
export const fileHash = (sha: string) => sha.slice(0, 16);

/** The image can't be used (too big, wrong format, corrupt): the guide shows its alt text */
export class ImageRejected extends Error {}

export type Variant = { key: string; body: Buffer; width: number; height: number };

export async function processImage(sha: string, bytes: Uint8Array): Promise<Variant[]> {
  if (bytes.byteLength > MAX_BYTES) throw new ImageRejected('larger than 15 MB');
  try {
    const input = sharp(bytes, { failOn: 'error', limitInputPixels: MAX_PIXELS });
    const { format } = await input.metadata();
    // The bytes decide, not the extension: a renamed SVG or HEIC is rejected
    if (!format || !FORMATS.has(format)) throw new ImageRejected(`unsupported format ${format}`);
    return await Promise.all(ENCODER.widths.map((width) => toVariant(input, sha, width)));
  } catch (err) {
    throw err instanceof ImageRejected ? err : new ImageRejected(String(err));
  }
}

async function toVariant(input: Sharp, sha: string, width: number): Promise<Variant> {
  // rotate() applies the EXIF orientation; the output carries no metadata (never withMetadata)
  const { data, info } = await input
    .clone()
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: ENCODER.quality })
    .toBuffer({ resolveWithObject: true });
  return {
    key: mediaKey(MEDIA_VERSION, fileHash(sha), width),
    body: data,
    width: info.width,
    height: info.height,
  };
}

export type MediaStore = { put(key: string, body: Buffer): Promise<void> };

function s3MediaStore(bucket: string): MediaStore {
  const s3 = new S3Client({});
  return {
    async put(key, body) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'image/webp',
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
    },
  };
}

function localMediaStore(root: string): MediaStore {
  return {
    async put(key, body) {
      const file = path.join(root, key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, body);
    },
  };
}

/** S3 when MEDIA_BUCKET is set; otherwise data/media for local dev (served by Vite) */
export function mediaStoreFromEnv(): MediaStore {
  const { MEDIA_BUCKET, NODE_ENV } = z
    .object({ MEDIA_BUCKET: z.string().min(1).optional(), NODE_ENV: z.string().optional() })
    .parse(process.env);
  if (MEDIA_BUCKET) return s3MediaStore(MEDIA_BUCKET);
  // On ECS a file on the container disk would vanish: fail at startup instead
  if (NODE_ENV === 'production') throw new Error('MEDIA_BUCKET is required in production');
  return localMediaStore('data');
}
