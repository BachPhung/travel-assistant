# Travel Assistant

## Specs

`specs/` states what the app must do; code is how it does it today. See `specs/README.md` for the node format.

- Before changing behavior, read `specs/index.md` and the nodes it points to for that area; they are the intent.
- Change the spec first, then the code. If the code can't match yet, add a row to `specs/implementation-gaps.md` instead of weakening the node.
- Delete a gaps row in the same change that closes it. Problems in the specs themselves go to `specs/curation-debt.md`.
- A change that only touches styling, wording or internals with no behavior change needs no spec edit.
