# Interface Language

Every text the web app itself shows is in English or Vietnamese: the browser's language until the visitor chooses one.

## Concepts

- constrained_by → [Travel Guide](../concepts/travel-guide.md) — places are named per guide

## Dependencies

- depends_on → [Question Answering](question-answering.md) — an answer's language follows the question, not the interface
- depends_on → [Answer Stream](answer-stream.md) — progress and errors reported while answering

## Choosing

- Until a choice is made, the language is the first of the browser's preferred languages that is English or Vietnamese, whatever its region; when neither is among them, English.
- A switch on the landing page and in the chat's sidebar offers each language under its own name. Choosing one changes every text on the page at once, including a message that is already shown.
- The choice is kept in that browser across visits, sign-in and sign-out. If the browser refuses to store it, it lasts until the page is closed or reloaded.

## What Is Translated

- The pages' own texts: headings, buttons, notes, labels read by screen readers, and every error message.
- Progress and errors reported by the API. One it reports that the page does not know is shown as the API worded it.
- Place names. Vietnamese cities and all countries have Vietnamese names; other cities keep their international spelling. Landmarks are named in both languages. A citation in an answer names the city in the interface language.
- The question a trip idea asks.

## What Is Not

- Answers, the guides, and the captions of answer images.
- The visitor's own questions and thread titles.
- The name "Travel Assistant".
