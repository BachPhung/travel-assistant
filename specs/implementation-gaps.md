# Implementation Gaps

Places where the code does not yet do what a node says. Not canonical: see [README](README.md#support-files). Delete a row in the change that closes it.

## Ingest consistency

All rows are against [Ingest Follows Latest Guide](constraints/ingest-follows-latest-guide.md). Today they are safe only while one worker runs and nobody uploads the same guide twice within a few minutes.

| Date | Rule | Code today | Planned fix |
|------|------|------------|-------------|
| 2026-10-27 | One Run per Guide | `withSourceLock` (`src/ingest.ts`) exists but nothing calls it; two workers can ingest the same guide at once and interleave its passages | Wrap each guide run, and each re-ingest triggered by an image, in the lock |
| 2026-10-27 | Event Lifetime | `src/worker.ts` receives up to 5 messages and processes them one after another; their 5-minute visibility starts at receipt, so a slow batch (Voyage 429) lets later messages reappear for the other worker while still queued here | Receive 1 message at a time; extend visibility every 2 minutes while a run is going |
| 2026-10-27 | Latest State Wins | A deletion event removes the guide without checking the docs store; a delete then re-upload delivered out of order removes a guide that exists | Before acting, check whether the guide exists in the docs store (HeadObject) and ingest or remove by that, ignoring the event kind |
| 2026-10-27 | No Gaps | `ingestDocument` deletes the old passages before embedding the new ones, and writes passages and the ingest record in separate steps; during embedding the guide answers nothing, and a failed embedding leaves it empty until a retry succeeds | Embed first, then swap passages and write the ingest record (and image list) in one transaction |

Not chosen for now, revisit if workers grow past 2 or waiting on the lock slows ingest: an optimistic commit (write the ingest record only if its version is still the one the run started from), or an S3 → EventBridge → SQS FIFO queue grouped by guide key.

## Guide images

Against [Guide Images](features/guide-images.md) and [Guide Image](concepts/guide-image.md). The feature is being built; nothing is shown to users yet.

| Date | Rule | Code today |
|------|------|------------|
| 2026-10-27 | In a Guide | The worker does not read image references yet; S3 sends events for `.md` only; `scripts/s3-docs.sh` uploads and syncs `.md` only |
| 2026-10-27 | Identity | `findBySha` in `src/images.ts` queries a `hash` column; the column is `sha256` |
| 2026-10-27 | In an Answer | `findImages` in `src/images.ts` is unfinished (no id selected, no parameters, no return); no `images` event, offered set, or stored per-answer images yet |
| 2026-10-27 | Served Variants | No `/media/*` route on the site yet |

## Other

| Date | Node | Code today |
|------|------|------------|
| 2026-10-27 | [User Memory](features/user-memory.md) — Remembering | Facts are read from the thread's first question, not its latest |
| 2026-10-27 | [Travel Guide](concepts/travel-guide.md) — Identity | The worker keys passages by the full storage key (`docs/x.md`); `scripts/ingest.ts` keys them by file name and skips the version check, so a local load and an S3 ingest of the same guide make two guides. Citation parsing in the web app expects bare file names; not yet checked against S3-ingested data |

## Open questions

Behavior the code has but no one has decided is intended. Settle each one into a node, then delete it.

- A question that times out or fails still uses up one of the day's 20 ([Daily Question Quota](concepts/daily-question-quota.md) states this as the rule today).
- Feedback is accepted for any trace id, not only the rater's own answers.
- Threads cannot be deleted.
