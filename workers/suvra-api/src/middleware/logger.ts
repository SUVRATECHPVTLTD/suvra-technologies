import type { MiddlewareHandler } from 'hono';
import type { LogSink } from '../lib/logger';
import { createLogger } from '../lib/logger';
import type { AppContextEnv, RouteScope } from '../types/api';

export function resolveRouteScope(pathname: string): RouteScope {
  if (pathname === '/api/health' || pathname === '/api/version') {
    return 'public_meta';
  }
  if (pathname.startsWith('/api/admin')) {
    return 'admin_protected';
  }
  if (
    pathname.startsWith('/api/security') ||
    pathname.startsWith('/api/enquiries') ||
    pathname.startsWith('/api/contact') ||
    pathname.startsWith('/api/chat') ||
    pathname.startsWith('/api/pricing')
  ) {
    return 'public_intake';
  }
  return 'unknown';
}

export function createLoggerMiddleware(sink?: LogSink): MiddlewareHandler<AppContextEnv> {
  const logger = createLogger(sink);

  return async (c, next) => {
    const startedAt = Date.now();
    const pathname = new URL(c.req.url).pathname;
    const routeScope = resolveRouteScope(pathname);
    c.set('routeScope', routeScope);

    await next();

    const durationMs = Date.now() - startedAt;
    const requestId = c.get('requestId');
    const environment = c.env.APP_ENV || 'local';
    const actor = c.get('actor');
    const clientIpHash = c.get('clientIpHash');

    logger.info('http.request.completed', requestId, {
      method: c.req.method,
      path: pathname,
      routeScope,
      status: c.res.status,
      durationMs,
      environment,
      ...(routeScope === 'admin_protected' && actor ? { actorRole: actor.role } : {}),
      ...(clientIpHash ? { ipHashPrefix: clientIpHash.slice(0, 12) } : {}),
    });
  };
}
