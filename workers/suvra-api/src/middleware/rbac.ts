import type { MiddlewareHandler } from 'hono';
import { hasPermission } from '../lib/auth/rbac';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { AdminPermission, AppContextEnv } from '../types/api';

export function requirePermission(
  permission: AdminPermission,
  auditSink?: SecurityAuditSink
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const actor = c.get('actor');
    const requestId = c.get('requestId');
    const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';

    if (!actor) {
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? auditSink, {
        requestId,
        eventCategory: 'rbac',
        eventType: 'RBAC_DENIED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: 'MISSING_ACTOR_CONTEXT',
      });
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }

    if (!hasPermission(actor.permissions, permission)) {
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? auditSink, {
        requestId,
        eventCategory: 'rbac',
        eventType: 'RBAC_DENIED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: `MISSING_PERMISSION_${permission.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Insufficient role permissions for this operation.'
      );
    }

    await next();
  };
}
