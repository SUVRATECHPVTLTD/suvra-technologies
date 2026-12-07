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
        const requestedDevEmail = c.req.header('X-Dev-Auth-Email')?.trim().toLowerCase();
        const effectiveDevEmail = requestedDevEmail || config.devAuthEmail;
        if (!effectiveDevEmail) {
          throw new ApiError(
            500,
            'CONFIG_ERROR',
            'Local DEV_AUTH_BYPASS requires explicit DEV_AUTH_EMAIL configuration.'
          );
        }

        if (requestedDevEmail) {
          const allowlisted =
            config.adminOwnerEmails.some((e) => e.toLowerCase() === requestedDevEmail) ||
            config.adminEditorEmails.some((e) => e.toLowerCase() === requestedDevEmail);
          if (!allowlisted) {
            await recordSecurityAuditEvent(auditSink, {
              requestId,
              eventCategory: 'auth',
              eventType: 'AUTH_FAILURE',
              targetCategory: 'route',
              target: canonicalRouteId,
              outcome: 'deny',
              reasonCode: 'DEV_IDENTITY_NOT_ALLOWLISTED',
              actorEmail: requestedDevEmail,
              ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
            });
            throw new ApiError(403, 'FORBIDDEN', 'Requested local dev identity is not allowlisted.');
          }
        }

        try {
          let identityId: string | undefined;
          if (isValidD1DatabaseBinding(c.env?.DB)) {
            try {
              const identitiesRepo = createAdminIdentitiesRepository(createDatabaseClient(c.env.DB));
              const persistedByEmail = await identitiesRepo.findByEmail(effectiveDevEmail);
              if (persistedByEmail) {
                if (!persistedByEmail.isActive) {
                  throw new ApiError(403, 'FORBIDDEN', 'Admin identity has been deactivated.');
                }
                identityId = persistedByEmail.identityId;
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

          const role = resolveAdminRole(effectiveDevEmail, config);
          const actor: AuthenticatedActor = {
            ...(identityId ? { identityId } : {}),
            email: effectiveDevEmail,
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
            reasonCode: requestedDevEmail ? 'LOCAL_DEV_ROLE_SWITCH' : 'LOCAL_DEV_BYPASS',
            ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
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
            actorEmail: effectiveDevEmail,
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

    const headerToken = c.req.raw.headers.get('CF-Access-Jwt-Assertion')?.trim();
    const cookieToken = extractCookieToken(
      c.req.raw.headers.get('Cookie') ?? undefined,
      'CF_Authorization'
    );
    const token = headerToken || cookieToken;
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

    const isMutatingMethod = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method.toUpperCase());
    if (isMutatingMethod) {
      const secFetchSite = c.req.header('Sec-Fetch-Site')?.trim().toLowerCase();
      const origin = c.req.header('Origin')?.trim();
      const missingCookieOrigin = !headerToken && Boolean(cookieToken) && (!origin || !config.adminAllowedOrigins.includes(origin));

      if (secFetchSite === 'cross-site' || missingCookieOrigin) {
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'security',
          eventType: 'AUTH_FAILURE',
          targetCategory: 'route',
          target: canonicalRouteId,
          outcome: 'deny',
          reasonCode: secFetchSite === 'cross-site' ? 'CSRF_CROSS_SITE_BLOCKED' : 'CSRF_ORIGIN_REQUIRED',
          ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        });
        throw new ApiError(
          403,
          'FORBIDDEN',
          'Cross-site or unverified origin admin state mutation is not permitted.'
        );
      }
    }

    try {
      const claims = await options.jwtVerifier.verify(token, config);
      let role: AdminRole | undefined;
      let identityId: string | undefined;

      if (isValidD1DatabaseBinding(c.env?.DB)) {
        try {
          const identitiesRepo = createAdminIdentitiesRepository(createDatabaseClient(c.env.DB));
          const persistedBySubject =
            claims.sub && config.cloudflareAccessTeamDomain
              ? await identitiesRepo.findBySubject({
                  provider: 'cloudflare_access',
                  issuer: config.cloudflareAccessTeamDomain,
                  providerSubject: claims.sub,
                })
              : null;

          if (persistedBySubject) {
            if (!persistedBySubject.isActive) {
              throw new ApiError(403, 'FORBIDDEN', 'Admin identity has been deactivated.');
            }
            if (persistedBySubject.verifiedEmail.toLowerCase() !== claims.email.toLowerCase()) {
              throw new ApiError(403, 'FORBIDDEN', 'Admin identity email does not match registered binding.');
            }
            role = persistedBySubject.role;
            identityId = persistedBySubject.identityId;
          } else {
            const persistedByEmail = await identitiesRepo.findByEmail(claims.email);
            if (persistedByEmail) {
              if (!persistedByEmail.isActive) {
                throw new ApiError(403, 'FORBIDDEN', 'Admin identity has been deactivated.');
              }
              if (
                config.cloudflareAccessTeamDomain &&
                persistedByEmail.issuer !== config.cloudflareAccessTeamDomain
              ) {
                throw new ApiError(403, 'FORBIDDEN', 'Admin identity issuer does not match configuration.');
              }
              if (claims.sub && persistedByEmail.providerSubject !== claims.sub) {
                throw new ApiError(403, 'FORBIDDEN', 'Admin identity subject does not match registered binding.');
              }
              role = persistedByEmail.role;
              identityId = persistedByEmail.identityId;
            }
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
