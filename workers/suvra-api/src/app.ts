import { Hono, type Context } from 'hono';
import { validateRuntimeConfig } from './config/env';
import { createDatabaseClient } from './db/client';
import { D1SecurityAuditSink } from './db/repositories/auditLogsRepository';
import { D1IdempotencyAdapter } from './db/repositories/idempotencyRepository';
import { createZeroTrustJwtVerifier, type ZeroTrustJwtVerifier } from './lib/auth/jwt';
import { isValidD1DatabaseBinding } from './lib/db/boundary';
import { ApiError, jsonErrorResponse } from './lib/errors';
import type { LogSink } from './lib/logger';
import { createLogger } from './lib/logger';
import {
  CompositeSecurityAuditSink,
  StructuredLogSecurityAuditSink,
  type SecurityAuditEvent,
  type SecurityAuditSink,
} from './lib/security/audit';
import { InMemoryIdempotencyAdapter, type IdempotencyAdapter } from './lib/security/idempotency';
import {
  CloudflareBindingRateLimiter,
  InMemorySlidingWindowRateLimiter,
  RATE_LIMIT_POLICIES,
  type RateLimiterAdapter,
} from './lib/security/rateLimit';
import { createTurnstileVerifier, type TurnstileVerifier } from './lib/security/turnstile';
import type { AssistantProvider } from './lib/assistant/providerAdapter';
import type { EnquiryNotificationAdapter } from './lib/notifications/enquiryNotifier';
import { bodyLimitMiddleware } from './middleware/bodyLimit';
import { createCorsMiddleware } from './middleware/cors';
import { createLoggerMiddleware } from './middleware/logger';
import { createRateLimitMiddleware } from './middleware/rateLimit';
import { requestIdMiddleware } from './middleware/requestId';
import { securityHeadersMiddleware } from './middleware/securityHeaders';
import { createAdminAiKnowledgeRoutes } from './routes/adminAiKnowledge';
import { createAdminArticleRoutes } from './routes/adminArticles';
import { createAdminAssistantRoutes } from './routes/adminAssistant';
import { createAdminAuditRoutes } from './routes/adminAudit';
import { createAdminCaseStudyRoutes } from './routes/adminCaseStudies';
import { createAdminEnquiryRoutes } from './routes/adminEnquiries';
import { createAdminMediaRoutes } from './routes/adminMedia';
import { createAdminOverviewRoutes } from './routes/adminOverview';
import { createAdminPricingRoutes } from './routes/adminPricing';
import { createAdminSecurityRoutes } from './routes/adminSecurity';
import { createChatRoutes } from './routes/chat';
import { createEnquiryRoutes } from './routes/enquiries';
import { healthRoutes } from './routes/health';
import { createPublicArticleRoutes } from './routes/publicArticles';
import { createPublicCaseStudyRoutes } from './routes/publicCaseStudies';
import { createPublicMediaRoutes } from './routes/publicMedia';
import { createPublicPricingRoutes } from './routes/publicPricing';
import { createReadyRoutes } from './routes/ready';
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
  notificationAdapter?: EnquiryNotificationAdapter;
  assistantProvider?: AssistantProvider;
  allowDiagnosticRoutesInIsolatedTest?: boolean;
  allowTestAdaptersForTesting?: boolean;
}

class ResilientD1SecurityAuditSink implements SecurityAuditSink {
  private readonly sink: D1SecurityAuditSink;
  private readonly logger: ReturnType<typeof createLogger>;

  constructor(d1: D1Database, logger: ReturnType<typeof createLogger>) {
    this.sink = new D1SecurityAuditSink(createDatabaseClient(d1));
    this.logger = logger;
  }

  async record(event: SecurityAuditEvent): Promise<void> {
    try {
      await this.sink.record(event);
    } catch {
      this.logger.warn('db.audit.write_failed', event.requestId, {
        eventType: event.eventType,
        target: event.target,
      });
    }
  }
}

