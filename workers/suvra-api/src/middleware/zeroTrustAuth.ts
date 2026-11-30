import type { MiddlewareHandler } from 'hono';
import { getPermissionsForRole, resolveAdminRole } from '../lib/auth/rbac';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { AppContextEnv, AuthenticatedActor } from '../types/api';

export interface ZeroTrustAuthOptions {
  jwtVerifier: ZeroTrustJwtVerifier;
  auditSink?: SecurityAuditSink;
}

function extractCookieToken(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rawValueParts] = part.trim().split('=');
    if (rawKey === name && rawValueParts.length > 0) {
      return decodeURIComponent(rawValueParts.join('='));
    }
  }
  return undefined;
}

function extractAccessToken(headers: Headers): string | undefined {
  const headerToken = headers.get('CF-Access-Jwt-Assertion')?.trim();
  if (headerToken) {
    return headerToken;
  }
  return extractCookieToken(headers.get('Cookie') ?? undefined, 'CF_Authorization');
}

export function createZeroTrustAuthMiddleware(
  options: ZeroTrustAuthOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const config = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const pathname = new URL(c.req.url).pathname;

    if (!config.enforceZeroTrust) {
      if (config.appEnv === 'local' && config.devAuthBypass) {
        if (!config.devAuthEmail) {
          throw new ApiError(
            500,
            'CONFIG_ERROR',
            'Local DEV_AUTH_BYPASS requires explicit DEV_AUTH_EMAIL configuration.'
          );
        }

        try {
          const role = resolveAdminRole(config.devAuthEmail, config);
          const actor: AuthenticatedActor = {
            email: config.devAuthEmail,
            role,
            permissions: getPermissionsForRole(role),
            authMethod: 'local_dev_bypass',
          };
          c.set('actor', actor);
          await recordSecurityAuditEvent(options.auditSink, {
            requestId,
            eventType: 'AUTH_SUCCESS',
            target: pathname,
            outcome: 'allow',
            reasonCode: 'LOCAL_DEV_BYPASS',
            actorEmail: actor.email,
            actorRole: actor.role,
            ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
          });
          await next();
          return;
        } catch (err) {
          await recordSecurityAuditEvent(options.auditSink, {
            requestId,
            eventType: 'AUTH_FAILURE',
            target: pathname,
            outcome: 'deny',
            reasonCode: err instanceof ApiError ? err.code : 'FORBIDDEN',
            actorEmail: config.devAuthEmail,
            ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
          });
          throw err;
        }
      }

      if (config.appEnv !== 'local') {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Zero Trust enforcement cannot be disabled outside local development.'
        );
      }
    }

    const token = extractAccessToken(c.req.raw.headers);
    if (!token) {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'AUTH_FAILURE',
        target: pathname,
        outcome: 'deny',
        reasonCode: 'MISSING_ACCESS_ASSERTION',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(401, 'UNAUTHORIZED', 'Cloudflare Access authentication assertion is required.');
    }

    try {
      const claims = await options.jwtVerifier.verify(token, config);
      const role = resolveAdminRole(claims.email, config);
      const actor: AuthenticatedActor = {
        email: claims.email,
        role,
        permissions: getPermissionsForRole(role),
        authMethod: 'cloudflare_zero_trust',
        ...(claims.sub ? { tokenSubject: claims.sub } : {}),
        ...(claims.iat !== undefined ? { issuedAt: claims.iat } : {}),
        expiresAt: claims.exp,
      };
      c.set('actor', actor);

      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'AUTH_SUCCESS',
        target: pathname,
        outcome: 'allow',
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
    } catch (err) {
      await recordSecurityAuditEvent(options.auditSink, {
        requestId,
        eventType: 'AUTH_FAILURE',
        target: pathname,
        outcome: 'deny',
        reasonCode: err instanceof ApiError ? err.code : 'UNAUTHORIZED',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw err;
    }

    await next();
  };
}
