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

  const rawBytes = c.get('rawBodyBytes');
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
    const pathname = new URL(c.req.url).pathname;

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

      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'TURNSTILE_VERIFIED',
        target: pathname,
        outcome: 'allow',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
    } catch (err) {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'TURNSTILE_REJECTED',
        target: pathname,
        outcome: 'deny',
        reasonCode: err instanceof ApiError ? err.code : 'TURNSTILE_FAILED',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw err;
    }

    await next();
  };
}
