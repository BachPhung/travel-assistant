# Landing Page

What a signed-out visitor sees: what the assistant covers, an example answer, and the way to sign in.

## Concepts
- constrained_by → [Travel Guide](../concepts/travel-guide.md) — the covered destinations are the guides
- constrained_by → [Daily Question Quota](../concepts/daily-question-quota.md) — the stated daily limit

## Dependencies
- depends_on → [Sign-In](sign-in.md) — the sign-in button starts it
- depends_on → [Chat View](chat-view.md) — the example answer is shown the way real answers are

## Content
- The headline states the number of city guides; the page says questions may be asked in English or Vietnamese.
- Every destination with a guide is shown, and the page says that a place without a guide gets the answer that the guides do not cover it yet.
- A fixed example question and answer are shown.
- "Sign in with Google" starts sign-in; under it the page states the account's daily question limit.
- A sign-in error, or an expired session, is shown above the button.