export function createApp(options?: CreateAppOptions): Hono<AppContextEnv> {
  const app = new Hono<AppContextEnv>();
  const logger = createLogger(options?.logSink);
  const structuredAuditSink = new StructuredLogSecurityAuditSink(options?.logSink);
  const baseAuditSink: SecurityAuditSink = options?.auditSink
    ? new CompositeSecurityAuditSink([options.auditSink, structuredAuditSink])
    : structuredAuditSink;

  const fallbackLocalRateLimiter = new InMemorySlidingWindowRateLimiter();
  const fallbackLocalIdempotency = new InMemoryIdempotencyAdapter();
  const turnstileVerifier = options?.turnstileVerifier ?? createTurnstileVerifier();
  const jwtVerifier = options?.jwtVerifier ?? createZeroTrustJwtVerifier();

  const resolveRateLimiter = (c: Context<AppContextEnv>): RateLimiterAdapter => {
    if (options?.rateLimiter) {
      return options.rateLimiter;
    }

    if (c.env?.RATE_LIMITER && typeof c.env.RATE_LIMITER.limit === 'function') {
      return new CloudflareBindingRateLimiter(c.env.RATE_LIMITER);
    }

    const config = c.get('runtimeConfig');
    if (config.appEnv === 'local' || options?.allowTestAdaptersForTesting === true) {
      return fallbackLocalRateLimiter;
    }

    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Distributed Cloudflare rate limiter binding is required in staging and production.'
    );
  };

  const resolveIdempotencyAdapter = (c: Context<AppContextEnv>): IdempotencyAdapter => {
    if (options?.idempotencyAdapter) {
      return options.idempotencyAdapter;
    }

    if (isValidD1DatabaseBinding(c.env?.DB)) {
      return new D1IdempotencyAdapter(createDatabaseClient(c.env.DB));
    }

    const config = c.get('runtimeConfig');
    if (config.appEnv === 'local' || options?.allowTestAdaptersForTesting === true) {
      return fallbackLocalIdempotency;
    }

    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'D1 database binding is required for persistent idempotency in staging and production.'
    );
  };

  app.use('*', requestIdMiddleware);
  app.use('*', securityHeadersMiddleware);
  app.use('*', createLoggerMiddleware(options?.logSink));

  app.use('*', async (c, next) => {
    const runtimeConfig = validateRuntimeConfig(c.env ?? {});
    c.set('runtimeConfig', runtimeConfig);

    if (isValidD1DatabaseBinding(c.env?.DB)) {
      const sinks: SecurityAuditSink[] = [];
      if (options?.auditSink) {
        sinks.push(options.auditSink);
      }
      sinks.push(structuredAuditSink);
      sinks.push(new ResilientD1SecurityAuditSink(c.env.DB, logger));
      c.set('requestAuditSink', new CompositeSecurityAuditSink(sinks));
    } else {
      c.set('requestAuditSink', baseAuditSink);
    }

    await next();
  });

  app.use(
    '*',
    createCorsMiddleware({
      auditSink: baseAuditSink,
      ...(options?.allowDiagnosticRoutesInIsolatedTest !== undefined
        ? { allowDiagnosticRoutesInIsolatedTest: options.allowDiagnosticRoutesInIsolatedTest }
        : {}),
    })
  );
  app.use('*', bodyLimitMiddleware);

  const metaRateLimit = createRateLimitMiddleware({
    resolveAdapter: resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.health,
    auditSink: baseAuditSink,
  });
  app.use('/api/health', metaRateLimit);
  app.use('/api/ready', metaRateLimit);
  app.use('/api/version', metaRateLimit);

  app.route('/api', healthRoutes);
  app.route('/api', createReadyRoutes({ auditSink: baseAuditSink }));
  app.route('/api', versionRoutes);
  app.route(
    '/api',
    createPublicPricingRoutes({
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createPublicArticleRoutes({
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createPublicCaseStudyRoutes({
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createPublicMediaRoutes({
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createSecurityCheckRoutes({
      resolveRateLimiter,
      resolveIdempotencyAdapter,
      turnstileVerifier,
      auditSink: baseAuditSink,
      ...(options?.allowDiagnosticRoutesInIsolatedTest !== undefined
        ? { allowDiagnosticRoutesInIsolatedTest: options.allowDiagnosticRoutesInIsolatedTest }
        : {}),
    })
  );
  app.route(
    '/api',
    createEnquiryRoutes({
      resolveRateLimiter,
      turnstileVerifier,
      auditSink: baseAuditSink,
      ...(options?.notificationAdapter
        ? { notificationAdapter: options.notificationAdapter }
        : {}),
    })
  );
  app.route(
    '/api',
    createAdminEnquiryRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminPricingRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminArticleRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminCaseStudyRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminMediaRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminAuditRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createChatRoutes({
      resolveRateLimiter,
      turnstileVerifier,
      auditSink: baseAuditSink,
      ...(options?.assistantProvider ? { assistantProvider: options.assistantProvider } : {}),
    })
  );
  app.route(
    '/api',
    createAdminAssistantRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminAiKnowledgeRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminOverviewRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
    })
  );
  app.route(
    '/api',
    createAdminSecurityRoutes({
      jwtVerifier,
      resolveRateLimiter,
      auditSink: baseAuditSink,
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
