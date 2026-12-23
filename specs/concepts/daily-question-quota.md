# Daily Question Quota

The number of questions that may be asked per UTC day: 20 per account and 100 across all accounts.

## Counting
- A day is a UTC calendar day; counts reset at 00:00 UTC.
- A question counts when it is accepted, before it is answered: a question that later fails or times out still counts.
- The account limit is checked first. A question refused by the account limit does not count towards the total.
- Checking and counting are one atomic step: concurrent questions never take a count past either limit.
- Both limits are deployment settings with the defaults above.

## Refusal
- A refused question gets HTTP 429 with `Retry-After` set to the seconds until 00:00 UTC.
- Account limit: "You have reached today's question limit. It resets at 00:00 UTC."
- Total limit: "The assistant is busy today. Please try again tomorrow."

## Used By
- [Chat View](../features/chat-view.md)
- [Landing Page](../features/landing-page.md)
- [Question Answering](../features/question-answering.md)
