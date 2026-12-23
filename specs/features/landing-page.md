# Landing Page

What a signed-out visitor sees: what the assistant covers and the way to sign in.

## Concepts

- constrained_by → [Travel Guide](../concepts/travel-guide.md) — the covered destinations are the guides
- constrained_by → [Daily Question Quota](../concepts/daily-question-quota.md) — the stated daily limit

## Dependencies

- depends_on → [Sign-In](sign-in.md) — the sign-in button starts it
- depends_on → [Interface Language](interface-language.md) — texts quoted here are the English ones; each is shown in the interface language

## Content

- The headline states the number of city guides; the page says questions may be asked in English or Vietnamese.
- Every destination with a guide is shown in the carousel.
- "Sign in with Google" starts sign-in; under it the page states the account's daily question limit.
- A sign-in error, or an expired session, is shown above the button.

## City Carousel

- It shows one landmark photo for every guide, one at a time. The landmark and the city are written inside the photo, as "Golden Bridge - Da Nang".
- It moves to the next photo every 5 seconds, and waits while the visitor points at the photo.
- "Previous" and "Next", a swipe and the arrow keys change the photo; 5 seconds later it moves on again. "Previous" on the first photo shows the last one, and the other way round.
- One button pauses it, or starts it again.
- For visitors who ask their device for less motion the photos change without sliding.
