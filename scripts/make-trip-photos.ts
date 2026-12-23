// Cuts the photos of each trip idea, for its card and for the landing page, from the original in data/docs/images.
// Run after changing an entry in web/src/trip-ideas.ts, then commit the result:
//   npx tsx scripts/make-trip-photos.ts
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { TRIP_IDEAS } from '../web/src/trip-ideas.ts';

const ORIGINALS = fileURLToPath(new URL('../data/docs/images', import.meta.url));

const CARD = { width: 640, height: 400 };
const TALL = { width: 900, height: 1000 };

async function cut(original: string, photo: string, size: { width: number; height: number }) {
  const target = fileURLToPath(photo);
  await mkdir(path.dirname(target), { recursive: true });
  const written = await sharp(path.join(ORIGINALS, original))
    .rotate() // as the camera held it
    .resize({ ...size, fit: 'cover' })
    .webp({ quality: 75 })
    .toFile(target);
  console.log(`${path.relative(process.cwd(), target)}: ${Math.round(written.size / 1024)} KB`);
}

for (const { original, photo, tallPhoto } of TRIP_IDEAS) {
  await cut(original, photo, CARD);
  await cut(original, tallPhoto, TALL);
}
