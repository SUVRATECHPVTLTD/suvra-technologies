import { Hono } from 'hono';
import { validateRuntimeConfig } from './config/env';
import { ApiError, jsonErrorResponse } from './lib/errors';
import type { LogSink } from './lib/logger';
import { createLogger } from './lib/logger';
import { bodyLimitMiddleware } from './middleware/bodyLimit';
import { corsMiddleware } from './middleware/cors';
import { createLoggerMiddleware } from './middleware/logger';
import { requestIdMiddleware } from './middleware/requestId';
import { securityHeadersMiddleware } from './middleware/securityHeaders';
import { healthRoutes } from './routes/health';
import { versionRoutes } from './routes/version';
import type { AppContextEnv } from './types/api';

export interface CreateAppOptions {
  logSink?: LogSink;
}

export function createApp(options?: CreateAppOptions): Hono<AppContextEnv> {
  const app = new Hono<AppContextEnv>();
  const logger = createLogger(options?.logSink);

  app.use('*', requestIdMiddleware);
  app.use('*', securityHeadersMiddleware);
  app.use('*', createLoggerMiddleware(options?.logSink));

  app.use('*', async (c, next) => {
    const runtimeConfig = validateRuntimeConfig(c.env ?? {});
    c.set('runtimeConfig', runtimeConfig);
    await next();
  });

  app.use('*', corsMiddleware);
  app.use('*', bodyLimitMiddleware);

  app.route('/api', healthRoutes);
  app.route('/api', versionRoutes);

  app.notFound((c) => {
    return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Requested API endpoint was not found.');
  });

  app.onError((err, c) => {
    const requestId = c.get('requestId') || 'req-unavailable';

    if (err instanceof ApiError) {
      logger.warn('http.request.rejected', requestId, {
        code: err.code,
        status: err.status,
      });
      return jsonErrorResponse(c, err.status, err.code, err.message, err.details);
    }

    logger.error('http.request.unhandled_error', requestId, {
      code: 'INTERNAL_ERROR',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });

    return jsonErrorResponse(
      c,
      500,
      'INTERNAL_ERROR',
      'An unexpected internal server error occurred.'
    );
  });

  return app;
}
