import type { Document } from '@langchain/core/documents';
import { imageIdsIn, stripImageMarkers } from './image-refs.ts';
import { findImages, type ImageInfo } from './images.ts';

const MAX_ALLOWED = 12;
const MAX_SHOWN = 2;

/** The images the model may place: those in the passages it is about to read */
export async function allowlistFor(docs: Document[]): Promise<ImageInfo[]> {
  const ids = imageIdsIn(docs.map((d) => d.pageContent).join('\n'));
  return (await findImages(ids)).slice(0, MAX_ALLOWED);
}

/** The allowlisted images the answer actually placed, in its order, at most 2 */
export function imagesUsed(allowlist: ImageInfo[], answer: string): ImageInfo[] {
  const byId = new Map(allowlist.map((i) => [i.id, i]));
  return imageIdsIn(answer)
    .flatMap((id) => byId.get(id) ?? [])
    .slice(0, MAX_SHOWN);
}

/** POST /chat has no client-side renderer: no raw markers in its answer */
export const apiAnswerText = stripImageMarkers;
