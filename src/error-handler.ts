import { STATUS_CODES } from 'node:http';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

/**
 * The client's mistakes keep their 4xx status (too many requests, a malformed body); anything else is
 * ours (500, logged). Only errors made by Fastify count as the client's: the ones from services we
 * call (Voyage, Claude) can carry a 4xx too, about our own request to them.
 */
export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof z.ZodError) {
    return reply.status(400).send({
      error: 'Validation error',
      issues: error.issues,
    });
  }
  const { code, statusCode } = error;
  if (code?.startsWith('FST_') && statusCode && statusCode >= 400 && statusCode < 500) {
    return reply.status(statusCode).send({ error: STATUS_CODES[statusCode] });
  }
  request.log.error(error);
  return reply.status(500).send({
    error: 'Internal server error',
  });
}
