import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { AppContextEnv } from '../types/api';

const PUBLIC_METHODS = 'GET, POST, OPTIONS';
const PUBLIC_HEADERS = 'Content-Type, X-Request-Id, Idempotency-Key';

const ADMIN_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';
const ADMIN_HEADERS =
  'Content-Type, Authorization, CF-Access-Jwt-Assertion, X-Request-Id, Idempotency-Key';

export interface CorsMiddlewareOptions {
  auditSink?: SecurityAuditSink;
}

export function createCorsMiddleware(
  options?: CorsMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const origin = c.req.header('Origin')?.trim();
    const pathname = new URL(c.req.url).pathname;
    const isAdminRoute = pathname.startsWith('/api/admin');

    c.header('Vary', 'Origin');

    if (!origin) {
      if (c.req.method === 'OPTIONS') {
        c.header('Allow', isAdminRoute ? ADMIN_METHODS : PUBLIC_METHODS);
        return c.body(null, 204);
      }
      await next();
      return;
    }

    const runtimeConfig = c.get('runtimeConfig');
    const allowedList = isAdminRoute
      ? runtimeConfig.adminAllowedOrigins
      : runtimeConfig.allowedOrigins;
    const isAllowed = allowedList.includes(origin);

    if (!isAllowed) {
      await recordSecurityAuditEvent(
        options?.auditSink,
        {
          requestId: c.get('requestId'),
          eventType: 'CORS_REJECTED',
          target: pathname,
          outcome: 'deny',
          reasonCode: isAdminRoute ? 'ADMIN_ORIGIN_NOT_ALLOWED' : 'PUBLIC_ORIGIN_NOT_ALLOWED',
          ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        }
      );
      throw new ApiError(403, 'FORBIDDEN', 'Origin is not permitted by route CORS policy.');
    }

    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', isAdminRoute ? ADMIN_METHODS : PUBLIC_METHODS);
    c.header('Access-Control-Allow-Headers', isAdminRoute ? ADMIN_HEADERS : PUBLIC_HEADERS);
    c.header('Access-Control-Expose-Headers', 'X-Request-Id, X-Idempotency-Replayed, Retry-After');
    c.header('Access-Control-Max-Age', '600');
    if (isAdminRoute) {
      c.header('Access-Control-Allow-Credentials', 'true');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    await next();
    return;
  };
}
