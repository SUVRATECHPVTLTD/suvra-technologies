import type { MiddlewareHandler } from 'hono';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import { resolveCanonicalRoute } from '../lib/security/routes';
import type { AppContextEnv } from '../types/api';

export interface CorsMiddlewareOptions {
  auditSink?: SecurityAuditSink;
  allowDiagnosticRoutesInIsolatedTest?: boolean;
}

function parseRequestedHeaders(rawHeader: string | undefined): string[] {
  if (!rawHeader) {
    return [];
  }
  return rawHeader
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function createCorsMiddleware(
  options?: CorsMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const origin = c.req.header('Origin')?.trim();
    const pathname = new URL(c.req.url).pathname;
    const runtimeConfig = c.get('runtimeConfig');
    const allowDiagnosticRoutes =
      runtimeConfig.appEnv === 'local' || options?.allowDiagnosticRoutesInIsolatedTest === true;

    const routeSpec = resolveCanonicalRoute(pathname, { allowDiagnosticRoutes });
    const canonicalRouteId = routeSpec?.id ?? 'unknown_route';
    c.set('canonicalRouteId', canonicalRouteId);

    const isAdminPath = routeSpec
      ? routeSpec.corsProfile === 'admin'
      : pathname.startsWith('/api/admin');

    c.header('Vary', 'Origin');

    if (!origin) {
      if (c.req.method === 'OPTIONS') {
        if (!routeSpec) {
          return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Requested API endpoint was not found.');
        }

        const requestedMethod = c.req.header('Access-Control-Request-Method')?.trim().toUpperCase();
        if (requestedMethod && !routeSpec.allowedMethods.includes(requestedMethod)) {
          c.header('Allow', routeSpec.allowedMethods.join(', '));
          return jsonErrorResponse(
            c,
            405,
            'METHOD_NOT_ALLOWED',
            'Preflight method is not supported on this endpoint.'
          );
        }

        c.header('Allow', routeSpec.allowedMethods.join(', '));
        return c.body(null, 204);
      }

      await next();
      return;
    }

    const allowedList = isAdminPath
      ? runtimeConfig.adminAllowedOrigins
      : runtimeConfig.allowedOrigins;
    const isOriginAllowed = allowedList.includes(origin);

    if (!isOriginAllowed) {
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options?.auditSink, {
        requestId: c.get('requestId'),
        eventCategory: 'security',
        eventType: 'CORS_REJECTED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: isAdminPath ? 'ADMIN_ORIGIN_NOT_ALLOWED' : 'PUBLIC_ORIGIN_NOT_ALLOWED',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(403, 'FORBIDDEN', 'Origin is not permitted by route CORS policy.');
    }

    if (!routeSpec) {
      if (c.req.method === 'OPTIONS') {
        await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options?.auditSink, {
          requestId: c.get('requestId'),
          eventCategory: 'security',
          eventType: 'CORS_REJECTED',
          targetCategory: 'route',
          target: 'unknown_route',
          outcome: 'deny',
          reasonCode: 'UNKNOWN_ROUTE_PREFLIGHT',
          ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        });
        return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Requested API endpoint was not found.');
      }

      // Origin is allowlisted for the profile; let router return structured 404 with CORS allow headers for known origin
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Expose-Headers', 'X-Request-Id, X-Idempotency-Replayed, Retry-After');
      await next();
      return;
    }

    if (c.req.method === 'OPTIONS') {
      const requestedMethod = c.req.header('Access-Control-Request-Method')?.trim().toUpperCase();
      if (requestedMethod && !routeSpec.allowedMethods.includes(requestedMethod)) {
        await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options?.auditSink, {
          requestId: c.get('requestId'),
          eventCategory: 'security',
          eventType: 'CORS_REJECTED',
          targetCategory: 'route',
          target: canonicalRouteId,
          outcome: 'deny',
          reasonCode: 'PREFLIGHT_METHOD_NOT_ALLOWED',
          ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        });
        c.header('Allow', routeSpec.allowedMethods.join(', '));
        return jsonErrorResponse(
          c,
          405,
          'METHOD_NOT_ALLOWED',
          'Preflight requested method is not permitted on this endpoint.'
        );
      }

      const requestedHeaders = parseRequestedHeaders(
        c.req.header('Access-Control-Request-Headers')
      );
      const allowedLower = new Set(routeSpec.allowedHeaders.map((h) => h.toLowerCase()));
      const hasDisallowedHeader = requestedHeaders.some(
        (headerName) => !allowedLower.has(headerName.toLowerCase())
      );

      if (hasDisallowedHeader) {
        await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options?.auditSink, {
          requestId: c.get('requestId'),
          eventCategory: 'security',
          eventType: 'CORS_REJECTED',
          targetCategory: 'route',
          target: canonicalRouteId,
          outcome: 'deny',
          reasonCode: 'PREFLIGHT_HEADER_NOT_ALLOWED',
          ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        });
        throw new ApiError(
          403,
          'FORBIDDEN',
          'Preflight requested header is not permitted on this endpoint.'
        );
      }
    }

    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', routeSpec.allowedMethods.join(', '));
    c.header('Access-Control-Allow-Headers', routeSpec.allowedHeaders.join(', '));
    c.header(
      'Access-Control-Expose-Headers',
      'X-Request-Id, X-Idempotency-Replayed, Retry-After, Content-Disposition'
    );
    c.header('Access-Control-Max-Age', '600');
    if (routeSpec.allowCredentials) {
      c.header('Access-Control-Allow-Credentials', 'true');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    await next();
    return;
  };
}
