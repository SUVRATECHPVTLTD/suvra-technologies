import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { AUDIT_EVENT_TYPES } from '../db/constants';
import { createAuditLogsRepository } from '../db/repositories/auditLogsRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import { parsePaginationQuery, requireD1 } from './helpers';

export interface AdminAuditRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const EventTypeSchema = z.enum(AUDIT_EVENT_TYPES);

export function createAdminAuditRoutes(deps: AdminAuditRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/audit-logs', rateLimit, auth);

  routes.get(
    '/admin/audit-logs',
    requirePermission('audit:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const pagination = parsePaginationQuery(c);
      const rawEventType = c.req.query('eventType');

      let eventType: (typeof AUDIT_EVENT_TYPES)[number] | undefined;
      if (rawEventType !== undefined) {
        const parsed = EventTypeSchema.safeParse(rawEventType);
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid eventType filter parameter.', {
            eventType: ['Unsupported audit event type filter.'],
          });
        }
        eventType = parsed.data;
      }

      const repo = createAuditLogsRepository(createDatabaseClient(d1));
      const page = await repo.listBounded({
        ...(eventType ? { eventType } : {}),
        ...(pagination.limit !== undefined ? { limit: pagination.limit } : {}),
        ...(pagination.offset !== undefined ? { offset: pagination.offset } : {}),
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: page }, 200);
    }
  );

  routes.all('/admin/audit-logs', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/audit-logs.');
  });

  return routes;
}
