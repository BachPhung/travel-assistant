import { z } from 'zod';

export const ImageRef = z.object({
  id: z.number().int().positive(),
  hash: z.string().regex(/^[a-f0-9]{16}$/), // only for the file name
  version: z.string().regex(/^v[a-f0-9]{8}$/),
  alt: z.string().max(300),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ImageRef = z.infer<typeof ImageRef>;

export const IMAGE_PREFIX = '#image-';
// Same grammar as src/image-refs.ts; both are tested against test-fixtures/image-markers.json
const MARKER = /\[image:([1-9]\d{0,9})\]/g;
// The end of a stream may stop mid-marker: "[ima", "[image:4"
const PARTIAL = /\[(?:i(?:m(?:a(?:g(?:e(?::\d*)?)?)?)?)?)?$/;

/** Ids of every well-formed marker, in order, without repeats */
export const imageIdsIn = (text: string): number[] => [
  ...new Set([...text.matchAll(MARKER)].map(([, id]) => Number(id))),
];

/** Built here from validated parts: the server never sends a URL */
export const mediaUrl = (img: ImageRef, width: 480 | 1200) =>
  `/media/${img.version}/${img.hash}-${width}.webp`;

/**
 * The first `max` allowlisted markers become empty links that the renderer turns into images.
 * Any #image- link already in the text was written by the model, so it is defused first: every
 * #image- link left afterwards is one of ours, each id at most once.
 */
export function placeImages(text: string, allowlist: ImageRef[] = [], max = 2) {
  const allowed = new Map(allowlist.map((r) => [r.id, r]));
  const shown = new Map<number, ImageRef>();
  const placed = text
    .replace(/#image-/gi, '#')
    .replace(MARKER, (_m, raw: string) => {
      const ref = allowed.get(Number(raw));
      if (!ref || shown.has(ref.id) || shown.size >= max) return '';
      shown.set(ref.id, ref);
      return `\n\n[](${IMAGE_PREFIX}${ref.id})\n\n`;
    })
    .replace(PARTIAL, '');
  return { text: placed, shown };
}
