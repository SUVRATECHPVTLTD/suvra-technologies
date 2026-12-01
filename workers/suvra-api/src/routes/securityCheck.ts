import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { IdempotencyAdapter } from '../lib/security/idempotency';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import type { TurnstileVerifier } from '../lib/security/turnstile';
import { createIdempotencyMiddleware } from '../middleware/idempotency';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { createTurnstileMiddleware } from '../middleware/turnstile';
import type { AppContextEnv } from '../types/api';

const SecurityProbeSchema = z
  .object({
    probe: z.string().trim().min(1).max(120),
    turnstileToken: z.string().optional(),
  })
  .strict();

export interface SecurityCheckRoutesDeps {
  rateLimiter?: RateLimiterAdapter;
  resolveRateLimiter?: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  idempotencyAdapter?: IdempotencyAdapter;
  resolveIdempotencyAdapter?: (c: Context<AppContextEnv>) => IdempotencyAdapter;
  turnstileVerifier: TurnstileVerifier;
  auditSink?: SecurityAuditSink;
  allowDiagnosticRoutesInIsolatedTest?: boolean;
}

export function createSecurityCheckRoutes(
  deps: SecurityCheckRoutesDeps
): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const diagnosticGate = async (c: Context<AppContextEnv>, next: () => Promise<void>) => {
    const config = c.get('runtimeConfig');
    const isAllowed =
      config.appEnv === 'local' || deps.allowDiagnosticRoutesInIsolatedTest === true;
    if (!isAllowed) {
      return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Requested API endpoint was not found.');
    }
    await next();
    return;
  };

  const rateLimit = createRateLimitMiddleware({
    ...(deps.rateLimiter ? { adapter: deps.rateLimiter } : {}),
    ...(deps.resolveRateLimiter ? { resolveAdapter: deps.resolveRateLimiter } : {}),
    policy: RATE_LIMIT_POLICIES.securityCheck,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const idempotency = createIdempotencyMiddleware({
    ...(deps.idempotencyAdapter ? { adapter: deps.idempotencyAdapter } : {}),
    ...(deps.resolveIdempotencyAdapter
      ? { resolveAdapter: deps.resolveIdempotencyAdapter }
      : {}),
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const turnstile = createTurnstileMiddleware({
    verifier: deps.turnstileVerifier,
    expectedAction: 'security_verify',
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/security/verify-request', diagnosticGate);

  routes.post(
    '/security/verify-request',
    rateLimit,
    idempotency,
    turnstile,
    async (c) => {
      const payload = await parseSecureJsonBody(c, SecurityProbeSchema, {
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const requestId = c.get('requestId');
      const sink = c.get('requestAuditSink') ?? deps.auditSink;
      await recordSecurityAuditEvent(sink, {
        requestId,
        eventCategory: 'security',
        eventType: 'REQUEST_INTEGRITY_VERIFIED',
        targetCategory: 'route',
        target: c.get('canonicalRouteId') ?? 'diagnostic.verify_request',
        outcome: 'allow',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return c.json(
        {
          success: true,
          data: {
            integrityVerified: true,
            probeEcho: payload.probe,
            requestId,
          },
        },
        200
      );
    }
  );

  routes.all('/security/verify-request', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/security/verify-request.'
    );
  });

  return routes;
}
