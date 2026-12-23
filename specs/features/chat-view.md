# Chat View

The signed-in page where an account asks questions, watches answers arrive and reads their sources.

## Concepts
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — citations name the guide's city
- constrained_by → [Answer Rendering Safety](../constraints/answer-rendering-safety.md) — what answer text may render as
- constrained_by → [Daily Question Quota](../concepts/daily-question-quota.md) — a trip idea counts as a question

## Dependencies
- depends_on → [Answer Stream](answer-stream.md) — answers are shown as they stream
- depends_on → [Thread History](thread-history.md) — the thread being shown
- depends_on → [Answer Feedback](answer-feedback.md) — rating buttons under each answer
- depends_on → [Interface Language](interface-language.md) — texts quoted here are the English ones; each is shown in the interface language

## Empty Thread
- An empty thread shows "Where are you going?" with the question box under it in the middle of the page, and below them trip ideas.
- A trip idea is a card for one city with a guide: a photo of a landmark there, the length of the trip and the city, and the landmark's name and country. The length is one the city's guide has an itinerary for.
- 3 trip ideas are shown at first: Da Nang, Hanoi and Ha Giang. "View all" shows one for every guide; "Show less" returns to the 3.
- Choosing a trip idea asks for that trip at once, in the interface language, as a question like any other.
- Every photo shown names its author and license, with links to both.
- The page says that a place without a guide gets the answer that the guides do not cover it yet.

## Asking
- Once a thread has messages, the question box stays at the bottom of the page. Text being typed is kept when the box moves.
- The question box takes at most 2000 characters. Enter sends; Shift+Enter adds a line; Enter while composing with an input method does not send.
- The question box is disabled while the thread's history loads.
- While an answer streams, a Stop button ends it; the partial answer stays, followed by "(stopped)".

## Progress
- "Sending…" shows at once. Each progress label replaces the previous one until the first answer text arrives; from then on the text grows in place.
- The view follows the newest text.
- A stream that ends with neither a result nor an error shows "The connection was lost. Please try again."

## Sources
- An inline citation of one or more guides shows as the guides' city names.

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
