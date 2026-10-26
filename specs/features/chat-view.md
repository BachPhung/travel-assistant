# Chat View

The signed-in page where an account asks questions, watches answers arrive and reads their sources.

## Concepts
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — citations and sources name the guide's city
- constrained_by → [Answer Rendering Safety](../constraints/answer-rendering-safety.md) — what answer text may render as

## Dependencies
- depends_on → [Answer Stream](answer-stream.md) — answers are shown as they stream
- depends_on → [Thread History](thread-history.md) — the thread being shown
- depends_on → [Answer Feedback](answer-feedback.md) — rating buttons under each answer

## Empty Thread
- An empty thread shows "Where are you going?", the covered destinations and 3 example questions.

## Asking
- The question box takes at most 2000 characters. Enter sends; Shift+Enter adds a line; Enter while composing with an input method does not send.
- The question box is disabled while the thread's history loads.
- While an answer streams, a Stop button ends it; the partial answer stays, followed by "(stopped)".

## Progress
- "Sending…" shows at once. Each progress label replaces the previous one until the first answer text arrives; from then on the text grows in place.
- The view follows the newest text.
- A stream that ends with neither a result nor an error shows "The connection was lost. Please try again."

## Sources
- An inline citation of one or more guides shows as the guides' city names.
- Under a finished answer, each guide used is shown with its city and country.

## Errors
| Situation | Shown |
|---|---|
| API answers 401 | "Please sign in again.", and the user is signed out |
| API sends a message | That message |
| API answers 429 without a message | "Too many requests, please wait a moment and try again." |
| Any other HTTP failure | "Something went wrong (<status>). Please try again." |
| Anything else | "Something went wrong. Please try again." |

## Narrow Screens
- The thread list becomes a menu, closed by Escape.
