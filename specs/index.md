# Spec Graph — Travel Assistant

How to read and change it: [README](README.md). Code that does not match yet: [Implementation Gaps](implementation-gaps.md).

## Concepts
| Node | Description |
|------|-------------|
| [Account](concepts/account.md) | A signed-in person, identified by the subject of their sign-in token; owns all user data. |
| [Conversation Thread](concepts/conversation-thread.md) | One conversation of an account, identified per account by a client-chosen id; titled by its first question. |
| [Daily Question Quota](concepts/daily-question-quota.md) | 20 questions per account and 100 in total per UTC day, counted atomically on acceptance. |
| [Guide Image](concepts/guide-image.md) | A photo identified by its content hash, served as immutable WebP variants at 480 and 1200 pixels. |
| [Restaurant](concepts/restaurant.md) | A place to eat in one catalog city, identified by city, name and address; holds article and video links. |
| [Travel Guide](concepts/travel-guide.md) | A markdown document for one city, identified by its path in the docs store, searched in 800-character passages. |

## Features
| Node | Description |
|------|-------------|
| [Answer Feedback](features/answer-feedback.md) | Thumbs up or down on a finished answer, recorded on its trace. |
| [Answer Stream](features/answer-stream.md) | Server-sent progress, answer text and sources, in a fixed event order. |
| [Chat View](features/chat-view.md) | The signed-in page: trip ideas, asking, streaming display, sources and error messages. |
| [Color Theme](features/color-theme.md) | Light or dark: the device's setting until the visitor chooses, then kept in that browser. |
| [Guide Images](features/guide-images.md) | Photos in guides, and up to 2 in an answer, shown only by id from the offered set. |
| [Guide Ingest](features/guide-ingest.md) | One command brings what answers draw on in line with the guide files in the docs store. |
| [Interface Language](features/interface-language.md) | English or Vietnamese: the browser's language until the visitor chooses, then kept in that browser. |
| [Landing Page](features/landing-page.md) | A carousel of the covered cities and Google sign-in for signed-out visitors. |
| [Question Answering](features/question-answering.md) | Rewrite, retrieve, grade, retry once, then answer only from the guides with citations. |
| [Restaurant Curation](features/restaurant-curation.md) | Candidates found by web search wait for an admin's decision; at most 8 searches a city run and 8 dollars a month. |
| [Sign-In](features/sign-in.md) | Google sign-in with PKCE, 1-hour access tokens, and the API's token check. |
| [Thread History](features/thread-history.md) | The 50 newest threads, grouped by day, reopened and continued. |
| [User Memory](features/user-memory.md) | Lasting facts an account states, kept per topic and used in every answer. |
| [Weather Lookup](features/weather-lookup.md) | Live forecast and monthly climate from Open-Meteo, called by the answer model as tools. |

## Constraints
| Node | Description |
|------|-------------|
| [Answer Rendering Safety](constraints/answer-rendering-safety.md) | Model and guide text never runs as code or loads anything from outside the site. |
| [Ingest Follows Latest Guide](constraints/ingest-follows-latest-guide.md) | After the ingest command succeeds, the passages match the docs store, whatever earlier runs left behind. |
| [Site Available Without API](constraints/site-available-without-api.md) | The web app loads while the API is down; `/api` then answers 502. |
| [User Data Isolation](constraints/user-data-isolation.md) | An account reads and changes only its own data. |
