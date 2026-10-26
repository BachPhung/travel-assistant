import { useCallback, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { loadInitialUser, onSessionChange, signIn, signOut } from './auth.ts';
import { Chat } from './Chat.tsx';
import { Coverage } from './Coverage.tsx';

type AuthState =
  { kind: 'loading' } | { kind: 'signedOut'; error?: string } | { kind: 'signedIn'; user: User };

const SESSION_EXPIRED = 'Your session has expired, please sign in again.';

function App() {
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });

  useEffect(() => {
    loadInitialUser()
      .then((user) => setAuth(user ? { kind: 'signedIn', user } : { kind: 'signedOut' }))
      .catch((err: unknown) =>
        setAuth({
          kind: 'signedOut',
          error: err instanceof Error ? err.message : 'Sign-in failed',
        }),
      );

    return onSessionChange(
      (user) => setAuth({ kind: 'signedIn', user }),
      () => setAuth({ kind: 'signedOut', error: SESSION_EXPIRED }),
    );
  }, []);

  // Stable identity: the chat's history effect must not re-run on every render
  const onSignedOut = useCallback(() => setAuth({ kind: 'signedOut', error: SESSION_EXPIRED }), []);

  if (auth.kind === 'loading') return <p className="loading">Loading…</p>;
  if (auth.kind === 'signedOut') {
    return (
      <main className="signin">
        <span className="wordmark">Travel Assistant</span>
        <h1>Practical answers from 14 city guides</h1>
        <p className="lede">
          Ask about opening hours, tickets and getting around. Every answer shows which guide it
          came from.
        </p>
        <Coverage />
        {auth.error && (
          <p className="error" role="alert">
            {auth.error}
          </p>
        )}
        <button className="primary" onClick={() => void signIn()}>
          Sign in with Google
        </button>
        <p className="fineprint">Free, up to 20 questions a day.</p>
      </main>
    );
  }
  return (
    <Chat
      email={auth.user.profile.email}
      onSignOut={() => void signOut()}
      onSignedOut={onSignedOut}
    />
  );
}

export default App;
