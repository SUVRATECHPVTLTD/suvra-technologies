import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import { extractClientIp } from '../lib/security/rateLimit';
import type { TurnstileVerifier } from '../lib/security/turnstile';
import type { AppContextEnv } from '../types/api';

export interface TurnstileMiddlewareOptions {
  verifier: TurnstileVerifier;
  expectedAction?: string;
  auditSink?: SecurityAuditSink;
  readToken?: (c: Parameters<MiddlewareHandler<AppContextEnv>>[0]) => Promise<string | undefined>;
}

async function defaultReadTurnstileToken(
  c: Parameters<MiddlewareHandler<AppContextEnv>>[0]
): Promise<string | undefined> {
  const headerToken = c.req.header('CF-Turnstile-Response')?.trim();
  if (headerToken) {
    return headerToken;
  }

  let rawBytes = c.get('rawBodyBytes');
  if (!rawBytes && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const buffer = await c.req.raw.arrayBuffer();
    rawBytes = new Uint8Array(buffer);
    if (rawBytes.byteLength > 0) {
      c.set('rawBodyBytes', rawBytes);
    }
  }

  if (!rawBytes || rawBytes.byteLength === 0) {
    return undefined;
  }

  try {
    const decoded = new TextDecoder().decode(rawBytes);
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    return typeof parsed.turnstileToken === 'string' ? parsed.turnstileToken : undefined;
  } catch {
    return undefined;
  }
}

export function createTurnstileMiddleware(
  options: TurnstileMiddlewareOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const config = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';

    const token = options.readToken
      ? await options.readToken(c)
      : await defaultReadTurnstileToken(c);

    try {
      await options.verifier.verify(
        {
          token,
          ...(options.expectedAction ? { expectedAction: options.expectedAction } : {}),
          remoteIp: extractClientIp(c.req.raw.headers),
          idempotencyKey: requestId,
        },
        config
      );

      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'TURNSTILE_VERIFIED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'allow',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
    } catch (err) {
      await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options.auditSink, {
        requestId,
        eventCategory: 'security',
        eventType: 'TURNSTILE_REJECTED',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: err instanceof ApiError ? err.code : 'TURNSTILE_FAILED',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw err;
    }

    await next();
  };
}
