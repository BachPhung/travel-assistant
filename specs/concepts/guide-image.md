# Guide Image

A photo a travel guide shows, identified by the content of its file rather than by its name.

## Identity
- An image is identified by the SHA-256 of its original file. The same photo under two names, or in two guides, is one image.
- Each image has a positive integer id; an answer refers to an image only by this id.
- An image record is never deleted, so every answer that ever showed an image can show it again.

## Accepted Originals
- JPEG, PNG or WebP, judged by the file's content, not its extension; at most 15 MB and 40 million pixels.
- A reference names a lowercase `.jpg`, `.jpeg`, `.png` or `.webp` file by a relative path inside the guide's own folder. Any other reference is rejected.
- At most the first 20 image references of a guide are considered.

## Served Variants
- Each image is served as WebP at quality 80 in two widths, 480 and 1200 pixels, never enlarged, upright per its EXIF orientation, with all metadata (including location) removed.
- The media version names the encoder settings. Any change to them gives a new media version and new URLs.
- A variant's URL is `/media/<media version>/<first 16 hex of the SHA-256>-<width>.webp` and never changes content, so it is cached for one year as immutable.

## Description
- A guide describes each image it uses with alt text of at most 120 characters, plain text only. Two guides may describe the same image differently.

## Used By
- [Guide Images](../features/guide-images.md)
