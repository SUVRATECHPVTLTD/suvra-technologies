import type { MiddlewareHandler } from 'hono';
import type { LogSink } from '../lib/logger';
import { createLogger } from '../lib/logger';
import { resolveCanonicalRouteId, resolveRouteScope } from '../lib/security/routes';
import type { AppContextEnv } from '../types/api';

export { resolveRouteScope };

export function createLoggerMiddleware(sink?: LogSink): MiddlewareHandler<AppContextEnv> {
  const logger = createLogger(sink);

  return async (c, next) => {
    const startedAt = Date.now();
    const pathname = new URL(c.req.url).pathname;
    const routeScope = resolveRouteScope(pathname);
    c.set('routeScope', routeScope);
    c.set('canonicalRouteId', resolveCanonicalRouteId(pathname));

    await next();

    const durationMs = Date.now() - startedAt;
    const requestId = c.get('requestId');
    const environment = c.env?.APP_ENV || 'local';
    const actor = c.get('actor');
    const clientIpHash = c.get('clientIpHash');
    const canonicalRouteId = c.get('canonicalRouteId');

    logger.info('http.request.completed', requestId, {
      method: c.req.method,
      routeId: canonicalRouteId,
      routeScope,
      status: c.res.status,
      durationMs,
      environment,
      ...(routeScope === 'admin_protected' && actor ? { actorRole: actor.role } : {}),
      ...(clientIpHash ? { ipHashPrefix: clientIpHash.slice(0, 12) } : {}),
    });
  };
}
