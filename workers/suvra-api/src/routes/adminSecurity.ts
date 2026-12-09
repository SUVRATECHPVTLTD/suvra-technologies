import { Hono, type Context } from 'hono';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { probeDatabaseReadiness } from '../lib/db/boundary';
import { jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';

export interface AdminSecurityRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  rateLimiter?: RateLimiterAdapter;
  resolveRateLimiter?: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

export function createAdminSecurityRoutes(deps: AdminSecurityRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    ...(deps.rateLimiter ? { adapter: deps.rateLimiter } : {}),
    ...(deps.resolveRateLimiter ? { resolveAdapter: deps.resolveRateLimiter } : {}),
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/*', rateLimit);
  routes.use('/admin/*', auth);

  routes.get('/admin/me', requirePermission('enquiries:read', deps.auditSink), (c) => {
    const actor = c.get('actor')!;
    return c.json(
      {
        success: true,
        data: {
          ...(actor.identityId ? { identityId: actor.identityId } : {}),
          email: actor.email,
          role: actor.role,
          permissions: actor.permissions,
          authMethod: actor.authMethod,
        },
      },
      200
    );
  });

  routes.all('/admin/me', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/me.');
  });

  routes.get(
    '/admin/security/context',
    requirePermission('security:inspect', deps.auditSink),
    async (c) => {
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const dbStatus = await probeDatabaseReadiness(c.env?.DB, config.appEnv);
      const sink = c.get('requestAuditSink') ?? deps.auditSink;

      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'data_access',
        eventType: 'SECURITY_STATUS_INSPECTED',
        targetCategory: 'route',
        target: c.get('canonicalRouteId') ?? 'admin.security_context',
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return c.json(
        {
          success: true,
          data: {
            environment: config.appEnv,
            zeroTrustEnforced: config.enforceZeroTrust,
            turnstileEnforced: config.enforceTurnstile,
            adminCorsIsolated: true,
            assistantAiEnabled: config.enableAssistantAi,
            databaseState: dbStatus.state,
            actorRole: actor.role,
            runtimeFlags: {
              enableEnquiryIntake: config.enableEnquiryIntake,
              enablePublicCmsApi: config.enablePublicCmsApi,
              enablePricingPublication: config.enablePricingPublication,
              enableMediaStorage: config.enableMediaStorage,
              enablePublicMediaDelivery: config.enablePublicMediaDelivery,
              enablePrivateAttachments: config.enablePrivateAttachments,
              enableAssistantAi: config.enableAssistantAi,
              assistantProviderMode: config.assistantProviderMode,
              devAuthBypass: config.appEnv === 'local' && config.devAuthBypass && !config.enforceZeroTrust,
              enableDevTurnstileBypass: config.enableDevTurnstileBypass,
              mediaScreeningMode: config.mediaScreeningMode,
              mediaStorageTierPolicy: config.mediaStorageTierPolicy,
              hasAiBinding: Boolean(c.env?.AI && typeof c.env.AI.run === 'function'),
              hasPublicMediaBucket: Boolean(c.env?.PUBLIC_MEDIA_BUCKET),
              hasPrivateAttachmentsBucket: Boolean(c.env?.PRIVATE_ATTACHMENTS_BUCKET),
            },
            limits: {
              maxBodyBytes: config.maxBodyBytes,
              maxImageUploadBytes: config.maxImageUploadBytes,
              maxPrivateDocBytes: config.maxPrivateDocBytes,
              maxPublicMediaBucketBytes: config.maxPublicMediaBucketBytes,
              maxPrivateAttachmentsBucketBytes: config.maxPrivateAttachmentsBucketBytes,
              maxPendingMediaUploads: config.maxPendingMediaUploads,
              assistantMaxDailyRequests: config.assistantMaxDailyRequests,
              assistantMaxDailyNeurons: config.assistantMaxDailyNeurons,
              assistantMaxConcurrentAi: config.assistantMaxConcurrentAi,
              enquiryRetentionDays: config.enquiryRetentionDays ?? null,
            },
            backupReadiness: {
              statusSource: 'unconfigured_isolated_runner',
              configured: false,
              remoteBackupEnabled: false,
              scheduleEnabled: false,
              retentionEnabled: false,
              operatorMode: 'isolated_cli_only',
              note: 'Encrypted backups execute via the isolated operator runner; no live vault status feed is connected to Worker runtime.',
            },
          },
        },
        200
      );
    }
  );

  routes.all('/admin/security/context', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/security/context.'
    );
  });

  return routes;
}
