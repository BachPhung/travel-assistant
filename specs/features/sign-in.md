# Sign-In

A person signs in with Google through the user pool's hosted login; the browser then calls the API with a short-lived access token.

## Concepts
- constrained_by → [Account](../concepts/account.md) — the token's subject is the account

## Sign-In Flow
- Google is the only identity provider; the only scopes requested are `openid` and `email`.
- The browser uses the authorization code flow with PKCE and holds no client secret.
- After the redirect back, the code and state are removed from the address bar. An error returned by the login is shown on the landing page.

## Tokens
- An access token is valid for 1 hour; a refresh token for 30 days.
- Tokens are kept in the tab's session storage: they survive a reload and are not shared with other tabs.
- The browser renews the access token before it expires. On page load, an expired access token is renewed with the refresh token.
- When renewal fails, or any API call answers 401, the user is signed out locally and returned to the landing page with "Your session has expired, please sign in again."

## API Token Check
- Every API call except `/health` needs `Authorization: Bearer <access token>`.
- The token is accepted only if it is RS256-signed by the user pool's published keys, issued by that pool, is an access token, was issued to this app, and names a subject.
- No token: 401 `unauthorized`. Any failed check, including expiry: 401 `invalid_token`. The token is never written to logs.

## Sign-Out
- Sign-out removes the tokens from the browser, then ends the hosted-login session and returns to the landing page.
