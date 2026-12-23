# Guide Images

A guide can show photos; an answer drawn from it can show up to 2 of them, at the place in the answer where they belong.

## Concepts
- constrained_by → [Guide Image](../concepts/guide-image.md) — identity, accepted originals and served variants
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — images are part of a guide's version
- constrained_by → [Ingest Follows Latest Guide](../constraints/ingest-follows-latest-guide.md) — the consistency rule every run obeys

## Dependencies
- depends_on → [Guide Ingest](guide-ingest.md) — images are read while their guide is ingested
- depends_on → [Chat View](chat-view.md) — where images are shown

## In a Guide
- An image is written as a markdown image on its own line, with a relative path to the original next to the guide and alt text.
- An accepted, available image becomes a reference to its image id, on its own paragraph, followed by its alt text as a caption; the passage holding it can be found by that caption.
- A rejected or missing image becomes its alt text alone; no path from the guide reaches the answer.
- A guide remembers every image it references, found or not. Once a missing image is in the docs store, the next run ingests every guide that references it again.
- Variants of an image already encoded at the current media version are not encoded again.

## In an Answer
- The answer may show only images from the passages it was given, at most 12 offered and at most 2 shown.
- The browser shows an image only by its id from that offered set; it builds the URL itself and never takes a URL from answer text.
- An image keeps its place in the answer text, with its alt text, and reserves its height before it loads.
- The images shown with an answer stay with that answer when the thread is reopened.
