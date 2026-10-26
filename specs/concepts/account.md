# Account

A signed-in person, identified by the subject of their sign-in token; every piece of user data belongs to exactly one account.

## Identity
- The account identifier is the token's subject. It is stable for as long as the user pool exists, so the user pool is never deleted or replaced.
- An account is created on its first Google sign-in. No other way to create an account exists.
- The email address is shown to its owner and used for nothing else.

## Owned Data
- Conversation threads and their messages.
- Remembered facts.
- Daily question counts.

## Used By
- [Sign-In](../features/sign-in.md)
- [Thread History](../features/thread-history.md)
- [User Memory](../features/user-memory.md)
