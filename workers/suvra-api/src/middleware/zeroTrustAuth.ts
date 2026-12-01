import type { MiddlewareHandler } from 'hono';
import { createDatabaseClient } from '../db/client';
import { createAdminIdentitiesRepository } from '../db/repositories/adminIdentitiesRepository';
import { getPermissionsForRole, resolveAdminRole } from '../lib/auth/rbac';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { AdminRole, AppContextEnv, AuthenticatedActor } from '../types/api';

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

function isMissingTableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /no such table:\s*admin_identities/i.test(message);
}

export function createZeroTrustAuthMiddleware(
  options: ZeroTrustAuthOptions
): MiddlewareHandler<AppContextEnv> {
  return async (c, next) => {
    const config = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';
    const auditSink = c.get('requestAuditSink') ?? options.auditSink;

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
          await recordSecurityAuditEvent(auditSink, {
            requestId,
            eventCategory: 'auth',
            eventType: 'AUTH_SUCCESS',
            targetCategory: 'route',
            target: canonicalRouteId,
            outcome: 'allow',
            reasonCode: 'LOCAL_DEV_BYPASS',
            actorEmail: actor.email,
            actorRole: actor.role,
            ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
          });
          await next();
          return;
        } catch (err) {
          await recordSecurityAuditEvent(auditSink, {
            requestId,
            eventCategory: 'auth',
            eventType: 'AUTH_FAILURE',
            targetCategory: 'route',
            target: canonicalRouteId,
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
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'auth',
        eventType: 'AUTH_FAILURE',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: 'MISSING_ACCESS_ASSERTION',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw new ApiError(401, 'UNAUTHORIZED', 'Cloudflare Access authentication assertion is required.');
    }

    try {
      const claims = await options.jwtVerifier.verify(token, config);
      let role: AdminRole | undefined;
      let identityId: string | undefined;

      if (claims.sub && config.cloudflareAccessTeamDomain && isValidD1DatabaseBinding(c.env?.DB)) {
        try {
          const identitiesRepo = createAdminIdentitiesRepository(createDatabaseClient(c.env.DB));
          const persisted = await identitiesRepo.findBySubject({
            provider: 'cloudflare_access',
            issuer: config.cloudflareAccessTeamDomain,
            providerSubject: claims.sub,
          });

          if (persisted) {
            if (!persisted.isActive) {
              throw new ApiError(403, 'FORBIDDEN', 'Admin identity has been deactivated.');
            }
            if (persisted.verifiedEmail.toLowerCase() !== claims.email.toLowerCase()) {
              throw new ApiError(403, 'FORBIDDEN', 'Admin identity email does not match registered binding.');
            }
            role = persisted.role;
            identityId = persisted.identityId;
          }
        } catch (dbErr) {
          if (dbErr instanceof ApiError) {
            throw dbErr;
          }
          if (!isMissingTableError(dbErr)) {
            throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Admin identity directory check failed.');
          }
        }
      }

      if (!role) {
        role = resolveAdminRole(claims.email, config);
      }

      const actor: AuthenticatedActor = {
        ...(identityId ? { identityId } : {}),
        email: claims.email,
        role,
        permissions: getPermissionsForRole(role),
        authMethod: 'cloudflare_zero_trust',
        ...(claims.sub ? { tokenSubject: claims.sub } : {}),
        ...(claims.iat !== undefined ? { issuedAt: claims.iat } : {}),
        expiresAt: claims.exp,
      };
      c.set('actor', actor);

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'auth',
        eventType: 'AUTH_SUCCESS',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
    } catch (err) {
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'auth',
        eventType: 'AUTH_FAILURE',
        targetCategory: 'route',
        target: canonicalRouteId,
        outcome: 'deny',
        reasonCode: err instanceof ApiError ? err.code : 'UNAUTHORIZED',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });
      throw err;
    }

    await next();
  };
}
