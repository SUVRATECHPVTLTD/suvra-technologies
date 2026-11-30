import { Hono } from 'hono';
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
  rateLimiter: RateLimiterAdapter;
  idempotencyAdapter: IdempotencyAdapter;
  turnstileVerifier: TurnstileVerifier;
  auditSink?: SecurityAuditSink;
}

export function createSecurityCheckRoutes(
  deps: SecurityCheckRoutesDeps
): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    adapter: deps.rateLimiter,
    policy: RATE_LIMIT_POLICIES.securityCheck,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const turnstile = createTurnstileMiddleware({
    verifier: deps.turnstileVerifier,
    expectedAction: 'security_verify',
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const idempotency = createIdempotencyMiddleware({
    adapter: deps.idempotencyAdapter,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.post(
    '/security/verify-request',
    rateLimit,
    turnstile,
    idempotency,
    async (c) => {
      const payload = await parseSecureJsonBody(c, SecurityProbeSchema, {
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const requestId = c.get('requestId');
      await recordSecurityAuditEvent(deps.auditSink, {
        requestId,
        eventType: 'REQUEST_INTEGRITY_VERIFIED',
        target: '/api/security/verify-request',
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
