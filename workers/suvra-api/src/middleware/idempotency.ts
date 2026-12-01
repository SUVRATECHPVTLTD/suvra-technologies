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
  adapter?: IdempotencyAdapter;
  resolveAdapter?: (c: Parameters<MiddlewareHandler<AppContextEnv>>[0]) => IdempotencyAdapter;
  auditSink?: SecurityAuditSink;
  ttlMs?: number;
}

async function ensureRawBodyBytes(
  c: Parameters<MiddlewareHandler<AppContextEnv>>[0]
): Promise<Uint8Array | undefined> {
  const cached = c.get('rawBodyBytes');
  if (cached !== undefined) {
    return cached;
  }

  if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS') {
    return undefined;
  }

  const buffer = await c.req.raw.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength > 0) {
    c.set('rawBodyBytes', bytes);
  }
  return bytes;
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

    const adapter = options.resolveAdapter ? options.resolveAdapter(c) : options.adapter;
    if (!adapter) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Persistent idempotency adapter is not configured for this environment.'
      );
    }

    const requestId = c.get('requestId');
    const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';
    const method = c.req.method.toUpperCase();
    const actor = c.get('actor');
    const scopeHash = actor?.identityId
      ? `actor:${actor.identityId}`
      : c.get('clientIpHash')
        ? `ip:${c.get('clientIpHash')}`
        : 'global';
    const operation = `${method}:${canonicalRouteId}`;
    const scopedKey = `${operation}:${scopeHash}:${idempotencyKey}`;

    const rawBodyBytes = await ensureRawBodyBytes(c);
    const fingerprint = await computeRequestFingerprint(method, operation, rawBodyBytes);

    const outcome = await adapter.begin(
      scopedKey,
      fingerprint,
      options.ttlMs,
      undefined,
      {
        operation,
        scopeHash,
        idempotencyKey,
      }
    );

    if (outcome.status === 'payload_mismatch') {
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'IDEMPOTENCY_CONFLICT',
        targetCategory: 'route',
        target: canonicalRouteId,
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
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'IDEMPOTENCY_CONFLICT',
        targetCategory: 'route',
        target: canonicalRouteId,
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
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'IDEMPOTENCY_REPLAYED',
        targetCategory: 'route',
        target: canonicalRouteId,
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
        await adapter.complete(
          scopedKey,
          fingerprint,
          {
            status,
            bodyText,
            contentType: cloned.headers.get('Content-Type') || 'application/json',
            responseRef: `req:${requestId}`,
          },
          options.ttlMs
        );
      } else {
        await adapter.release(scopedKey, fingerprint, 'failed');
      }
    } catch (err) {
      await adapter.release(scopedKey, fingerprint, 'failed');
      throw err;
    }

    return;
  };
}
