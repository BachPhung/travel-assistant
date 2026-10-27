# Implementation Gaps

Places where the code does not yet do what a node says. Not canonical: see [README](README.md#support-files). Delete a row in the change that closes it.

## Ingest consistency

All rows are against [Ingest Follows Latest Guide](constraints/ingest-follows-latest-guide.md). Runs for the same guide no longer overlap. A run that waits more than 15 seconds for another run's lock fails on the pool's statement timeout and is retried by SQS after 5 minutes, using up one of its 3 attempts.

| Date | Rule | Code today | Planned fix |
|------|------|------------|-------------|
| 2026-10-27 | Event Lifetime | `src/worker.ts` receives up to 5 messages and processes them one after another; their 5-minute visibility starts at receipt, so a slow batch (Voyage 429) lets later messages reappear for the other worker while still queued here | Receive 1 message at a time; extend visibility every 2 minutes while a run is going |
| 2026-10-27 | Latest State Wins | A deletion event removes the guide without checking the docs store; a delete then re-upload delivered out of order removes a guide that exists | Before acting, check whether the guide exists in the docs store (HeadObject) and ingest or remove by that, ignoring the event kind |
| 2026-10-27 | No Gaps | New passages are embedded before anything is deleted, and the image list and ingest record are written in one transaction; but deleting and adding passages happen outside that transaction, so a failure between them leaves the guide with no passages until a retry succeeds | Swap passages in the same transaction as the ingest record |

Not chosen for now, revisit if workers grow past 2 or waiting on the lock slows ingest: an optimistic commit (write the ingest record only if its version is still the one the run started from), or an S3 → EventBridge → SQS FIFO queue grouped by guide key.

## Guide images

Against [Guide Images](features/guide-images.md) and [Guide Image](concepts/guide-image.md). Works locally end to end; not deployed.

| Date | Rule | Code today |
|------|------|------------|
| 2026-10-27 | In a Guide | S3 sends events for `.md` only, so uploading a missing image ingests nothing on AWS; `scripts/s3-docs.sh upload` accepts `.md` only (`sync` uploads images first, then `.md`) |
| 2026-10-27 | Served Variants | No media bucket, `MEDIA_BUCKET` setting or `/media/*` route on AWS yet (local dev serves `data/media` through Vite). The worker refuses to start in production without `MEDIA_BUCKET`, so deploy the infra before this code |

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
- Guide photos are CC BY / CC BY-SA from Wikimedia Commons (credits in `data/sources/image-credits.md`), but an answer shows only the alt text under a photo, not its author and license. Decide how the page credits them (caption, link to the source page, or a credits page) before the images are public.
