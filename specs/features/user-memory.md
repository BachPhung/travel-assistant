# User Memory

The assistant remembers lasting facts an account states about itself and uses them in later answers in any thread.

## Concepts
- constrained_by → [Account](../concepts/account.md) — facts belong to one account

## Remembering
- After each answer, the account's latest question is read for lasting facts: diet, travel companions, budget, preferences.
- Each fact has a topic; a new fact on a topic replaces the old one on that topic.
- Facts are kept across threads and sessions.

## Using
- Every answer sees all of the account's facts and personalises with them; an account with no facts is answered without them.
