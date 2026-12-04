import { Hono, type Context } from 'hono';
import { ALLOWED_IMAGE_MIME_TYPES } from '../db/constants';
import { createDatabaseClient } from '../db/client';
import { createMediaRepository } from '../db/repositories/mediaRepository';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import {
  recordSecurityAuditEvent,
  type SecurityAuditSink,
} from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { resolveR2BucketBinding } from '../lib/storage/r2Binding';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import type { AppContextEnv } from '../types/api';

export interface PublicMediaRoutesDeps {
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const VALID_ASSET_ID_REGEX = /^[a-zA-Z0-9-]{8,64}$/;

export function createPublicMediaRoutes(deps: PublicMediaRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.publicContent,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/media/*', rateLimit);

  const recordDeniedAccess = async (
    c: Context<AppContextEnv>,
    assetId: string,
    reasonCode: string
  ) => {
    await recordSecurityAuditEvent(c.get('requestAuditSink') ?? deps.auditSink, {
      requestId: c.get('requestId'),
      eventCategory: 'media',
      eventType: 'MEDIA_PUBLIC_ACCESS_DENIED',
      targetCategory: 'media_asset',
      target: assetId,
      outcome: 'deny',
      reasonCode,
      ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
    });
  };

  routes.get('/media/:assetId', async (c) => {
    const config = c.get('runtimeConfig');
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');

    if (!config.enablePublicMediaDelivery) {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Public media delivery (ENABLE_PUBLIC_MEDIA_DELIVERY) is disabled in this environment.'
      );
    }

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Media metadata database binding is not available.');
    }

    const rawId = c.req.param('assetId')?.trim() ?? '';
    if (!VALID_ASSET_ID_REGEX.test(rawId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    const d1 = c.env.DB;
    const db = createDatabaseClient(d1);
    const repo = createMediaRepository(db, d1);
    const asset = await repo.findAssetById(rawId);

    if (!asset) {
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    if (asset.bucketScope !== 'public_cms') {
      await recordDeniedAccess(c, rawId, 'PRIVATE_SCOPE_BLOCKED');
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    if (
      asset.lifecycleStatus !== 'approved' ||
      asset.validationStatus !== 'passed' ||
      (asset.screeningStatus !== 'passed_synthetic_local' &&
        asset.screeningStatus !== 'passed_external')
    ) {
      await recordDeniedAccess(c, rawId, `ASSET_STATUS_${asset.lifecycleStatus.toUpperCase()}`);
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    const sniffed = asset.sniffedMimeType ?? '';
    if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(sniffed)) {
      await recordDeniedAccess(c, rawId, 'MIME_NOT_PUBLIC_SAFE');
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    const nowIso = new Date().toISOString();

    if (asset.isClientAuthorizedProject === 1) {
      if (!asset.clientAuthorizationId) {
        await recordDeniedAccess(c, rawId, 'MISSING_CLIENT_AUTHORIZATION');
        throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
      }
      const auth = await d1
        .prepare(
          `SELECT verification_status, expires_at
           FROM client_authorizations
           WHERE id = ?
           LIMIT 1`
        )
        .bind(asset.clientAuthorizationId)
        .first<{ verification_status: string; expires_at: string | null }>();

      if (
        !auth ||
        auth.verification_status !== 'verified' ||
        (auth.expires_at && auth.expires_at <= nowIso)
      ) {
        await recordDeniedAccess(c, rawId, 'CLIENT_AUTHORIZATION_REVOKED_OR_EXPIRED');
        throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
      }
    }

    // Asset must be actively referenced by a published, approved article OR published, authorized case study
    const linkedUsage = await d1
      .prepare(
        `SELECT 1 AS hit
         FROM cms_articles a
         INNER JOIN cms_article_revisions ar ON ar.id = a.published_revision_id
         WHERE a.status = 'published'
           AND ar.review_status = 'approved'
           AND ar.media_asset_id = ?
         UNION ALL
         SELECT 1 AS hit
         FROM cms_case_studies cs
         INNER JOIN cms_case_study_revisions cr ON cr.id = cs.published_revision_id
         LEFT JOIN client_authorizations ca ON ca.id = cr.client_authorization_id
         WHERE cs.status = 'published'
           AND cr.review_status = 'approved'
           AND cr.media_asset_id = ?
           AND (
             cs.is_concept = 1
             OR (
               ca.verification_status = 'verified'
               AND (ca.expires_at IS NULL OR ca.expires_at > ?)
             )
           )
         LIMIT 1`
      )
      .bind(asset.id, asset.id, nowIso)
      .first<{ hit: number }>();

    if (!linkedUsage) {
      await recordDeniedAccess(c, rawId, 'UNLINKED_OR_UNPUBLISHED_CMS_ASSET');
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    const bucket = resolveR2BucketBinding(c.env, 'public_cms');
    if (c.req.method.toUpperCase() === 'HEAD') {
      const head = await bucket.head(asset.objectKey);
      if (!head) {
        throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
      }
      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': sniffed,
          'Content-Length': String(head.size),
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Cache-Control': 'no-store',
        },
      });
    }

    const obj = await bucket.get(asset.objectKey);
    if (!obj) {
      throw new ApiError(404, 'NOT_FOUND', 'Requested media asset was not found.');
    }

    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': sniffed,
        'Content-Length': String(obj.size),
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'no-store',
        ETag: obj.httpEtag,
      },
    });
  });

  routes.all('/media/:assetId', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/media/:assetId.'
    );
  });

  return routes;
}
