import { useCallback, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { loadInitialUser, onSessionChange, signIn, signOut } from './auth.ts';
import { Chat } from './Chat.tsx';
import { Landing } from './Landing.tsx';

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
    return <Landing error={auth.error} onSignIn={() => void signIn()} />;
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
