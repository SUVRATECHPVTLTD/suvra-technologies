import { Hono } from 'hono';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';

export interface AdminSecurityRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  rateLimiter: RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

export function createAdminSecurityRoutes(deps: AdminSecurityRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    adapter: deps.rateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/*', rateLimit);
  routes.use('/admin/*', auth);

  routes.get('/admin/me', requirePermission('enquiries:read', deps.auditSink), (c) => {
    const actor = c.get('actor')!;
    return c.json(
      {
        success: true,
        data: {
          email: actor.email,
          role: actor.role,
          permissions: actor.permissions,
          authMethod: actor.authMethod,
        },
      },
      200
    );
  });

  routes.all('/admin/me', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/me.');
  });

  routes.get(
    '/admin/security/context',
    requirePermission('security:inspect', deps.auditSink),
    async (c) => {
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;

      await recordSecurityAuditEvent(deps.auditSink, {
        requestId: c.get('requestId'),
        eventType: 'SECURITY_STATUS_INSPECTED',
        target: '/api/admin/security/context',
        outcome: 'allow',
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return c.json(
        {
          success: true,
          data: {
            environment: config.appEnv,
            zeroTrustEnforced: config.enforceZeroTrust,
            turnstileEnforced: config.enforceTurnstile,
            adminCorsIsolated: true,
            assistantAiEnabled: config.enableAssistantAi,
            databaseState: 'not_provisioned',
            actorRole: actor.role,
          },
        },
        200
      );
    }
  );

  routes.all('/admin/security/context', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/security/context.'
    );
  });

  return routes;
}
