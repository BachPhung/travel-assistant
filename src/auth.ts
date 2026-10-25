import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { env } from './env.ts';

const ISSUER = env.AUTH_ISSUER;
const CLIENT_ID = env.AUTH_CLIENT_ID;
const jwks = createRemoteJWKSet(new URL(`${env.AUTH_ISSUER}/.well-known/jwks.json`));

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

/**
 * Verifies a Cognito access token and returns the user id (`sub`), or null if it is not one.
 * Access tokens carry `client_id` instead of `aud`, so the client is checked by hand.
 */
export async function verifyAccessToken(token: string): Promise<string | null> {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: ISSUER,
    algorithms: ['RS256'],
  });
  const isAccessTokenForThisApp = payload.token_use === 'access' && payload.client_id === CLIENT_ID;
  if (!isAccessTokenForThisApp) return null;
  return typeof payload.sub === 'string' && payload.sub !== '' ? payload.sub : null;
}

export function authPlugin(app: FastifyInstance) {
  app.decorateRequest('userId', '');
  app.addHook('preHandler', async (req: FastifyRequest, res) => {
    if (req.routeOptions.url === '/health') return;
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) {
      return res.status(401).send({ error: 'unauthorized' });
    }
    try {
      const userId = await verifyAccessToken(token);
      if (!userId) return res.status(401).send({ error: 'invalid_token' });
      req.userId = userId;
    } catch (err) {
      // Bad or expired tokens are expected: log why, never the token itself
      const reason = err instanceof errors.JOSEError ? err.code : 'unknown';
      req.log.info({ reason }, 'token rejected');
      return res.status(401).send({ error: 'invalid_token' });
    }
  });
}
