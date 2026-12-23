import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';
import { cameThroughCloudFront } from './origin-guard.ts';

/** Set by CloudFront to the address that connected to it; see infra/lib/web-stack.ts */
const VIEWER_IP_HEADER = 'x-viewer-ip';

/** The address CloudFront says connected to it, or null when it did not say */
export function viewerIp(req: FastifyRequest): string | null {
  const sent = req.headers[VIEWER_IP_HEADER];
  return typeof sent === 'string' && isIP(sent) ? sent : null;
}

/**
 * The client's address. On Lambda X-Forwarded-For holds only what the client itself sent, so it is
 * not used there. CloudFront's own header is trusted only on a request CloudFront forwarded: anyone
 * else could have written it, and a request is logged before originGuard refuses it.
 */
export const clientIp = (req: FastifyRequest, originSecret: string | undefined): string =>
  (cameThroughCloudFront(req, originSecret) ? viewerIp(req) : null) ?? req.ip;

/** Fastify's own request log line, with clientIp as the address */
export const requestLogSerializer =
  (originSecret: string | undefined) => (req: FastifyRequest) => ({
    method: req.method,
    url: req.url,
    host: req.host,
    remoteAddress: clientIp(req, originSecret),
    remotePort: req.socket.remotePort,
  });
