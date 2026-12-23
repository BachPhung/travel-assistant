import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';

export const ORIGIN_SECRET_HEADER = 'x-origin-secret';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Whether CloudFront forwarded this request: only it knows the secret */
export function cameThroughCloudFront(req: FastifyRequest, secret: string | undefined): boolean {
  const sent = req.headers[ORIGIN_SECRET_HEADER];
  return (
    secret !== undefined &&
    typeof sent === 'string' &&
    timingSafeEqual(digest(sent), digest(secret))
  );
}

/**
 * Refuses requests that did not come through CloudFront, which adds the secret header (and replaces
 * one a client sent). Without it a caller could reach the function URL directly, past everything
 * CloudFront does. Register it before the rate limit. No secret (local development): no check.
 */
export function originGuard(app: FastifyInstance, secret: string | undefined) {
  if (!secret) return;
  app.addHook('onRequest', async (req, reply) => {
    if (cameThroughCloudFront(req, secret)) return;
    return reply.status(403).send({ error: 'forbidden' });
  });
}
