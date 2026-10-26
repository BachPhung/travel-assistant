# Ingest Follows Latest Guide

After every ingest run settles, what the assistant answers from for a guide is exactly the guide as it is in the docs store at that moment, whatever order, delay or repetition its events arrived in.

## Applies To
- Every ingest run of a guide: from its own upload or deletion, from an image it references, and every retry of either.
- Any number of ingest workers running at once.

## Latest State Wins
- A run works from the guide as it is in the docs store when the run reads it, never from the content or the kind of the event that started it.
- A guide that exists in the docs store when its run reads it is ingested, even if the run was started by a deletion event.
- A guide is removed only when it is absent from the docs store when its run reads it.
- An event that arrives late, twice, or after a newer event for the same guide leaves the guide as the newest version.

## One Run per Guide
- Two runs for the same guide never overlap; runs for different guides may.
- A run that finds the version already ingested changes nothing, so a repeated event costs a version check and no embedding.

## No Gaps
- Until a run's new passages are ready, the previous passages keep answering questions.
- A run that fails part-way leaves the previous passages, images and ingest record exactly as they were.
- A guide's passages, image list and ingest record change together, in one step.

## Event Lifetime
- An event being processed is not handed to a second worker while its run is still going, however long the run takes.
