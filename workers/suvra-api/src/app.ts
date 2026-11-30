import { Hono } from 'hono';
import { validateRuntimeConfig } from './config/env';
import { createZeroTrustJwtVerifier, type ZeroTrustJwtVerifier } from './lib/auth/jwt';
import { ApiError, jsonErrorResponse } from './lib/errors';
import type { LogSink } from './lib/logger';
import { createLogger } from './lib/logger';
import {
  CompositeSecurityAuditSink,
  StructuredLogSecurityAuditSink,
  type SecurityAuditSink,
} from './lib/security/audit';
import { InMemoryIdempotencyAdapter, type IdempotencyAdapter } from './lib/security/idempotency';
import {
  InMemorySlidingWindowRateLimiter,
  RATE_LIMIT_POLICIES,
  type RateLimiterAdapter,
} from './lib/security/rateLimit';
import { createTurnstileVerifier, type TurnstileVerifier } from './lib/security/turnstile';
import { bodyLimitMiddleware } from './middleware/bodyLimit';
import { createCorsMiddleware } from './middleware/cors';
import { createLoggerMiddleware } from './middleware/logger';
import { createRateLimitMiddleware } from './middleware/rateLimit';
import { requestIdMiddleware } from './middleware/requestId';
import { securityHeadersMiddleware } from './middleware/securityHeaders';
import { createAdminSecurityRoutes } from './routes/adminSecurity';
import { healthRoutes } from './routes/health';
import { createSecurityCheckRoutes } from './routes/securityCheck';
import { versionRoutes } from './routes/version';
import type { AppContextEnv } from './types/api';

export interface CreateAppOptions {
  logSink?: LogSink;
  auditSink?: SecurityAuditSink;
  rateLimiter?: RateLimiterAdapter;
  idempotencyAdapter?: IdempotencyAdapter;
  turnstileVerifier?: TurnstileVerifier;
  jwtVerifier?: ZeroTrustJwtVerifier;
}

export function createApp(options?: CreateAppOptions): Hono<AppContextEnv> {
  const app = new Hono<AppContextEnv>();
  const logger = createLogger(options?.logSink);
  const structuredAuditSink = new StructuredLogSecurityAuditSink(options?.logSink);
  const auditSink: SecurityAuditSink = options?.auditSink
    ? new CompositeSecurityAuditSink([options.auditSink, structuredAuditSink])
    : structuredAuditSink;

  const rateLimiter = options?.rateLimiter ?? new InMemorySlidingWindowRateLimiter();
  const idempotencyAdapter = options?.idempotencyAdapter ?? new InMemoryIdempotencyAdapter();
  const turnstileVerifier = options?.turnstileVerifier ?? createTurnstileVerifier();
  const jwtVerifier = options?.jwtVerifier ?? createZeroTrustJwtVerifier();

  app.use('*', requestIdMiddleware);
  app.use('*', securityHeadersMiddleware);
  app.use('*', createLoggerMiddleware(options?.logSink));

  app.use('*', async (c, next) => {
    const runtimeConfig = validateRuntimeConfig(c.env ?? {});
    c.set('runtimeConfig', runtimeConfig);
    await next();
  });

  app.use('*', createCorsMiddleware({ auditSink }));
  app.use('*', bodyLimitMiddleware);

  const metaRateLimit = createRateLimitMiddleware({
    adapter: rateLimiter,
    policy: RATE_LIMIT_POLICIES.health,
    auditSink,
  });
  app.use('/api/health', metaRateLimit);
  app.use('/api/version', metaRateLimit);

  app.route('/api', healthRoutes);
  app.route('/api', versionRoutes);
  app.route(
    '/api',
    createSecurityCheckRoutes({
      rateLimiter,
      idempotencyAdapter,
      turnstileVerifier,
      auditSink,
    })
  );
  app.route(
    '/api',
    createAdminSecurityRoutes({
      jwtVerifier,
      rateLimiter,
      auditSink,
    })
  );

  app.notFound((c) => {
    return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Requested API endpoint was not found.');
  });

  app.onError((err, c) => {
    const requestId = c.get('requestId') || 'req-unavailable';

    if (err instanceof ApiError) {
      logger.warn('http.request.rejected', requestId, {
        code: err.code,
        status: err.status,
        routeScope: c.get('routeScope'),
      });
      return jsonErrorResponse(c, err.status, err.code, err.message, err.details);
    }

    logger.error('http.request.unhandled_error', requestId, {
      code: 'INTERNAL_ERROR',
      routeScope: c.get('routeScope'),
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
