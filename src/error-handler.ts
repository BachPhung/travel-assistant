import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

/** A malformed request is the client's mistake (400); anything else is ours (500, logged) */
export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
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
}
