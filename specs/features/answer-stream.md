# Answer Stream

The streamed form of an answer: progress, then the answer text as it is written, then its sources, as server-sent events.

## Dependencies
- depends_on → [Question Answering](question-answering.md) — the answer being streamed

## Events
Events arrive in this order:

| Event | When | Carries |
|---|---|---|
| `status` | First, then after each step | A progress label |
| `token` | While the answer is written | The next piece of answer text |
| `done` | Last, on success | Guide keys used, trace id |
| `error` | Last, on failure, instead of `done` | A message for the user |

Progress labels, in order:

| After | Label |
|---|---|
| Accepting the question | "Reading your question..." |
| Rewriting the query | "Searching the travel guides…" |
| Retrieving | "Picking the relevant passages…" |
| Grading, some passages kept | "Writing the answer…" |
| Grading, none kept | "No matching guides yet…" |

## Delivery
- Only the answer step produces `token` events; the rewrite and grading steps never stream text.
- A comment line is sent every 15 seconds so idle proxies keep the connection open.
- The stream is neither cached nor compressed by anything between the API and the browser.
- When the client disconnects, the answer is stopped, including its model calls, and nothing more is sent.

## Errors
- Timeout: "This is taking too long, please try again". Any other failure: "Something went wrong, please try again".
- Quota and validation refusals are answered before the stream opens, as HTTP errors.
