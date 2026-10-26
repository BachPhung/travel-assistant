import Fastify from 'fastify';
import { env } from './env.ts';
import { pool } from './db.ts';
import { z } from 'zod';
import { chatRoutes } from './chat-routes.ts';
import { runMigrations } from './migrate.ts';
import { authPlugin } from './auth.ts';
import { limitsPlugin } from './rate-limits.ts';
import { onShutdown } from './shutdown.ts';
import { closeVectorStore } from './vector-store.ts';
import { shutdownTelemetry } from './telemetry.ts';

const app = Fastify({
  logger: true,
  // Trust only the first hop (the ALB): req.ip is the address it appended to X-Forwarded-For,
  // not values the client sent itself. Add one hop per extra proxy (e.g. CloudFront).
  trustProxy: (_address, hop) => hop < 1,
});

app.setErrorHandler((error, request, reply) => {
  if (error instanceof z.ZodError) {
    return reply.status(400).send({
      error: 'Validation error',
      issues: error.issues,
    });
  }
  request.log.error(error);
  return reply.status(500).send({
    error: 'Internal server error',
  });
});

app.get('/health', async (_, reply) => {
  await pool.query('SELECT 1');
  return reply.status(200).send({
    status: 'ok',
  });
});

// Order matters: stop taking requests and let in-flight ones finish (this also runs the onClose
// hooks, e.g. the graph's store pool), then close the shared DB pool, then flush telemetry last so
// the final requests' traces are included
onShutdown(async () => {
  await app.close();
  await closeVectorStore();
  await shutdownTelemetry();
}, app.log);

// Schema first: a failed migration throws here and the process exits before serving traffic
await runMigrations();
authPlugin(app);
await limitsPlugin(app);
await app.register(chatRoutes, { prefix: '/api' });

await app
  .listen({ port: env.PORT, host: '0.0.0.0' })
  .then((address) => {
    app.log.info(`Server is running on ${address}`);
  })
  .catch((error) => {
    app.log.error(error);
    process.exit(1);
  });
