import Fastify from 'fastify';
import { env } from './env.ts';
import { pool } from './db.ts';
import { z } from 'zod';
import { answer } from './rag.ts';
import { chatRoutes } from './chat-routes.ts';
import { runMigrations } from './migrate.ts';
import { authPlugin } from './auth.ts';
import { limitsPlugin } from './rate-limits.ts';

const app = Fastify({
  logger: true,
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

app.get('/destinations', async (request, reply) => {
  const { country } = z.object({ country: z.string().optional() }).parse(request.query);
  const { rows } = await pool.query(
    'SELECT id, name, country, best_months FROM destinations WHERE country = $1',
    [country ?? null],
  );
  return reply.status(200).send(rows);
});

app.post('/ask', async (req, _) => {
  const { question } = z.object({ question: z.string().min(3).max(1000) }).parse(req.body);
  return answer(question);
});

// Schema first: a failed migration throws here and the process exits before serving traffic
await runMigrations();
authPlugin(app);
await limitsPlugin(app);
await app.register(chatRoutes);

await app
  .listen({ port: env.PORT, host: '0.0.0.0' })
  .then((address) => {
    app.log.info(`Server is running on ${address}`);
  })
  .catch((error) => {
    app.log.error(error);
    process.exit(1);
  });
