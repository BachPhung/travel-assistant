# Ingest Follows Latest Guide

After the ingest command succeeds, what the assistant answers from is exactly the guides as they were in the docs store when the command read them, whatever earlier runs did or failed to do.

## Applies To
- Every ingest run of a guide, and every removal of one.
- Any number of ingest commands running at once.

## Latest State Wins
- A run works from the guide as it is in the docs store when the run reads it.
- A guide is removed only when it is absent from the docs store.
- What an earlier failed run left behind is replaced or removed by the next successful one, even if the guide was changed back in between.

## One Run per Guide
- Two runs for the same guide never overlap; runs for different guides may.
- A run that finds the version already ingested changes nothing, so a repeated command costs a version check per guide and no embedding.

## No Gaps
- Until a run's new passages are ready, the previous passages keep answering questions.
- A run that fails part-way leaves the previous passages, images and ingest record exactly as they were.
- A guide's passages, image list and ingest record change together, in one step.
