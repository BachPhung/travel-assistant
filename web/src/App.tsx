import { useCallback, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { loadInitialUser, onSessionChange, signIn, signOut } from './auth.ts';
import { Chat } from './Chat.tsx';
import { failed, type Failure } from './i18n/failure-text.ts';
import { useMessages } from './i18n/language.ts';
import { Landing } from './Landing.tsx';

type AuthState =
  { kind: 'loading' } | { kind: 'signedOut'; error?: Failure } | { kind: 'signedIn'; user: User };

const SESSION_EXPIRED = failed('sessionExpired');

function App() {
  const t = useMessages();
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });

  useEffect(() => {
    loadInitialUser()
      .then((user) => setAuth(user ? { kind: 'signedIn', user } : { kind: 'signedOut' }))
      .catch((err: unknown) => {
        // What the login reported is for whoever debugs it; the visitor is told in their language
        console.error('Sign-in failed', err);
        setAuth({ kind: 'signedOut', error: failed('signInFailed') });
      });

    return onSessionChange(
      (user) => setAuth({ kind: 'signedIn', user }),
      () => setAuth({ kind: 'signedOut', error: SESSION_EXPIRED }),
    );
  }, []);

  // Stable identity: the chat's history effect must not re-run on every render
  const onSignedOut = useCallback(() => setAuth({ kind: 'signedOut', error: SESSION_EXPIRED }), []);

  if (auth.kind === 'loading') return <p className="loading">{t.app.loading}</p>;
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
