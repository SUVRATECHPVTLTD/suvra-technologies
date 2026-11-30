import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import {
  computeRequestFingerprint,
  validateIdempotencyKey,
  type IdempotencyAdapter,
} from '../lib/security/idempotency';
import type { AppContextEnv } from '../types/api';

export interface IdempotencyMiddlewareOptions {
  adapter: IdempotencyAdapter;
  auditSink?: SecurityAuditSink;
  ttlMs?: number;
}

export function createIdempotencyMiddleware(
  options: IdempotencyMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const idempotencyKey = validateIdempotencyKey(c.req.header('Idempotency-Key'));
    if (!idempotencyKey) {
      await next();
      return;
    }

    const requestId = c.get('requestId');
    const pathname = new URL(c.req.url).pathname;
    const method = c.req.method.toUpperCase();
    const ipScope = c.get('clientIpHash') ?? 'global';
    const scopedKey = `${method}:${pathname}:${ipScope}:${idempotencyKey}`;

    const fingerprint = await computeRequestFingerprint(
      method,
      pathname,
      c.get('rawBodyBytes')
    );

    const outcome = await options.adapter.begin(scopedKey, fingerprint, options.ttlMs);

    if (outcome.status === 'payload_mismatch') {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'IDEMPOTENCY_CONFLICT',
        target: pathname,
        outcome: 'deny',
        reasonCode: 'PAYLOAD_MISMATCH',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(
        409,
        'CONFLICT',
        'Idempotency-Key cannot be reused with a different request payload.'
      );
    }

    if (outcome.status === 'in_flight') {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'IDEMPOTENCY_CONFLICT',
        target: pathname,
        outcome: 'deny',
        reasonCode: 'CONCURRENT_IN_FLIGHT',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(
        409,
        'CONFLICT',
        'A request with this Idempotency-Key is currently being processed.'
      );
    }

    if (outcome.status === 'replay') {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'IDEMPOTENCY_REPLAYED',
        target: pathname,
        outcome: 'allow',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      c.set('idempotencyReplayed', true);
      c.header('Content-Type', outcome.response.contentType);
      c.header('X-Idempotency-Replayed', 'true');
      return c.body(
        outcome.response.bodyText,
        outcome.response.status as ContentfulStatusCode
      );
    }

    try {
      await next();
      const status = c.res.status;
      if (status >= 200 && status < 300) {
        const cloned = c.res.clone();
        const bodyText = await cloned.text();
        await options.adapter.complete(
          scopedKey,
          fingerprint,
          {
            status,
            bodyText,
            contentType: cloned.headers.get('Content-Type') || 'application/json',
          },
          options.ttlMs
        );
      } else {
        await options.adapter.release(scopedKey, fingerprint);
      }
    } catch (err) {
      await options.adapter.release(scopedKey, fingerprint);
      throw err;
    }

    return;
  };
}
