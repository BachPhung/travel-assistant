import type { FastifyInstance } from 'fastify';
import rateLimit, { normalizeIP } from '@fastify/rate-limit';
import { clientIp, viewerIp } from './client-ip.ts';

/** originSecret: set where CloudFront is in front, with originGuard registered before this */
export async function limitsPlugin(app: FastifyInstance, originSecret?: string) {
  let warned = false; // once per process: a warning per request would flood the logs

  await app.register(rateLimit, {
    max: 100, // per IP: blocks floods, never a real user
    timeWindow: '1 minute',
    hook: 'onRequest', // before auth, so requests without a token are limited too
    allowList: (req) => req.routeOptions.url === '/health', // polled by health checks
    // The plugin's own error has no code, and errorHandler tells Fastify's errors by theirs
    errorResponseBuilder: (_req, { statusCode, after }) =>
      Object.assign(new Error(`Rate limit exceeded, retry in ${after}`), {
        statusCode,
        code: 'FST_ERR_RATE_LIMIT',
      }),
    keyGenerator: (req) => {
      if (originSecret && !warned && !viewerIp(req)) {
        warned = true;
        req.log.warn('CloudFront sent no client address: all clients now share one rate limit');
      }
      return normalizeIP(clientIp(req, originSecret)); // one count per IPv6 network
    },
  });
}
