import Fastify from 'fastify';
import { env } from './env.ts';
import { pool } from './db.ts';
import { chatRoutes } from './chat-routes.ts';
import { errorHandler } from './error-handler.ts';
import { runMigrations } from './migrate.ts';
import { authPlugin } from './auth.ts';
import { requestLogSerializer } from './client-ip.ts';
import { originGuard } from './origin-guard.ts';
import { limitsPlugin } from './rate-limits.ts';
import { onShutdown } from './shutdown.ts';
import { closeVectorStore } from './vector-store.ts';
import { shutdownTelemetry } from './telemetry.ts';

const app = Fastify({
  logger: { serializers: { req: requestLogSerializer(env.ORIGIN_SECRET) } },
  // Trust only the proxies in front of us, so req.ip is not a value the client sent itself.
  // None on Lambda: see clientIp.
  trustProxy: (_address, hop) => hop < env.TRUSTED_PROXY_HOPS,
});

app.setErrorHandler(errorHandler);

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
if (env.RUN_MIGRATIONS_ON_START) await runMigrations();
originGuard(app, env.ORIGIN_SECRET);
authPlugin(app);
await limitsPlugin(app, env.ORIGIN_SECRET);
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
