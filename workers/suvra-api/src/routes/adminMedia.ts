import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import {
  MEDIA_BUCKET_SCOPES,
  MEDIA_CATEGORIES,
  MEDIA_LIFECYCLE_STATUSES,
  type MediaBucketScope,
  type MediaCategory,
  type MediaLifecycleStatus,
} from '../db/constants';
import {
  createMediaRepository,
  projectAdminMediaSummary,
} from '../db/repositories/mediaRepository';
import { createStorageQuotaRepository } from '../db/repositories/storageQuotaRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { hasPermission } from '../lib/auth/rbac';
import {
  buildDirectAuditInsertStatement,
} from '../lib/cms/publicationService';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import {
  executeMediaReconciliation,
  MediaReconcileRequestSchema,
} from '../lib/media/reconciliationService';
import { issueMediaDownloadToken, verifyMediaDownloadToken } from '../lib/media/tokens';
import {
  completeMediaUploadSession,
  InitiateMediaUploadSchema,
  initiateMediaUploadSession,
  MediaActionExpectedVersionSchema,
  MediaWithdrawSchema,
  UpdateMediaMetadataSchema,
  uploadBinaryToQuarantine,
} from '../lib/media/uploadService';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { resolveR2BucketBinding } from '../lib/storage/r2Binding';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import {
  assertValidResourceId,
  buildAuditActorContext,
  parsePaginationQuery,
  requireD1,
  throwForWorkflowFailure,
} from './helpers';

export interface AdminMediaRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const BucketScopeFilterSchema = z.enum(MEDIA_BUCKET_SCOPES);
const CategoryFilterSchema = z.enum(MEDIA_CATEGORIES);
const LifecycleFilterSchema = z.enum(MEDIA_LIFECYCLE_STATUSES);

async function denyPrivateRbac(
  c: Context<AppContextEnv>,
  auditSink: SecurityAuditSink | undefined,
  reasonCode: string,
  message: string
): Promise<never> {
  const actor = c.get('actor')!;
  await recordSecurityAuditEvent(c.get('requestAuditSink') ?? auditSink, {
    requestId: c.get('requestId'),
    eventCategory: 'rbac',
    eventType: 'RBAC_DENIED',
    targetCategory: 'route',
    target: c.get('canonicalRouteId') ?? 'admin.media',
    outcome: 'deny',
    reasonCode,
    ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
    actorEmail: actor.email,
    actorRole: actor.role,
    ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
  });
  throw new ApiError(403, 'FORBIDDEN', message);
}

