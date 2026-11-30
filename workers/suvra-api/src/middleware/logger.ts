import type { MiddlewareHandler } from 'hono';
import type { LogSink } from '../lib/logger';
import { createLogger } from '../lib/logger';
import type { AppContextEnv } from '../types/api';

export function createLoggerMiddleware(sink?: LogSink): MiddlewareHandler<AppContextEnv> {
  const logger = createLogger(sink);

  return async (c, next) => {
    const startedAt = Date.now();
    await next();

    const durationMs = Date.now() - startedAt;
    const requestId = c.get('requestId');
    const environment = c.env.APP_ENV || 'local';
    const path = new URL(c.req.url).pathname;

    logger.info('http.request.completed', requestId, {
      method: c.req.method,
      path,
      status: c.res.status,
      durationMs,
      environment,
    });
  };
}
