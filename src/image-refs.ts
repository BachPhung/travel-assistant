import { createHash } from 'node:crypto';
import path from 'node:path/posix';

// ![alt](images/x.jpg) or ![alt](<images/x.jpg> "title")
const MD_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
// [image:42]: no spaces inside, so the splitter never cuts it;
export const MARKER = /\[image:([1-9]\d{0,9})\]/g;
const IMAGE_FILE = /\.(jpe?g|png|webp)$/;
const MAX_REFS = 20;

export const sha256 = (data: string | Uint8Array) =>
  createHash('sha256').update(data).digest('hex');

/** Plain text only */
export function sanitizeAlt(alt: string): string {
  return alt
    .replace(/[\p{Cc}\\`"[\]<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** "docs/vietnam_hanoi.md" + "images/x.jpg" → "docs/images/x.jpg" */
export function resolveRefKey(mdKey: string, ref: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('/') || !IMAGE_FILE.test(ref)) return null;
  const dir = path.dirname(mdKey);
  const key = path.normalize(path.join(dir, ref));
  const inside = dir === '.' ? !key.startsWith('../') : key.startsWith(`${dir}/`);
  return inside ? key : null;
}

export type ImageRefInMd = { alt: string; key: string | null };

export function extractImageRefs(mdKey: string, md: string): ImageRefInMd[] {
  return [...md.matchAll(MD_IMAGE)]
    .slice(0, MAX_REFS)
    .map(([, alt = '', ref = '']) => ({ alt: sanitizeAlt(alt), key: resolveRefKey(mdKey, ref) }));
}

export function imageBlock(id: number, alt?: string) {
  return alt ? `\n\n[image:${id}]\n\nPhoto: ${alt}\n\n` : `\n\n[image:${id}]\n\n`;
}

/** Images we have become a marker; missing or rejected ones become their alt text */
export function replaceRefs(mdKey: string, md: string, idOf: (key: string) => number | undefined) {
  let seen = 0;
  // A marker typed into the guide itself would point at some other guide's image: only ours count
  return md.replace(MARKER, '').replace(MD_IMAGE, (_raw, alt: string, ref: string) => {
    const clean = sanitizeAlt(alt);
    const key = seen++ < MAX_REFS ? resolveRefKey(mdKey, ref) : null;
    const id = key ? idOf(key) : undefined;
    return id ? imageBlock(id, clean) : clean;
  });
}

export const imageIdsIn = (text: string): number[] => [
  ...new Set([...text.matchAll(MARKER)].map(([, id]) => Number(id))),
];

export const stripImageMarkers = (text: string) =>
  text
    .replace(MARKER, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * A guide without images keeps the hash it always had (sha256 of the text), so shipping this
 * re-embeds nothing. With images, new image bytes or a new encoder version change the hash too.
 */
export function ingestHash(
  text: string,
  images: { key: string; sha256: string | null }[],
  mediaVersion: string,
) {
  if (images.length === 0) return sha256(text);
  const lines = images.map((i) => `${i.key}:${i.sha256 ?? 'missing'}`).join('\n');
  return sha256(`${text}\0${mediaVersion}\0${lines}`);
}

export function classifyKey(key: string): 'guide' | 'image' | 'ignore' {
  if (key.endsWith('.md')) return 'guide';
  return IMAGE_FILE.test(key) ? 'image' : 'ignore';
}
