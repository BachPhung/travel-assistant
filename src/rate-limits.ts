import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';

export async function limitsPlugin(app: FastifyInstance) {
  await app.register(rateLimit, {
    max: 100, // per IP: blocks floods, never a real user
    timeWindow: '1 minute',
    hook: 'onRequest', // before auth, so requests without a token are limited too
    allowList: (req) => req.routeOptions.url === '/health', // ALB health checks
  });
}
