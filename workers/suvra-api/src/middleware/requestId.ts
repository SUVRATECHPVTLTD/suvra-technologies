import type { MiddlewareHandler } from 'hono';
import type { AppContextEnv } from '../types/api';

const VALID_REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

export const requestIdMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const inboundId = c.req.header('X-Request-Id')?.trim();
  const requestId =
    inboundId && VALID_REQUEST_ID_PATTERN.test(inboundId) ? inboundId : crypto.randomUUID();

  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  await next();
  c.header('X-Request-Id', requestId);
};
