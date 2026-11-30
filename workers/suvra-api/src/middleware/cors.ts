import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { AppContextEnv } from '../types/api';

const ALLOWED_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, X-Request-Id, Idempotency-Key';

export const corsMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const origin = c.req.header('Origin')?.trim();
  c.header('Vary', 'Origin');

  if (!origin) {
    if (c.req.method === 'OPTIONS') {
      c.header('Allow', ALLOWED_METHODS);
      return c.body(null, 204);
    }
    await next();
    return;
  }

  const runtimeConfig = c.get('runtimeConfig');
  const isAllowed = runtimeConfig.allowedOrigins.includes(origin);

  if (!isAllowed) {
    throw new ApiError(403, 'FORBIDDEN', 'Origin is not permitted by CORS policy.');
  }

  c.header('Access-Control-Allow-Origin', origin);
  c.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
  c.header('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  c.header('Access-Control-Expose-Headers', 'X-Request-Id');
  c.header('Access-Control-Max-Age', '600');

  if (c.req.method === 'OPTIONS') {
    return c.body(null, 204);
  }

  await next();
  return;
};
