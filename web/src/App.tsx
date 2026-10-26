import { useCallback, useEffect, useState } from 'react';
import type { User } from 'oidc-client-ts';
import { getAccessToken, loadInitialUser, onSessionChange, signIn, signOut } from './auth.ts';

type AuthState =
  { kind: 'loading' } | { kind: 'signedOut'; error?: string } | { kind: 'signedIn'; user: User };

function App() {
  const [auth, setAuth] = useState<AuthState>({ kind: 'loading' });
  const [apiResult, setApiResult] = useState('');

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
      () => setAuth({ kind: 'signedOut', error: 'Session expired, please sign in again' }),
    );
  }, []);

  const callApi = useCallback(async () => {
    try {
      const token = await getAccessToken();
      const res = await fetch('/api/threads/auth-check', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      setApiResult(`${res.status} ${await res.text()}`);
    } catch (err) {
      setApiResult(err instanceof Error ? err.message : 'Request failed');
    }
  }, []);

  if (auth.kind === 'loading') return <p>Loading…</p>;
  if (auth.kind === 'signedOut') {
    return (
      <main>
        <h1>Travel Assistant</h1>
        {auth.error && <p role="alert">{auth.error}</p>}
        <button onClick={() => void signIn()}>Sign in with Google</button>
      </main>
    );
  }

  return (
    <main>
      <h1>Travel Assistant</h1>
      <p>Signed in as {auth.user.profile.email}</p>
      <button onClick={() => void callApi()}>Call API</button>
      <button onClick={() => void signOut()}>Sign out</button>
      {apiResult && <pre>{apiResult}</pre>}
    </main>
  );
}

export default App;
