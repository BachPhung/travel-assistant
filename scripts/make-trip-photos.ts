// Cuts the photo of each trip idea on the start page from its original in data/docs/images.
// Run after changing an entry in web/src/trip-ideas.ts, then commit the result:
//   npx tsx scripts/make-trip-photos.ts
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { TRIP_IDEAS } from '../web/src/trip-ideas.ts';

const ORIGINALS = fileURLToPath(new URL('../data/docs/images', import.meta.url));

for (const { original, photo } of TRIP_IDEAS) {
  const target = fileURLToPath(photo);
  await mkdir(path.dirname(target), { recursive: true });
  const { size } = await sharp(path.join(ORIGINALS, original))
    .rotate() // as the camera held it
    .resize(640, 400, { fit: 'cover' })
    .webp({ quality: 75 })
    .toFile(target);
  console.log(`${path.basename(target)}: ${Math.round(size / 1024)} KB`);
}
