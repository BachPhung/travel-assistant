import { UserManager, type User } from 'oidc-client-ts';
import { AUTH } from './config';

const APP_URL = `${window.location.origin}/`;

const userManager = new UserManager({
  authority: AUTH.issuer, // reads Cognito's /.well-known/openid-configuration
  client_id: AUTH.clientId,
  redirect_uri: APP_URL,
  response_type: 'code', // authorization code + PKCE (the library adds PKCE itself)
  scope: 'openid email',
  automaticSilentRenew: true, // renews with the refresh token shortly before the access token expires
});

/** Calls back when the session changes in the background (token renewed, renewal failed); returns an unsubscribe */
export function onSessionChange(
  onSignedIn: (user: User) => void,
  onExpired: () => void,
): () => void {
  userManager.events.addUserLoaded(onSignedIn);
  userManager.events.addSilentRenewError(onExpired);
  return () => {
    userManager.events.removeUserLoaded(onSignedIn);
    userManager.events.removeSilentRenewError(onExpired);
  };
}

// Runs once per page load, even though React StrictMode mounts components twice in dev:
// a second signinRedirectCallback() would fail with "No matching state found in storage".
let initialUser: Promise<User | null> | undefined;
export function loadInitialUser(): Promise<User | null> {
  initialUser ??= completeSignIn();
  return initialUser;
}

async function completeSignIn(): Promise<User | null> {
  const params = new URLSearchParams(window.location.search);
  if (params.has('code') && params.has('state')) {
    const user = await userManager.signinRedirectCallback();
    // Drop ?code=&state= so a reload doesn't try to redeem the same code again
    window.history.replaceState(null, '', window.location.pathname);
    return user;
  }
  if (params.has('error')) {
    window.history.replaceState(null, '', window.location.pathname);
    throw new Error(params.get('error_description') ?? params.get('error') ?? 'Sign-in failed');
  }
  return validUser();
}

// The stored user, renewed with the refresh token if its access token has expired; null = signed out
async function validUser(): Promise<User | null> {
  const user = await userManager.getUser();
  if (!user) return null;
  if (!user.expired) return user;
  try {
    return await userManager.signinSilent();
  } catch {
    await userManager.removeUser(); // refresh token expired or revoked: sign in again
    return null;
  }
}

/** The access token for `Authorization: Bearer`, or null when signed out */
export async function getAccessToken(): Promise<string | null> {
  return (await validUser())?.access_token ?? null;
}

export function signIn(): Promise<void> {
  return userManager.signinRedirect();
}

// Cognito publishes no end_session_endpoint, so signoutRedirect() doesn't work: forget the
// tokens locally, then end the Cognito session with its own /logout URL
export async function signOut(): Promise<void> {
  await userManager.removeUser();
  const url = new URL('/logout', AUTH.domain);
  url.searchParams.set('client_id', AUTH.clientId);
  url.searchParams.set('logout_uri', APP_URL);
  window.location.assign(url);
}
