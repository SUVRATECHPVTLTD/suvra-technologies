import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import {
  deriveClientIpHash,
  extractClientIp,
  type RateLimiterAdapter,
  type RateLimitPolicy,
} from '../lib/security/rateLimit';
import type { AppContextEnv } from '../types/api';

export interface RateLimitMiddlewareOptions {
  adapter?: RateLimiterAdapter;
  resolveAdapter?: (c: Parameters<MiddlewareHandler<AppContextEnv>>[0]) => RateLimiterAdapter;
  policy: RateLimitPolicy;
  auditSink?: SecurityAuditSink;
  failClosedOnAdapterError?: boolean;
}

export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const adapter = options.resolveAdapter ? options.resolveAdapter(c) : options.adapter;
    if (!adapter) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Rate limiter adapter is not configured for this environment.'
      );
    }

    const runtimeConfig = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';

    let ipHash = c.get('clientIpHash');
    if (!ipHash) {
      const rawIp = extractClientIp(c.req.raw.headers);
      ipHash = await deriveClientIpHash(rawIp, runtimeConfig.ipHashSalt);
      c.set('clientIpHash', ipHash);
    }

    const bucketKey = `${options.policy.routeGroup}:${ipHash}`;

    let decision;
    try {
      decision = await adapter.consume(bucketKey, options.policy);
    } catch {
      if (options.failClosedOnAdapterError ?? true) {
        await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
          requestId,
          eventCategory: 'security',
          eventType: 'RATE_LIMIT_EXCEEDED',
          targetCategory: 'route',
          target: canonicalRouteId,
          outcome: 'error',
          reasonCode: 'RATE_LIMITER_UNAVAILABLE',
          ipHash,
        });
        throw new ApiError(503, 'INTERNAL_ERROR', 'Rate limiter protection unavailable.');
      }
      await next();
      return;
    }

    c.header('X-RateLimit-Limit', String(decision.limit));
    c.header('X-RateLimit-Remaining', String(decision.remaining));
    c.header('X-RateLimit-Reset', String(decision.resetEpochSeconds));

    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds));
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'RATE_LIMIT_EXCEEDED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: `POLICY_${options.policy.routeGroup.toUpperCase()}`,
        ipHash,
      });
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait before retrying.'
      );
    }

    await next();
  };
}
