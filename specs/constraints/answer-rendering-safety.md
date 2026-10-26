# Answer Rendering Safety

Text written by the model, or taken from a guide, never runs as code in the browser or loads anything from outside the site.

## Applies To
- Answer text, example answers, alt text and thread titles.

## Rules
- Answer text renders as markdown without raw HTML; markdown image syntax renders nothing.
- Links in answers open in a new tab and pass no opener or referrer.
- The page loads scripts, styles, fonts and images only from its own origin (images and fonts also from inline data), and connects only to its own origin and the sign-in service.
- Images in answers are shown only as described in [Guide Images](../features/guide-images.md).
- The page cannot be framed by another site.
