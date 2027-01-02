# Implementation Gaps

Places where the code does not yet do what a node says. Not canonical: see [README](README.md#support-files). Delete a row in the change that closes it.

## Ingest consistency

Against [Ingest Follows Latest Guide](constraints/ingest-follows-latest-guide.md).

| Date | Rule | Code today | Planned fix |
|------|------|------------|-------------|
| 2026-10-27 | No Gaps | New passages are embedded before anything is deleted, and the image list and ingest record are written in one transaction; but deleting and adding passages happen outside that transaction, so a failure between them leaves the guide with no passages until the next successful run. The ingest record is cleared first, so that run never takes the guide for unchanged | Swap passages in the same transaction as the ingest record |

## Other

| Date | Node | Code today |
|------|------|------------|
| 2026-10-27 | [User Memory](features/user-memory.md) — Remembering | Facts are read from the thread's first question, not its latest |

## API on Lambda

| Date | Node | Code today |
|------|------|------------|
| 2026-12-23 | [Answer Stream](features/answer-stream.md) — Delivery | Lambda does not tell the app that the client disconnected: the answer runs to its end, its model calls are paid for, and it appears in the thread when reopened. It can overlap the thread's next question, which another instance answers |
| 2026-12-23 | [Question Answering](features/question-answering.md) — Request | The 100 requests per minute are counted in each running instance, not across all of them |
| 2026-12-23 | [Site Available Without API](constraints/site-available-without-api.md) — connections only from the delivery network | The function URL accepts a connection from anyone; the app then refuses it with 403 unless it carries the secret the delivery network adds |
| 2026-12-23 | [Site Available Without API](constraints/site-available-without-api.md) — 502 when the API is down | When every instance is busy, or the function is switched off, `/api` answers 429 |
| 2026-12-23 | [Color Theme](features/color-theme.md) — the browser's own bars take the page's color | In the dark theme they take the landing page's dark on the chat page too, a slightly different shade |

## Restaurants

| Date | Node | Code today |
|------|------|------------|
| 2027-01-01 | [Restaurant Curation](features/restaurant-curation.md) — Gathering Evidence in a Run, Videos as Evidence, Score | A run gathers the evidence and prints each score, but there is no queue in which an admin sees the candidates in order, confirms an unconfirmed video, picks a listing, joins two candidates of one Google place, or has evidence gathered again |

## Open questions

Behavior the code has but no one has decided is intended. Settle each one into a node, then delete it.

- A question that times out or fails still uses up one of the day's 20 ([Daily Question Quota](concepts/daily-question-quota.md) states this as the rule today).
- Feedback is accepted for any trace id, not only the rater's own answers.
- Threads cannot be deleted.
- Guide photos are CC BY / CC BY-SA from Wikimedia Commons (credits in `data/sources/image-credits.md`), but an answer shows only the alt text under a photo, not its author and license, and the landing page's carousel shows no credit at all. Decide how the page credits them (caption, link to the source page, or a credits page) before the images are public.
