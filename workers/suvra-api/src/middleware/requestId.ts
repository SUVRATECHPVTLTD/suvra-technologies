import type { MiddlewareHandler } from 'hono';
import type { AppContextEnv } from '../types/api';

const SAFE_CORRELATION_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * Generates an authoritative, unforgeable server UUIDv4 request ID on every request.
 * Untrusted client headers are never promoted into `X-Request-Id` or audit correlation IDs.
 */
export const requestIdMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const serverRequestId = crypto.randomUUID();
  const inboundCorrelation = (c.req.header('X-Correlation-Id') ?? c.req.header('X-Request-Id'))?.trim();

  c.set('requestId', serverRequestId);
  if (inboundCorrelation && SAFE_CORRELATION_ID_PATTERN.test(inboundCorrelation)) {
    c.set('clientCorrelationId', inboundCorrelation);
  }

  c.header('X-Request-Id', serverRequestId);
  await next();
  c.header('X-Request-Id', serverRequestId);
};
