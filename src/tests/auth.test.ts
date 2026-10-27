import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import Fastify from 'fastify';
import { SignJWT, UnsecuredJWT, exportJWK, generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';

const KID = 'pool-key-1';
const CLIENT_ID = 'travel-web';

const poolKeys = await generateKeyPair('RS256');
const foreignKeys = await generateKeyPair('RS256');
const publicJwk = { ...(await exportJWK(poolKeys.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };

const jwksServer = createServer((req, res) => {
  if (req.url !== '/.well-known/jwks.json') {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ keys: [publicJwk] }));
});
await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
const address = jwksServer.address();
assert.ok(address !== null && typeof address === 'object');
const ISSUER = `http://127.0.0.1:${address.port}`;

after(() => {
  jwksServer.closeAllConnections();
  jwksServer.close();
});

mock.module('../env.ts', {
  namedExports: { env: { AUTH_ISSUER: ISSUER, AUTH_CLIENT_ID: CLIENT_ID } },
});

const { authPlugin, verifyAccessToken } = await import('../auth.ts');

const accessClaims = { token_use: 'access', client_id: CLIENT_ID, sub: 'user-123' };

function signToken(
  claims: JWTPayload,
  { key = poolKeys.privateKey, issuer = ISSUER, expiresIn = '1h' } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(issuer)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);
}

function buildApp(logLines: string[] = []) {
  const app = Fastify({
    logger: {
      level: 'info',
      stream: {
        write(line: string) {
          logLines.push(line);
        },
      },
    },
  });
  authPlugin(app);
  app.get('/health', () => ({ ok: true }));
  app.get('/api/me', (req) => ({ userId: req.userId }));
  return app;
}

await test('a valid access token for this app yields its subject', async () => {
  assert.equal(await verifyAccessToken(await signToken(accessClaims)), 'user-123');
});

await test('a token that is not an access token is refused', async () => {
  const idToken = await signToken({ ...accessClaims, token_use: 'id' });
  assert.equal(await verifyAccessToken(idToken), null);
  const noUse = await signToken({ client_id: CLIENT_ID, sub: 'user-123' });
  assert.equal(await verifyAccessToken(noUse), null);
});

await test('a token issued to another app is refused', async () => {
  const other = await signToken({ ...accessClaims, client_id: 'someone-else' });
  assert.equal(await verifyAccessToken(other), null);
  const audOnly = await signToken({ token_use: 'access', aud: CLIENT_ID, sub: 'user-123' });
  assert.equal(await verifyAccessToken(audOnly), null);
});

await test('a token without a subject is refused', async () => {
  assert.equal(await verifyAccessToken(await signToken({ ...accessClaims, sub: '' })), null);
  const { sub: _sub, ...withoutSub } = accessClaims;
  assert.equal(await verifyAccessToken(await signToken(withoutSub)), null);
});

await test('a token from another issuer is rejected', async () => {
  const token = await signToken(accessClaims, { issuer: 'https://evil.example.com' });
  await assert.rejects(verifyAccessToken(token), {
    code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
    claim: 'iss',
  });
});

await test('an expired token is rejected', async () => {
  const token = await signToken(accessClaims, { expiresIn: '-1m' });
  await assert.rejects(verifyAccessToken(token), { code: 'ERR_JWT_EXPIRED' });
});

await test('a token signed by a key outside the pool is rejected', async () => {
  const token = await signToken(accessClaims, { key: foreignKeys.privateKey });
  await assert.rejects(verifyAccessToken(token), { code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
});

await test('only RS256 is accepted, not HMAC or unsigned tokens', async () => {
  const hmac = await new SignJWT(accessClaims)
    .setProtectedHeader({ alg: 'HS256', kid: KID })
    .setIssuer(ISSUER)
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode('a-shared-secret-of-at-least-32-bytes!'));
  await assert.rejects(verifyAccessToken(hmac), { code: 'ERR_JOSE_ALG_NOT_ALLOWED' });
  const unsigned = new UnsecuredJWT(accessClaims)
    .setIssuer(ISSUER)
    .setExpirationTime('1h')
    .encode();
  await assert.rejects(verifyAccessToken(unsigned), { code: 'ERR_JOSE_ALG_NOT_ALLOWED' });
});

await test('a request without a token gets 401 unauthorized', async () => {
  const app = buildApp();
  const res = await app.inject({ method: 'GET', url: '/api/me' });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.json(), { error: 'unauthorized' });
  await app.close();
});

await test('every failed check answers 401 invalid_token', async () => {
  const app = buildApp();
  const badTokens = [
    'not-a-jwt',
    await signToken({ ...accessClaims, token_use: 'id' }),
    await signToken({ ...accessClaims, client_id: 'someone-else' }),
    await signToken({ ...accessClaims, sub: '' }),
    await signToken(accessClaims, { issuer: 'https://evil.example.com' }),
    await signToken(accessClaims, { expiresIn: '-1m' }),
    await signToken(accessClaims, { key: foreignKeys.privateKey }),
  ];
  for (const token of badTokens) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: 'invalid_token' });
  }
  await app.close();
});

await test('a rejected token is never written to the logs', async () => {
  const logLines: string[] = [];
  const app = buildApp(logLines);
  const expired = await signToken(accessClaims, { expiresIn: '-1m' });
  const res = await app.inject({
    method: 'GET',
    url: '/api/me',
    headers: { authorization: `Bearer ${expired}` },
  });
  assert.equal(res.statusCode, 401);
  await app.close();
  const logs = logLines.join('');
  assert.match(logs, /token rejected/);
  assert.match(logs, /ERR_JWT_EXPIRED/);
  assert.ok(!logs.includes(expired));
  assert.ok(!logs.includes(expired.split('.')[2] ?? expired));
});

await test('/health is reachable without a token', async () => {
  const app = buildApp();
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  await app.close();
});

await test('a valid token reaches the handler with the subject as the user id', async () => {
  const logLines: string[] = [];
  const app = buildApp(logLines);
  const token = await signToken(accessClaims);
  const res = await app.inject({
    method: 'GET',
    url: '/api/me',
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { userId: 'user-123' });
  await app.close();
  assert.ok(!logLines.join('').includes(token));
});
