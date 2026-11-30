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
  adapter: RateLimiterAdapter;
  policy: RateLimitPolicy;
  auditSink?: SecurityAuditSink;
  failClosedOnAdapterError?: boolean;
}

export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const runtimeConfig = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const pathname = new URL(c.req.url).pathname;

    let ipHash = c.get('clientIpHash');
    if (!ipHash) {
      const rawIp = extractClientIp(c.req.raw.headers);
      ipHash = await deriveClientIpHash(rawIp, runtimeConfig.ipHashSalt);
      c.set('clientIpHash', ipHash);
    }

    const bucketKey = `${options.policy.routeGroup}:${ipHash}`;

    let decision;
    try {
      decision = await options.adapter.consume(bucketKey, options.policy);
    } catch {
      if (options.failClosedOnAdapterError ?? true) {
        await recordSecurityAuditEvent(options.auditSink, {
          requestId,
          eventType: 'RATE_LIMIT_EXCEEDED',
          target: pathname,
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
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'RATE_LIMIT_EXCEEDED',
        target: pathname,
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
