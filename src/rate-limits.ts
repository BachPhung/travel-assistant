import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';

export async function limitsPlugin(app: FastifyInstance) {
  await app.register(rateLimit, {
    max: 20, // max 20 requests
    timeWindow: '1 minute', // per minute
    hook: 'preHandler',
    keyGenerator: (req) => req.userId || req.ip, // by userId or IP
  });
}
