import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { z } from 'zod';
import { clientIp, requestLogSerializer } from '../client-ip.ts';
import { ORIGIN_SECRET_HEADER, originGuard } from '../origin-guard.ts';

const SECRET = 'a'.repeat(32);
const PEER = '127.0.0.1';
const VIEWER = '203.0.113.7';
const FORGED = '198.51.100.1';

const LogLine = z.object({ req: z.object({ url: z.string(), remoteAddress: z.string() }) });

async function seenAddress(secret: string | undefined, headers: Record<string, string>) {
  const lines: string[] = [];
  const app = Fastify({
    logger: {
      serializers: { req: requestLogSerializer(secret) },
      stream: new Writable({
        write(chunk: Buffer, _encoding, done) {
          lines.push(chunk.toString());
          done();
        },
      }),
    },
  });
  originGuard(app, secret);
  app.get('/', (req) => ({ ip: clientIp(req, secret) }));
  const res = await app.inject({ url: '/', remoteAddress: PEER, headers });
  await app.close();
  const logged = lines.map((line) => LogLine.safeParse(JSON.parse(line))).find((l) => l.success);
  return {
    status: res.statusCode,
    used: z.object({ ip: z.string().optional() }).parse(res.json()).ip,
    logged: logged?.data?.req.remoteAddress,
  };
}

const viaCloudFront = { [ORIGIN_SECRET_HEADER]: SECRET, 'x-forwarded-for': FORGED };

await test('behind CloudFront the client is the address CloudFront saw, also in the logs', async () => {
  const seen = await seenAddress(SECRET, { ...viaCloudFront, 'x-viewer-ip': VIEWER });
  assert.deepEqual(seen, { status: 200, used: VIEWER, logged: VIEWER });
});

await test('a missing or unusable header falls back to the connection, not to a claim', async () => {
  const peer = { status: 200, used: PEER, logged: PEER };
  assert.deepEqual(await seenAddress(SECRET, viaCloudFront), peer);
  assert.deepEqual(await seenAddress(SECRET, { ...viaCloudFront, 'x-viewer-ip': 'abc' }), peer);
});

await test('a caller that skips CloudFront is refused, and cannot choose the address in the logs', async () => {
  const refused = { status: 403, used: undefined, logged: PEER };
  assert.deepEqual(await seenAddress(SECRET, { 'x-viewer-ip': FORGED }), refused);
  const wrongSecret = { [ORIGIN_SECRET_HEADER]: 'wrong', 'x-viewer-ip': FORGED };
  assert.deepEqual(await seenAddress(SECRET, wrongSecret), refused);
});

await test('without CloudFront in front, the header is only a claim', async () => {
  const seen = await seenAddress(undefined, { 'x-viewer-ip': FORGED });
  assert.deepEqual(seen, { status: 200, used: PEER, logged: PEER });
});
