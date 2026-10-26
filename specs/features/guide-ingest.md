# Guide Ingest

Adding, changing or removing a guide file in the docs store changes what the assistant can answer from, with no other step.

## Concepts
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — identity, passages and version
- constrained_by → [Ingest Follows Latest Guide](../constraints/ingest-follows-latest-guide.md) — the consistency rule every run obeys

## Triggers
- Creating, replacing or deleting a `.md` file under `docs/` in the docs store starts an ingest of that guide.
- Files that are not `.md` start nothing, except images a guide references ([Guide Images](guide-images.md)).

## Ingest Run
- A guide whose version equals the version last ingested is left as it is.
- Otherwise the guide is split into passages and embedded, and its new passages replace all of its previous ones at once.
- A deleted guide's passages and ingest record are removed.

## Failures
- A run that fails is retried; after 3 failed attempts the event is kept for 14 days in a dead-letter queue and not retried.
- A malformed event is discarded.

## Capacity
- 0 to 2 ingest workers run: one starts when an event is waiting, and they stop when the queue is empty.
