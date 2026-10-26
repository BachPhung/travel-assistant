# User Data Isolation

An account can read and change only data that belongs to it.

## Applies To
- Threads and their messages, remembered facts, daily counts.

## Rules
- Every request acts as the account named by its access token; no request names another account.
- A thread id sent by one account never reaches another account's thread with the same id.
- No API response contains another account's data or email.
