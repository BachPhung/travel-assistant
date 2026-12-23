# Answer Stream

The streamed form of an answer: progress, then the answer text as it is written, then its sources, as server-sent events.

## Dependencies
- depends_on → [Question Answering](question-answering.md) — the answer being streamed

## Events
Events arrive in this order:

| Event | When | Carries |
|---|---|---|
| `status` | First, then after each step | A progress code and its label |
| `token` | While the answer is written | The next piece of answer text |
| `reset` | When the model turns out to be calling a tool after writing some text | Nothing: the answer text so far is dropped |
| `done` | Last, on success | Guide keys used, trace id |
| `error` | Last, on failure, instead of `done` | A failure code and a message for the user |

A code names what happened, so that a client can word it in its own language; the label or message beside it is the English wording, for a client that does not know the code.

Progress, in order:

| After | Code | Label |
|---|---|---|
| Accepting the question | `reading_question` | "Reading your question..." |
| Rewriting the query | `searching_guides` | "Searching the travel guides…" |
| Retrieving | `picking_passages` | "Picking the relevant passages…" |
| Grading, some passages kept | `writing_answer` | "Writing the answer…" |
| Grading, none kept | `no_matching_guides` | "No matching guides yet…" |
| The answer model calls a weather tool | `checking_weather` | "Checking the weather…" |

## Delivery
- Only the answer step produces `token` events, and only for its final reply: a turn that calls a tool streams no text after the call starts, and any text it wrote before is withdrawn with `reset`. The rewrite and grading steps never stream text.
- A comment line is sent every 15 seconds so idle proxies keep the connection open.
- The stream is neither cached nor compressed by anything between the API and the browser.
- When the client disconnects, the answer is stopped, including its model calls, and nothing more is sent.

## Errors
- Timeout: `timeout`, "This is taking too long, please try again". Any other failure: `failed`, "Something went wrong, please try again".
- Quota and validation refusals are answered before the stream opens, as HTTP errors.
