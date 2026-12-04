import type { MiddlewareHandler } from 'hono';
import type { AppContextEnv } from '../types/api';

export const securityHeadersMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  await next();

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  if (!c.res.headers.has('Cross-Origin-Resource-Policy')) {
    c.header('Cross-Origin-Resource-Policy', 'same-site');
  }
  if (!c.res.headers.has('Cache-Control')) {
    c.header('Cache-Control', 'no-store');
  }
};
