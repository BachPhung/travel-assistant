# Thread History

An account's past conversations: listed, reopened and continued.

## Concepts
- constrained_by → [Account](../concepts/account.md) — an account sees only its own threads
- constrained_by → [Conversation Thread](../concepts/conversation-thread.md) — titles, ids and update times

## Dependencies
- depends_on → [Interface Language](interface-language.md) — texts quoted here are the English ones; each is shown in the interface language

## Listing
- The list holds the account's 50 most recently updated threads, newest first, each with its title and update time.
- Threads are grouped by the viewer's local date: Today, Yesterday, Previous 7 days, Earlier.
- Asking in a thread moves it to the top at once, before the server list refreshes.
- Empty list: "Your conversations will be listed here." Failed load: "Could not load your conversations."
- The list's footer shows the signed-in email and Sign out.

## Reopening
- The browser remembers the open thread across reloads; when it cannot store it, each visit opens a new thread.
- Opening a thread shows its questions and answers in order. An unknown thread id shows an empty thread.
- A question sent while the history is loading is kept when the history arrives.
- Failed load: "Could not load this conversation. Pick it again in the list to retry."
