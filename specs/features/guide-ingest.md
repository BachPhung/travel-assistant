# Guide Ingest

One ingest command brings what the assistant answers from in line with the guides in the docs store: the guides folder of this project.

## Concepts
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — identity, passages and version
- constrained_by → [Ingest Follows Latest Guide](../constraints/ingest-follows-latest-guide.md) — the consistency rule every run obeys

## Triggers
- The ingest command starts a run for every `.md` file in the docs store, and removes every stored guide that is no longer there.
- Adding, changing or deleting a guide has no effect on answers until the command runs.
- Files that are not `.md` start nothing; images are read with the guide that references them ([Guide Images](guide-images.md)).

## Ingest Run
- A guide whose version equals the version last ingested is left as it is.
- Otherwise the guide is split into passages and embedded, and its new passages replace all of its previous ones at once.
- A deleted guide's passages, image list and ingest record are removed.
- A docs store without any guide is taken for a wrong folder: the command fails and removes nothing.

## Failures
- When the embedding service limits the rate, the run waits a minute and tries again, at most 5 times.
- Any other failure stops the command. Running it again continues with the guides that are not up to date.