export function createAdminMediaRoutes(deps: AdminMediaRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/media', rateLimit, auth);
  routes.use('/admin/media/*', rateLimit, auth);

  // 1. Initiate quarantine-first upload session
  routes.post(
    '/admin/media/uploads',
    requirePermission('media:upload', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const payload = await parseSecureJsonBody(c, InitiateMediaUploadSchema, {
        maxDepth: 4,
        maxKeys: 30,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      if (
        payload.bucketScope === 'private_attachments' &&
        !hasPermission(actor.permissions, 'media:private_upload')
      ) {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_UPLOAD',
          'Insufficient role permissions to upload private attachments.'
        );
      }

      const result = await initiateMediaUploadSession({
        d1,
        bindings: c.env,
        config,
        actor: buildAuditActorContext(c),
        rawInput: payload,
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: result }, 201);
    }
  );

  // 2. Inspect upload session status
  routes.get(
    '/admin/media/uploads/:uploadId',
    requirePermission('media:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const actor = c.get('actor')!;
      const uploadId = assertValidResourceId(c.req.param('uploadId'), 'Upload session ID');
      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const session = await repo.findUploadSessionById(uploadId);

      if (!session) {
        throw new ApiError(404, 'NOT_FOUND', 'Media upload session was not found.');
      }
      if (session.bucketScope === 'private_attachments' && actor.role !== 'owner') {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_READ',
          'Only Owner role can inspect private attachment upload sessions.'
        );
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            uploadId: session.id,
            assetId: session.mediaAssetId,
            bucketScope: session.bucketScope,
            category: session.category,
            expectedMimeType: session.expectedMimeType,
            declaredMaxBytes: session.declaredMaxBytes,
            actualByteSize: session.actualByteSize,
            actualSha256: session.actualSha256,
            uploadStatus: session.uploadStatus,
            failureCode: session.failureCode,
            expiresAt: session.expiresAt,
            completedAt: session.completedAt,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
          },
        },
        200
      );
    }
  );

  // 3. Dedicated bounded binary upload to quarantine R2 key
  routes.put(
    '/admin/media/uploads/:uploadId/content',
    requirePermission('media:upload', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const uploadId = assertValidResourceId(c.req.param('uploadId'), 'Upload session ID');

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const existing = await repo.findUploadSessionById(uploadId);
      if (
        existing &&
        existing.bucketScope === 'private_attachments' &&
        !hasPermission(actor.permissions, 'media:private_upload')
      ) {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_UPLOAD',
          'Insufficient role permissions for private attachment binary upload.'
        );
      }

      const result = await uploadBinaryToQuarantine({
        d1,
        bindings: c.env,
        config,
        actor: buildAuditActorContext(c),
        uploadId,
        uploadToken: c.req.header('X-Upload-Token'),
        contentTypeHeader: c.req.header('Content-Type'),
        contentEncodingHeader: c.req.header('Content-Encoding'),
        contentLengthHeader: c.req.header('Content-Length'),
        headerSha256: c.req.header('X-Content-Sha256'),
        bodyStream: c.req.raw.body,
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: result }, 200);
    }
  );

  // 4. Complete session (promote quarantine -> validated asset key, commit D1 quota)
  routes.post(
    '/admin/media/uploads/:uploadId/complete',
    requirePermission('media:upload', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const uploadId = assertValidResourceId(c.req.param('uploadId'), 'Upload session ID');

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const existing = await repo.findUploadSessionById(uploadId);
      if (
        existing &&
        existing.bucketScope === 'private_attachments' &&
        !hasPermission(actor.permissions, 'media:private_upload')
      ) {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_UPLOAD',
          'Insufficient role permissions to complete private attachment uploads.'
        );
      }

      const result = await completeMediaUploadSession({
        d1,
        bindings: c.env,
        config,
        actor: buildAuditActorContext(c),
        uploadId,
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: result }, 200);
    }
  );

  // 5. Bounded reconciliation & orphan/expired cleanup (Owner-only)
  routes.post(
    '/admin/media/reconcile',
    requirePermission('media:reconcile', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const rawBytes = c.get('rawBodyBytes');
      const payload =
        rawBytes && rawBytes.byteLength > 0
          ? await parseSecureJsonBody(c, MediaReconcileRequestSchema, {
              maxDepth: 3,
              maxKeys: 10,
              ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
            })
          : {};

      const report = await executeMediaReconciliation({
        d1,
        bindings: c.env,
        config,
        actor: buildAuditActorContext(c),
        rawInput: payload,
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: report }, 200);
    }
  );

  // 6. List media assets (Editors automatically restricted to public_cms scope)
  routes.get(
    '/admin/media',
    requirePermission('media:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const actor = c.get('actor')!;
      const pagination = parsePaginationQuery(c);

      const rawScope = c.req.query('bucketScope');
      let bucketScope: MediaBucketScope | undefined;
      if (rawScope !== undefined) {
        const parsed = BucketScopeFilterSchema.safeParse(rawScope);
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid bucketScope filter.', {
            bucketScope: ['Unsupported bucket scope filter.'],
          });
        }
        if (parsed.data === 'private_attachments' && actor.role !== 'owner') {
          await denyPrivateRbac(
            c,
            deps.auditSink,
            'MISSING_PERMISSION_MEDIA_PRIVATE_READ',
            'Only Owner role can list private attachment assets.'
          );
        }
        bucketScope = parsed.data;
      } else if (actor.role !== 'owner') {
        bucketScope = 'public_cms';
      }

      const rawCategory = c.req.query('category');
      let category: MediaCategory | undefined;
      if (rawCategory !== undefined) {
        const parsed = CategoryFilterSchema.safeParse(rawCategory);
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid category filter.', {
            category: ['Unsupported media category filter.'],
          });
        }
        category = parsed.data;
      }

      const rawStatus = c.req.query('lifecycleStatus');
      let lifecycleStatus: MediaLifecycleStatus | undefined;
      if (rawStatus !== undefined) {
        const parsed = LifecycleFilterSchema.safeParse(rawStatus);
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid lifecycleStatus filter.', {
            lifecycleStatus: ['Unsupported lifecycle status filter.'],
          });
        }
        lifecycleStatus = parsed.data;
      }

      const db = createDatabaseClient(d1);
      const mediaRepo = createMediaRepository(db, d1);
      const quotaRepo = createStorageQuotaRepository(db, d1);

      const page = await mediaRepo.listAssetsForAdmin({
        ...(bucketScope ? { bucketScope } : {}),
        ...(category ? { category } : {}),
        ...(lifecycleStatus ? { lifecycleStatus } : {}),
        ...(pagination.limit !== undefined ? { limit: pagination.limit } : {}),
        ...(pagination.offset !== undefined ? { offset: pagination.offset } : {}),
      });

      const counters = await quotaRepo.listAllCounters();
      const visibleCounters =
        actor.role === 'owner'
          ? counters
          : counters.filter((cnt) => cnt.bucketScope === 'public_cms');

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            ...page,
            storageCounters: visibleCounters,
          },
        },
        200
      );
    }
  );

  // 7. Get asset detail
  routes.get(
    '/admin/media/:id',
    requirePermission('media:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const actor = c.get('actor')!;
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const asset = await repo.findAssetById(id);

      if (!asset) {
        throw new ApiError(404, 'NOT_FOUND', 'Media asset was not found.');
      }
      if (asset.bucketScope === 'private_attachments' && actor.role !== 'owner') {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_READ',
          'Only Owner role can inspect private attachment metadata.'
        );
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: { asset: projectAdminMediaSummary(asset) } }, 200);
    }
  );

  // 8. Update asset metadata
  routes.patch(
    '/admin/media/:id/metadata',
    requirePermission('media:edit_metadata', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const actor = c.get('actor')!;
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const payload = await parseSecureJsonBody(c, UpdateMediaMetadataSchema, {
        maxDepth: 3,
        maxKeys: 20,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const existing = await repo.findAssetById(id);
      if (existing && existing.bucketScope === 'private_attachments' && actor.role !== 'owner') {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_UPLOAD',
          'Only Owner role can modify private attachment metadata.'
        );
      }

      const outcome = await repo.updateAssetMetadata({
        assetId: id,
        expectedVersion: payload.expectedVersion,
        ...(payload.altText !== undefined ? { altText: payload.altText } : {}),
        ...(payload.caption !== undefined ? { caption: payload.caption } : {}),
        ...(payload.isClientAuthorizedProject !== undefined
          ? { isClientAuthorizedProject: payload.isClientAuthorizedProject }
          : {}),
        ...(payload.clientAuthorizationId !== undefined
          ? { clientAuthorizationId: payload.clientAuthorizationId }
          : {}),
        ...(payload.legalHold !== undefined ? { legalHold: payload.legalHold } : {}),
        ...(payload.retentionUntil !== undefined
          ? { retentionUntil: payload.retentionUntil }
          : {}),
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        { success: true, data: { asset: projectAdminMediaSummary(outcome.data) } },
        200
      );
    }
  );

  // 9. Submit validated media asset for Owner review
  routes.post(
    '/admin/media/:id/submit-review',
    requirePermission('media:submit_review', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const actor = c.get('actor')!;
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const body = await parseSecureJsonBody(c, MediaActionExpectedVersionSchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const existing = await repo.findAssetById(id);
      if (existing && existing.bucketScope === 'private_attachments' && actor.role !== 'owner') {
        await denyPrivateRbac(
          c,
          deps.auditSink,
          'MISSING_PERMISSION_MEDIA_PRIVATE_UPLOAD',
          'Only Owner role can submit private attachments for review.'
        );
      }

      const outcome = await repo.submitForReview({
        assetId: id,
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        { success: true, data: { asset: projectAdminMediaSummary(outcome.data) } },
        200
      );
    }
  );

  // 10. Approve media asset (Owner-only)
  routes.post(
    '/admin/media/:id/approve',
    requirePermission('media:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const body = await parseSecureJsonBody(c, MediaActionExpectedVersionSchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.approveAsset({
        assetId: id,
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        { success: true, data: { asset: projectAdminMediaSummary(outcome.data) } },
        200
      );
    }
  );

  // 11. Withdraw media asset (Owner-only)
  routes.post(
    '/admin/media/:id/withdraw',
    requirePermission('media:withdraw', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const body = await parseSecureJsonBody(c, MediaWithdrawSchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.withdrawAsset({
        assetId: id,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        { success: true, data: { asset: projectAdminMediaSummary(outcome.data) } },
        200
      );
    }
  );

  // 12. Safely delete media asset (Owner-only; blocks legal_hold & active CMS published references)
  routes.post(
    '/admin/media/:id/delete',
    requirePermission('media:delete', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');
      const body = await parseSecureJsonBody(c, MediaActionExpectedVersionSchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const existing = await repo.findAssetById(id);
      if (!existing) {
        throw new ApiError(404, 'NOT_FOUND', 'Media asset was not found.');
      }

      const bucket = resolveR2BucketBinding(c.env, existing.bucketScope as MediaBucketScope);
      const outcome = await repo.deleteAssetSafely({
        assetId: id,
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
        bucket,
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        { success: true, data: { asset: projectAdminMediaSummary(outcome.data) } },
        200
      );
    }
  );

  // 13. Issue short-lived Owner-only HMAC download token
  routes.post(
    '/admin/media/:id/download-token',
    requirePermission('media:private_read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');

      if (!config.enableMediaStorage || !config.mediaSigningSecret) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Media download tokens require ENABLE_MEDIA_STORAGE and signing secret.'
        );
      }

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const asset = await repo.findAssetById(id);
      if (!asset) {
        throw new ApiError(404, 'NOT_FOUND', 'Media asset was not found.');
      }

      if (asset.bucketScope === 'private_attachments' && !config.enablePrivateAttachments) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Private attachment downloads (ENABLE_PRIVATE_ATTACHMENTS) are disabled in this environment.'
        );
      }

      if (
        asset.lifecycleStatus === 'quarantined' ||
        asset.lifecycleStatus === 'rejected' ||
        asset.lifecycleStatus === 'deleted' ||
        asset.lifecycleStatus === 'delete_pending' ||
        asset.validationStatus !== 'passed' ||
        (asset.screeningStatus !== 'passed_synthetic_local' &&
          asset.screeningStatus !== 'passed_external')
      ) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Download tokens cannot be issued for quarantined, failed, or deleted media assets.'
        );
      }

      const nowIso = new Date().toISOString();
      const nowEpoch = Math.floor(new Date(nowIso).getTime() / 1000);
      const nonce = crypto.randomUUID();
      const { token, expiresAtIso } = await issueMediaDownloadToken({
        assetId: asset.id,
        bucketScope: asset.bucketScope as MediaBucketScope,
        objectKey: asset.objectKey,
        actorEmail: actor.email,
        actorRole: actor.role,
        nonce,
        ttlSeconds: config.mediaDownloadTokenTtlSeconds,
        secret: config.mediaSigningSecret,
        nowEpochSeconds: nowEpoch,
      });

      await d1.batch([
        buildDirectAuditInsertStatement(
          d1,
          buildAuditActorContext(c),
          {
            eventCategory: 'media',
            eventType: 'MEDIA_DOWNLOAD_TOKEN_ISSUED',
            targetCategory: 'media_asset',
            targetId: asset.id,
            metadata: {
              bucketScope: asset.bucketScope,
              ttlSeconds: config.mediaDownloadTokenTtlSeconds,
            },
          },
          nowIso
        ),
      ]);

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            assetId: asset.id,
            downloadUrl: `/api/admin/media/${asset.id}/download`,
            downloadToken: token,
            expiresAt: expiresAtIso,
            expiresInSeconds: config.mediaDownloadTokenTtlSeconds,
          },
        },
        200
      );
    }
  );

  // 14. Authorized Owner-only private/admin download stream
  routes.get(
    '/admin/media/:id/download',
    requirePermission('media:private_read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const config = c.get('runtimeConfig');
      const actor = c.get('actor')!;
      const id = assertValidResourceId(c.req.param('id'), 'Media asset ID');

      if (!config.enableMediaStorage || !config.mediaSigningSecret) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Media download streaming requires ENABLE_MEDIA_STORAGE.'
        );
      }

      const rawToken =
        c.req.header('X-Download-Token')?.trim() || c.req.query('token')?.trim() || '';
      if (!rawToken) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Missing X-Download-Token header or token parameter.');
      }

      const repo = createMediaRepository(createDatabaseClient(d1), d1);
      const asset = await repo.findAssetById(id);
      if (!asset) {
        throw new ApiError(404, 'NOT_FOUND', 'Media asset was not found.');
      }

      if (asset.bucketScope === 'private_attachments' && !config.enablePrivateAttachments) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Private attachment downloads (ENABLE_PRIVATE_ATTACHMENTS) are disabled in this environment.'
        );
      }

      if (
        asset.lifecycleStatus === 'quarantined' ||
        asset.lifecycleStatus === 'rejected' ||
        asset.lifecycleStatus === 'deleted' ||
        asset.lifecycleStatus === 'delete_pending' ||
        asset.validationStatus !== 'passed' ||
        (asset.screeningStatus !== 'passed_synthetic_local' &&
          asset.screeningStatus !== 'passed_external')
      ) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Asset is not eligible for authorized download.'
        );
      }

      await verifyMediaDownloadToken({
        token: rawToken,
        expectedAssetId: asset.id,
        expectedObjectKey: asset.objectKey,
        expectedActorEmail: actor.email,
        secret: config.mediaSigningSecret,
      });

      const bucket = resolveR2BucketBinding(c.env, asset.bucketScope as MediaBucketScope);
      const nowIso = new Date().toISOString();

      if (c.req.method.toUpperCase() === 'HEAD') {
        const head = await bucket.head(asset.objectKey);
        if (!head) {
          throw new ApiError(404, 'NOT_FOUND', 'Media object was not found in R2 storage.');
        }
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Type': asset.sniffedMimeType ?? 'application/octet-stream',
            'Content-Length': String(head.size),
            'Content-Disposition': `attachment; filename="${asset.originalFilenameSanitized}"`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
      }

      const obj = await bucket.get(asset.objectKey);
      if (!obj) {
        throw new ApiError(404, 'NOT_FOUND', 'Media object was not found in R2 storage.');
      }

      await d1.batch([
        buildDirectAuditInsertStatement(
          d1,
          buildAuditActorContext(c),
          {
            eventCategory: 'media',
            eventType: 'MEDIA_DOWNLOADED',
            targetCategory: 'media_asset',
            targetId: asset.id,
            metadata: {
              bucketScope: asset.bucketScope,
              byteSize: obj.size,
            },
          },
          nowIso
        ),
      ]);

      return new Response(obj.body, {
        status: 200,
        headers: {
          'Content-Type': asset.sniffedMimeType ?? 'application/octet-stream',
          'Content-Length': String(obj.size),
          'Content-Disposition': `attachment; filename="${asset.originalFilenameSanitized}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          ETag: obj.httpEtag,
        },
      });
    }
  );

  const methodNotAllowed = (allow: string, path: string) => (c: Context<AppContextEnv>) => {
    c.header('Allow', allow);
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', `Method not allowed for ${path}.`);
  };

  routes.all('/admin/media/uploads', methodNotAllowed('POST, OPTIONS', '/api/admin/media/uploads'));
  routes.all(
    '/admin/media/uploads/:uploadId',
    methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/media/uploads/:uploadId')
  );
  routes.all(
    '/admin/media/uploads/:uploadId/content',
    methodNotAllowed('PUT, OPTIONS', '/api/admin/media/uploads/:uploadId/content')
  );
  routes.all(
    '/admin/media/uploads/:uploadId/complete',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/uploads/:uploadId/complete')
  );
  routes.all(
    '/admin/media/reconcile',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/reconcile')
  );
  routes.all('/admin/media', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/media'));
  routes.all('/admin/media/:id', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/media/:id'));
  routes.all(
    '/admin/media/:id/metadata',
    methodNotAllowed('PATCH, OPTIONS', '/api/admin/media/:id/metadata')
  );
  routes.all(
    '/admin/media/:id/submit-review',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/:id/submit-review')
  );
  routes.all(
    '/admin/media/:id/approve',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/:id/approve')
  );
  routes.all(
    '/admin/media/:id/withdraw',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/:id/withdraw')
  );
  routes.all(
    '/admin/media/:id/delete',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/:id/delete')
  );
  routes.all(
    '/admin/media/:id/download-token',
    methodNotAllowed('POST, OPTIONS', '/api/admin/media/:id/download-token')
  );
  routes.all(
    '/admin/media/:id/download',
    methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/media/:id/download')
  );

  return routes;
}
