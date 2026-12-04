import { z } from 'zod';
import { createDatabaseClient } from '../../db/client';
import {
  MEDIA_BUCKET_SCOPES,
  MEDIA_CATEGORIES,
  type MediaBucketScope,
  type MediaCategory,
} from '../../db/constants';
import {
  createMediaRepository,
  projectAdminMediaSummary,
} from '../../db/repositories/mediaRepository';
import {
  createStorageQuotaRepository,
  getQuotaLimitForBucket,
} from '../../db/repositories/storageQuotaRepository';
import type { AdminSafeMediaSummary } from '../../db/types';
import type { AuditActorContext } from '../cms/publicationService';
import {
  buildConditionalAuditInsertStatement,
  buildDirectAuditInsertStatement,
} from '../cms/publicationService';
import { SafeTextField } from '../cms/contentValidation';
import { ApiError } from '../errors';
import {
  assertStandardStorageTierPolicy,
  buildFinalMediaObjectKey,
  buildQuarantineObjectKey,
  resolveR2BucketBinding,
} from '../storage/r2Binding';
import type { RuntimeConfig, WorkerBindings } from '../../types/api';
import {
  computeSha256Hex,
  sanitizeOriginalFilename,
  validateScopeCategoryAndMime,
} from './fileValidation';
import { resolveMediaScreeningProvider } from './screening';
import { issueMediaUploadToken, verifyMediaUploadToken } from './tokens';
import { clientAuthorizations } from '../../db/schema';
import { eq } from 'drizzle-orm';

export const InitiateMediaUploadSchema = z
  .object({
    bucketScope: z.enum(MEDIA_BUCKET_SCOPES),
    category: z.enum(MEDIA_CATEGORIES),
    originalFilename: z.string().trim().min(3, 'Filename is required.').max(160, 'Filename is too long.'),
    declaredMimeType: z.string().trim().min(3).max(80),
    declaredMaxBytes: z.number().int().min(1_024).max(10_485_760),
    declaredSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, 'declaredSha256 must be a valid 64-character SHA-256 hex digest.')
      .nullable()
      .optional(),
    altText: SafeTextField('Alt text', 2, 240).nullable().optional(),
    caption: SafeTextField('Caption', 2, 300).nullable().optional(),
    isClientAuthorizedProject: z.boolean().default(false),
    clientAuthorizationId: z.string().trim().min(8).max(64).nullable().optional(),
    linkedResourceType: z.enum(['article', 'case_study', 'enquiry']).nullable().optional(),
    linkedResourceId: z.string().trim().min(8).max(64).nullable().optional(),
    legalHold: z.boolean().default(false),
    retentionUntil: z
      .string()
      .datetime({ offset: false })
      .refine((v) => v.endsWith('Z'), { message: 'retentionUntil must be a UTC ISO-8601 timestamp.' })
      .nullable()
      .optional(),
  })
  .strict();

export const UpdateMediaMetadataSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    altText: SafeTextField('Alt text', 2, 240).nullable().optional(),
    caption: SafeTextField('Caption', 2, 300).nullable().optional(),
    isClientAuthorizedProject: z.boolean().optional(),
    clientAuthorizationId: z.string().trim().min(8).max(64).nullable().optional(),
    legalHold: z.boolean().optional(),
    retentionUntil: z
      .string()
      .datetime({ offset: false })
      .refine((v) => v.endsWith('Z'), { message: 'retentionUntil must be a UTC ISO-8601 timestamp.' })
      .nullable()
      .optional(),
  })
  .strict();

export const MediaActionExpectedVersionSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict();

export const MediaWithdrawSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    reason: SafeTextField('Withdrawal reason', 3, 400),
  })
  .strict();

function assertMediaStorageEnabled(config: RuntimeConfig, bucketScope: MediaBucketScope): void {
  if (!config.enableMediaStorage) {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Media storage uploads are currently disabled in this environment.'
    );
  }
  if (bucketScope === 'private_attachments' && !config.enablePrivateAttachments) {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Private attachment uploads (ENABLE_PRIVATE_ATTACHMENTS) are disabled in this environment.'
    );
  }
  assertStandardStorageTierPolicy(config);
  if (!config.mediaSigningSecret) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Media token signing secret is not configured.');
  }
}

export async function initiateMediaUploadSession(params: {
  d1: D1Database;
  bindings: WorkerBindings | undefined;
  config: RuntimeConfig;
  actor: AuditActorContext;
  rawInput: z.input<typeof InitiateMediaUploadSchema>;
  nowIso?: string;
}): Promise<{
  uploadId: string;
  assetId: string;
  uploadStatus: 'initiated';
  bucketScope: MediaBucketScope;
  category: MediaCategory;
  storageTier: 'standard';
  objectKey: string;
  uploadUrl: string;
  uploadToken: string;
  expiresAt: string;
  maxBytes: number;
  expectedMimeType: string;
  sanitizedFilename: string;
}> {
  const input = InitiateMediaUploadSchema.parse(params.rawInput);
  const nowIso = params.nowIso ?? new Date().toISOString();

  // RBAC check must precede feature gates so Editors cannot probe Owner-only private buckets
  if (input.bucketScope === 'private_attachments' && params.actor.role !== 'owner') {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only Owner role can initiate private attachment uploads.'
    );
  }

  if (
    params.actor.role !== 'owner' &&
    (input.legalHold ||
      input.retentionUntil !== undefined ||
      input.isClientAuthorizedProject ||
      input.clientAuthorizationId !== undefined)
  ) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only Owner role can set legal hold, retention, or client authorization governance metadata.'
    );
  }

  assertMediaStorageEnabled(params.config, input.bucketScope);
  resolveR2BucketBinding(params.bindings, input.bucketScope);

  const { sanitizedFilename, extension } = sanitizeOriginalFilename(input.originalFilename);
  const normalizedMime = input.declaredMimeType.trim().toLowerCase();
  validateScopeCategoryAndMime({
    bucketScope: input.bucketScope,
    category: input.category,
    declaredMimeType: normalizedMime,
    extension,
  });

  const maxAllowedForScope =
    input.bucketScope === 'public_cms'
      ? params.config.maxImageUploadBytes
      : params.config.maxPrivateDocBytes;
  if (input.declaredMaxBytes > maxAllowedForScope) {
    throw new ApiError(
      413,
      'PAYLOAD_TOO_LARGE',
      `Declared upload byte limit (${input.declaredMaxBytes}) exceeds policy maximum (${maxAllowedForScope}) for '${input.bucketScope}'.`
    );
  }

  const db = createDatabaseClient(params.d1);
  if (input.clientAuthorizationId) {
    const [authRow] = await db
      .select()
      .from(clientAuthorizations)
      .where(eq(clientAuthorizations.id, input.clientAuthorizationId))
      .limit(1);
    if (!authRow) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Referenced client authorization record does not exist.'
      );
    }
  }

  const assetId = crypto.randomUUID();
  const uploadId = crypto.randomUUID();
  const tokenNonce = crypto.randomUUID();
  const quarantineKey = buildQuarantineObjectKey({
    bucketScope: input.bucketScope,
    assetId,
    uploadId,
    fileExtension: extension,
    nowIso,
  });
  const finalObjectKey = buildFinalMediaObjectKey({
    bucketScope: input.bucketScope,
    category: input.category,
    assetId,
    fileExtension: extension,
    nowIso,
  });

  const nowEpoch = Math.floor(new Date(nowIso).getTime() / 1000);
  const { token: uploadToken, expiresAtIso } = await issueMediaUploadToken({
    sessionId: uploadId,
    assetId,
    bucketScope: input.bucketScope,
    expectedMimeType: normalizedMime,
    maxBytes: input.declaredMaxBytes,
    actorEmail: params.actor.email,
    nonce: tokenNonce,
    ttlSeconds: params.config.mediaUploadTokenTtlSeconds,
    secret: params.config.mediaSigningSecret!,
    nowEpochSeconds: nowEpoch,
  });

  const quotaRepo = createStorageQuotaRepository(db, params.d1);
  const quotaBounds = getQuotaLimitForBucket(params.config, input.bucketScope);

  const ensureCounterStmt = quotaRepo.buildEnsureCounterStatement(input.bucketScope, nowIso);
  const reserveStmt = quotaRepo.buildReserveQuotaStatement({
    bucketScope: input.bucketScope,
    reserveBytes: input.declaredMaxBytes,
    maxBucketBytes: quotaBounds.maxBucketBytes,
    maxPendingUploads: quotaBounds.maxPendingUploads,
    nowIso,
  });

  const insertAssetStmt = params.d1
    .prepare(
      `INSERT INTO media_assets (
        id, bucket_scope, category, storage_tier, object_key, quarantine_key,
        original_filename_sanitized, declared_mime_type, file_extension, byte_size,
        alt_text, caption, lifecycle_status, validation_status, screening_status,
        is_client_authorized_project, client_authorization_id,
        linked_resource_type, linked_resource_id, legal_hold, retention_until,
        version, created_by_identity_id, created_by_actor, created_at, updated_at
      )
      SELECT ?, ?, ?, 'standard', ?, ?, ?, ?, ?, 0, ?, ?, 'quarantined', 'pending', 'pending',
             ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?
      WHERE (SELECT changes()) = 1`
    )
    .bind(
      assetId,
      input.bucketScope,
      input.category,
      finalObjectKey,
      quarantineKey,
      sanitizedFilename,
      normalizedMime,
      extension,
      input.altText ?? null,
      input.caption ?? null,
      input.isClientAuthorizedProject ? 1 : 0,
      input.clientAuthorizationId ?? null,
      input.linkedResourceType ?? null,
      input.linkedResourceId ?? null,
      input.legalHold ? 1 : 0,
      input.retentionUntil ?? null,
      params.actor.identityId ?? null,
      params.actor.email,
      nowIso,
      nowIso
    );

  const insertSessionStmt = params.d1
    .prepare(
      `INSERT INTO media_upload_sessions (
        id, media_asset_id, bucket_scope, category, quarantine_object_key, final_object_key,
        expected_mime_type, declared_max_bytes, reserved_quota_bytes, declared_sha256,
        upload_status, token_nonce, expires_at, created_by_identity_id, created_by_actor,
        created_at, updated_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initiated', ?, ?, ?, ?, ?, ?
      WHERE (SELECT changes()) = 1`
    )
    .bind(
      uploadId,
      assetId,
      input.bucketScope,
      input.category,
      quarantineKey,
      finalObjectKey,
      normalizedMime,
      input.declaredMaxBytes,
      input.declaredMaxBytes,
      input.declaredSha256?.toLowerCase() ?? null,
      tokenNonce,
      expiresAtIso,
      params.actor.identityId ?? null,
      params.actor.email,
      nowIso,
      nowIso
    );

  const auditStmt = buildConditionalAuditInsertStatement(
    params.d1,
    params.actor,
    {
      eventCategory: 'media',
      eventType: 'MEDIA_UPLOAD_INITIATED',
      targetCategory: 'media_upload',
      targetId: uploadId,
      metadata: {
        assetId,
        bucketScope: input.bucketScope,
        category: input.category,
        declaredMaxBytes: input.declaredMaxBytes,
        expectedMimeType: normalizedMime,
      },
    },
    nowIso
  );

  const results = await params.d1.batch([
    ensureCounterStmt,
    reserveStmt,
    insertAssetStmt,
    insertSessionStmt,
    auditStmt,
  ]);

  if ((results[1]?.meta.changes ?? 0) !== 1) {
    const currentCounter = await quotaRepo.getCounter(input.bucketScope, nowIso);
    const pendingLimitHit = currentCounter.pendingSessionCount >= quotaBounds.maxPendingUploads;
    const reasonCode = pendingLimitHit
      ? 'PENDING_UPLOAD_LIMIT_EXCEEDED'
      : 'BUCKET_QUOTA_EXCEEDED';

    await params.d1.batch([
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_QUOTA_EXCEEDED',
          targetCategory: 'storage_quota',
          targetId: input.bucketScope,
          outcome: 'deny',
          reasonCode,
          metadata: {
            bucketScope: input.bucketScope,
            requestedBytes: input.declaredMaxBytes,
            activeBytes: currentCounter.activeBytes,
            reservedBytes: currentCounter.reservedBytes,
            pendingSessionCount: currentCounter.pendingSessionCount,
          },
        },
        nowIso
      ),
    ]);

    throw new ApiError(
      409,
      'CONFLICT',
      pendingLimitHit
        ? `Too many pending media upload sessions for '${input.bucketScope}'.`
        : `Storage quota limit exceeded for '${input.bucketScope}'.`
    );
  }

  return {
    uploadId,
    assetId,
    uploadStatus: 'initiated',
    bucketScope: input.bucketScope,
    category: input.category,
    storageTier: 'standard',
    objectKey: finalObjectKey,
    uploadUrl: `/api/admin/media/uploads/${uploadId}/content`,
    uploadToken,
    expiresAt: expiresAtIso,
    maxBytes: input.declaredMaxBytes,
    expectedMimeType: normalizedMime,
    sanitizedFilename,
  };
}

export async function uploadBinaryToQuarantine(params: {
  d1: D1Database;
  bindings: WorkerBindings | undefined;
  config: RuntimeConfig;
  actor: AuditActorContext;
  uploadId: string;
  uploadToken: string | undefined;
  contentTypeHeader: string | undefined;
  contentEncodingHeader: string | undefined;
  contentLengthHeader: string | undefined;
  headerSha256: string | undefined;
  bodyStream: ReadableStream<Uint8Array> | null;
  nowIso?: string;
}): Promise<{
  uploadId: string;
  assetId: string;
  uploadStatus: 'uploaded_quarantine';
  validationStatus: 'passed';
  screeningStatus: string;
  byteSize: number;
  sha256: string;
  width: number | null;
  height: number | null;
}> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const db = createDatabaseClient(params.d1);
  const mediaRepo = createMediaRepository(db, params.d1);
  const quotaRepo = createStorageQuotaRepository(db, params.d1);

  const session = await mediaRepo.findUploadSessionById(params.uploadId);
  if (!session) {
    throw new ApiError(404, 'NOT_FOUND', 'Media upload session was not found.');
  }

  const bucketScope = session.bucketScope as MediaBucketScope;
  if (bucketScope === 'private_attachments' && params.actor.role !== 'owner') {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only Owner role can upload private attachments.'
    );
  }

  assertMediaStorageEnabled(params.config, bucketScope);
  const bucket = resolveR2BucketBinding(params.bindings, bucketScope);

  if (session.createdByActor.toLowerCase() !== params.actor.email.toLowerCase()) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only the initiating actor can upload binary content for this session.'
    );
  }

  if (!params.uploadToken || !params.uploadToken.trim()) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Missing X-Upload-Token header.');
  }

  const nowEpoch = Math.floor(new Date(nowIso).getTime() / 1000);
  await verifyMediaUploadToken({
    token: params.uploadToken,
    expectedSessionId: session.id,
    expectedAssetId: session.mediaAssetId,
    expectedActorEmail: params.actor.email,
    expectedNonce: session.tokenNonce,
    secret: params.config.mediaSigningSecret!,
    nowEpochSeconds: nowEpoch,
  });

  if (session.uploadStatus !== 'initiated') {
    throw new ApiError(
      409,
      'CONFLICT',
      `Upload session is in status '${session.uploadStatus}' and cannot accept binary content.`
    );
  }

  if (session.expiresAt <= nowIso) {
    await params.d1.batch([
      params.d1
        .prepare(
          `UPDATE media_upload_sessions SET upload_status = 'expired', failure_code = 'SESSION_EXPIRED', updated_at = ? WHERE id = ? AND upload_status = 'initiated'`
        )
        .bind(nowIso, session.id),
      params.d1
        .prepare(
          `UPDATE media_assets SET lifecycle_status = 'rejected', validation_status = 'failed', updated_at = ? WHERE id = ?`
        )
        .bind(nowIso, session.mediaAssetId),
      quotaRepo.buildReleaseReservationStatement({
        bucketScope,
        reservedBytes: session.reservedQuotaBytes,
        nowIso,
      }),
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_UPLOAD_FAILED',
          targetCategory: 'media_upload',
          targetId: session.id,
          outcome: 'deny',
          reasonCode: 'SESSION_EXPIRED',
          metadata: { assetId: session.mediaAssetId, bucketScope },
        },
        nowIso
      ),
    ]);
    throw new ApiError(401, 'UNAUTHORIZED', 'Media upload session has expired.');
  }

  const asset = await mediaRepo.findAssetById(session.mediaAssetId);
  if (!asset) {
    throw new ApiError(404, 'NOT_FOUND', 'Linked media asset record was not found.');
  }

  if (
    params.contentEncodingHeader &&
    params.contentEncodingHeader.trim().toLowerCase() !== 'identity'
  ) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Compressed Content-Encoding is not supported for binary media verification.'
    );
  }

  const rawContentType = (params.contentTypeHeader ?? '').split(';')[0]?.trim().toLowerCase();
  if (!rawContentType || rawContentType !== session.expectedMimeType) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      `Content-Type must match declared session MIME type '${session.expectedMimeType}'.`
    );
  }

  if (params.contentLengthHeader !== undefined) {
    const trimmedLen = params.contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmedLen)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Malformed Content-Length header.');
    }
    const declaredLen = Number.parseInt(trimmedLen, 10);
    if (declaredLen <= 0) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Upload payload cannot be empty.');
    }
    if (declaredLen > session.declaredMaxBytes) {
      throw new ApiError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Upload payload (${declaredLen} bytes) exceeds declared session maximum (${session.declaredMaxBytes} bytes).`
      );
    }
  }

  let normalizedHeaderSha: string | null = null;
  if (params.headerSha256 !== undefined && params.headerSha256.trim() !== '') {
    const trimmedSha = params.headerSha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(trimmedSha)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid X-Content-Sha256 digest format.');
    }
    if (session.declaredSha256 && session.declaredSha256.toLowerCase() !== trimmedSha) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'X-Content-Sha256 header does not match declared session SHA-256.'
      );
    }
    normalizedHeaderSha = trimmedSha;
  }

  if (!params.bodyStream) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Binary upload request body is required.');
  }

  const failSessionAndReleaseQuota = async (paramsFail: {
    failureCode: string;
    reason: string;
    byteSize?: number;
    sha256?: string | null;
    width?: number | null;
    height?: number | null;
    auditType: 'MEDIA_VALIDATION_FAILED' | 'MEDIA_UPLOAD_FAILED';
    warnings?: string[];
  }) => {
    await params.d1.batch([
      params.d1
        .prepare(
          `UPDATE media_upload_sessions
           SET upload_status = 'failed',
               failure_code = ?,
               actual_byte_size = ?,
               actual_sha256 = ?,
               updated_at = ?
           WHERE id = ? AND upload_status = 'initiated'`
        )
        .bind(
          paramsFail.failureCode,
          paramsFail.byteSize ?? null,
          paramsFail.sha256 ?? null,
          nowIso,
          session.id
        ),
      params.d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'rejected',
               validation_status = 'failed',
               validation_summary_json = ?,
               byte_size = ?,
               sha256 = ?,
               width = ?,
               height = ?,
               quarantine_key = NULL,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(
          JSON.stringify({
            code: paramsFail.failureCode,
            reason: paramsFail.reason,
            warnings: paramsFail.warnings ?? [],
          }),
          paramsFail.byteSize ?? 0,
          paramsFail.sha256 ?? null,
          paramsFail.width ?? null,
          paramsFail.height ?? null,
          nowIso,
          asset.id
        ),
      quotaRepo.buildReleaseReservationStatement({
        bucketScope,
        reservedBytes: session.reservedQuotaBytes,
        nowIso,
      }),
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: paramsFail.auditType,
          targetCategory: 'media_upload',
          targetId: session.id,
          outcome: 'deny',
          reasonCode: paramsFail.failureCode,
          metadata: {
            assetId: asset.id,
            bucketScope,
            byteSize: paramsFail.byteSize ?? null,
          },
        },
        nowIso
      ),
    ]);
  };

  const reader = params.bodyStream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > session.declaredMaxBytes) {
        await reader.cancel();
        await failSessionAndReleaseQuota({
          failureCode: 'PAYLOAD_TOO_LARGE',
          reason: `Streaming upload exceeded session limit (${session.declaredMaxBytes} bytes).`,
          byteSize: totalBytes,
          auditType: 'MEDIA_VALIDATION_FAILED',
        });
        throw new ApiError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Binary payload exceeded allowed session limit (${session.declaredMaxBytes} bytes).`
        );
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const { validateUploadedBinary } = await import('./fileValidation');
  const expectedSha = normalizedHeaderSha ?? session.declaredSha256;
  const validation = await validateUploadedBinary({
    bytes: combined,
    expectedMimeType: session.expectedMimeType,
    bucketScope,
    maxBytes: session.declaredMaxBytes,
    ...(expectedSha ? { expectedSha256Hex: expectedSha } : {}),
  });

  if (!validation.valid || !validation.sniffedMimeType) {
    await failSessionAndReleaseQuota({
      failureCode: validation.failureCode ?? 'VALIDATION_FAILED',
      reason: validation.failureReason ?? 'Binary payload failed structural verification.',
      byteSize: validation.byteSize,
      sha256: validation.sha256Hex,
      width: null,
      height: null,
      auditType: 'MEDIA_VALIDATION_FAILED',
      warnings: validation.warnings,
    });

    if (validation.failureCode === 'PAYLOAD_TOO_LARGE') {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', validation.failureReason!);
    }
    if (
      validation.failureCode === 'UNSUPPORTED_MEDIA_TYPE' ||
      validation.failureCode === 'PDF_NOT_ALLOWED_IN_PUBLIC_BUCKET'
    ) {
      throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', validation.failureReason!);
    }
    throw new ApiError(
      422,
      'VALIDATION_ERROR',
      validation.failureReason ?? 'Binary media verification failed.'
    );
  }

  const screeningProvider = resolveMediaScreeningProvider(params.config);
  const screening = await screeningProvider.screenBinary({
    bytes: combined,
    mimeType: validation.sniffedMimeType,
    config: params.config,
  });

  // Always write verified upload strictly into R2 quarantine key first, never directly to public/final key
  await bucket.put(session.quarantineObjectKey, combined, {
    httpMetadata: {
      contentType: validation.sniffedMimeType,
      ...(bucketScope === 'private_attachments'
        ? { contentDisposition: `attachment; filename="${asset.originalFilenameSanitized}"` }
        : {}),
    },
    customMetadata: {
      assetId: asset.id,
      uploadId: session.id,
      bucketScope,
      category: session.category,
      sha256: validation.sha256Hex,
      screeningStatus: screening.status,
      storageTier: 'standard',
    },
  });

  if (
    screening.status === 'quarantined_flagged' ||
    screening.status === 'unconfigured_blocked'
  ) {
    await params.d1.batch([
      params.d1
        .prepare(
          `UPDATE media_upload_sessions
           SET upload_status = 'failed',
               failure_code = ?,
               actual_byte_size = ?,
               actual_sha256 = ?,
               updated_at = ?
           WHERE id = ? AND upload_status = 'initiated'`
        )
        .bind(
          screening.status.toUpperCase(),
          validation.byteSize,
          validation.sha256Hex,
          nowIso,
          session.id
        ),
      params.d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'quarantined',
               validation_status = 'passed',
               validation_summary_json = ?,
               screening_status = ?,
               screening_provider = ?,
               sniffed_mime_type = ?,
               byte_size = ?,
               sha256 = ?,
               width = ?,
               height = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(
          JSON.stringify({
            warnings: validation.warnings,
            advisoryNote: screening.advisoryNote,
            flaggedReason: screening.flaggedReason ?? null,
          }),
          screening.status,
          screening.provider,
          validation.sniffedMimeType,
          validation.byteSize,
          validation.sha256Hex,
          validation.width,
          validation.height,
          nowIso,
          asset.id
        ),
      quotaRepo.buildReleaseReservationStatement({
        bucketScope,
        reservedBytes: session.reservedQuotaBytes,
        nowIso,
      }),
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_QUARANTINED',
          targetCategory: 'media_asset',
          targetId: asset.id,
          outcome: 'deny',
          reasonCode: screening.status.toUpperCase(),
          metadata: {
            uploadId: session.id,
            bucketScope,
            screeningProvider: screening.provider,
          },
        },
        nowIso
      ),
    ]);

    if (screening.status === 'unconfigured_blocked') {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        screening.flaggedReason ?? 'Malware screening provider is not configured.'
      );
    }
    throw new ApiError(
      422,
      'VALIDATION_ERROR',
      screening.flaggedReason ?? 'Uploaded file was flagged and remains confined in quarantine.'
    );
  }

  const updateSessStmt = params.d1
    .prepare(
      `UPDATE media_upload_sessions
       SET upload_status = 'uploaded_quarantine',
           actual_byte_size = ?,
           actual_sha256 = ?,
           updated_at = ?
       WHERE id = ? AND upload_status = 'initiated'`
    )
    .bind(validation.byteSize, validation.sha256Hex, nowIso, session.id);

  const updateAssetStmt = params.d1
    .prepare(
      `UPDATE media_assets
       SET sniffed_mime_type = ?,
           byte_size = ?,
           sha256 = ?,
           width = ?,
           height = ?,
           validation_status = 'passed',
           validation_summary_json = ?,
           screening_status = ?,
           screening_provider = ?,
           updated_at = ?
       WHERE id = ? AND (SELECT changes()) = 1`
    )
    .bind(
      validation.sniffedMimeType,
      validation.byteSize,
      validation.sha256Hex,
      validation.width,
      validation.height,
      JSON.stringify({
        warnings: validation.warnings,
        advisoryNote: screening.advisoryNote,
      }),
      screening.status,
      screening.provider,
      nowIso,
      asset.id
    );

  const results = await params.d1.batch([updateSessStmt, updateAssetStmt]);
  if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
    throw new ApiError(409, 'CONFLICT', 'Concurrent modification occurred during quarantine upload.');
  }

  return {
    uploadId: session.id,
    assetId: asset.id,
    uploadStatus: 'uploaded_quarantine',
    validationStatus: 'passed',
    screeningStatus: screening.status,
    byteSize: validation.byteSize,
    sha256: validation.sha256Hex,
    width: validation.width,
    height: validation.height,
  };
}

export async function completeMediaUploadSession(params: {
  d1: D1Database;
  bindings: WorkerBindings | undefined;
  config: RuntimeConfig;
  actor: AuditActorContext;
  uploadId: string;
  nowIso?: string;
}): Promise<{
  uploadId: string;
  asset: AdminSafeMediaSummary;
}> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const db = createDatabaseClient(params.d1);
  const mediaRepo = createMediaRepository(db, params.d1);
  const quotaRepo = createStorageQuotaRepository(db, params.d1);

  const session = await mediaRepo.findUploadSessionById(params.uploadId);
  if (!session) {
    throw new ApiError(404, 'NOT_FOUND', 'Media upload session was not found.');
  }

  const bucketScope = session.bucketScope as MediaBucketScope;
  if (bucketScope === 'private_attachments' && params.actor.role !== 'owner') {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only Owner role can complete private attachment uploads.'
    );
  }

  assertMediaStorageEnabled(params.config, bucketScope);
  const bucket = resolveR2BucketBinding(params.bindings, bucketScope);

  if (
    params.actor.role !== 'owner' &&
    session.createdByActor.toLowerCase() !== params.actor.email.toLowerCase()
  ) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only the initiating actor or Owner can complete this upload session.'
    );
  }

  if (session.uploadStatus !== 'uploaded_quarantine') {
    throw new ApiError(
      409,
      'CONFLICT',
      `Upload session cannot be completed from status '${session.uploadStatus}'.`
    );
  }

  if (session.expiresAt <= nowIso) {
    await bucket.delete(session.quarantineObjectKey);
    await params.d1.batch([
      params.d1
        .prepare(
          `UPDATE media_upload_sessions SET upload_status = 'expired', failure_code = 'SESSION_EXPIRED', updated_at = ? WHERE id = ? AND upload_status = 'uploaded_quarantine'`
        )
        .bind(nowIso, session.id),
      params.d1
        .prepare(
          `UPDATE media_assets SET lifecycle_status = 'rejected', quarantine_key = NULL, updated_at = ? WHERE id = ?`
        )
        .bind(nowIso, session.mediaAssetId),
      quotaRepo.buildReleaseReservationStatement({
        bucketScope,
        reservedBytes: session.reservedQuotaBytes,
        nowIso,
      }),
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_UPLOAD_FAILED',
          targetCategory: 'media_upload',
          targetId: session.id,
          outcome: 'deny',
          reasonCode: 'SESSION_EXPIRED',
          metadata: { assetId: session.mediaAssetId, bucketScope },
        },
        nowIso
      ),
    ]);
    throw new ApiError(401, 'UNAUTHORIZED', 'Media upload session expired before completion.');
  }

  const asset = await mediaRepo.findAssetById(session.mediaAssetId);
  if (!asset) {
    throw new ApiError(404, 'NOT_FOUND', 'Linked media asset record was not found.');
  }

  if (
    asset.validationStatus !== 'passed' ||
    (asset.screeningStatus !== 'passed_synthetic_local' &&
      asset.screeningStatus !== 'passed_external')
  ) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Media asset cannot leave quarantine before passing validation and screening.'
    );
  }

  const qObj = await bucket.get(session.quarantineObjectKey);
  if (!qObj) {
    await params.d1.batch([
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_UPLOAD_FAILED',
          targetCategory: 'media_upload',
          targetId: session.id,
          outcome: 'error',
          reasonCode: 'QUARANTINE_OBJECT_MISSING',
          metadata: { assetId: asset.id, bucketScope },
        },
        nowIso
      ),
    ]);
    throw new ApiError(
      409,
      'CONFLICT',
      'Quarantined binary object is missing; upload cannot be completed.'
    );
  }

  const bytes = new Uint8Array(await qObj.arrayBuffer());
  const actualSha = await computeSha256Hex(bytes);
  if (
    bytes.byteLength !== session.actualByteSize ||
    actualSha !== session.actualSha256 ||
    actualSha !== asset.sha256
  ) {
    await params.d1.batch([
      buildDirectAuditInsertStatement(
        params.d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_UPLOAD_FAILED',
          targetCategory: 'media_upload',
          targetId: session.id,
          outcome: 'deny',
          reasonCode: 'QUARANTINE_INTEGRITY_MISMATCH',
          metadata: { assetId: asset.id, bucketScope },
        },
        nowIso
      ),
    ]);
    throw new ApiError(
      409,
      'CONFLICT',
      'Quarantined object checksum integrity check failed.'
    );
  }

  await bucket.put(session.finalObjectKey, bytes, {
    httpMetadata: {
      contentType: asset.sniffedMimeType ?? session.expectedMimeType,
      ...(bucketScope === 'private_attachments'
        ? { contentDisposition: `attachment; filename="${asset.originalFilenameSanitized}"` }
        : {}),
    },
    customMetadata: {
      assetId: asset.id,
      bucketScope,
      category: asset.category,
      sha256: actualSha,
      storageTier: 'standard',
      lifecycleStatus: 'validated',
    },
  });

  await bucket.delete(session.quarantineObjectKey);

  const markSessionCompleteStmt = params.d1
    .prepare(
      `UPDATE media_upload_sessions
       SET upload_status = 'completed',
           completed_at = ?,
           updated_at = ?
       WHERE id = ? AND upload_status = 'uploaded_quarantine'`
    )
    .bind(nowIso, nowIso, session.id);

  const promoteAssetStmt = params.d1
    .prepare(
      `UPDATE media_assets
       SET lifecycle_status = 'validated',
           quarantine_key = NULL,
           version = version + 1,
           updated_at = ?
       WHERE id = ?
         AND validation_status = 'passed'
         AND screening_status IN ('passed_synthetic_local', 'passed_external')
         AND (SELECT changes()) = 1`
    )
    .bind(nowIso, asset.id);

  const commitQuotaStmt = params.d1
    .prepare(
      `UPDATE storage_usage_counters
       SET active_bytes = active_bytes + ?,
           reserved_bytes = MAX(0, reserved_bytes - ?),
           active_object_count = active_object_count + 1,
           pending_session_count = MAX(0, pending_session_count - 1),
           updated_at = ?
       WHERE bucket_scope = ? AND (SELECT changes()) = 1`
    )
    .bind(bytes.byteLength, session.reservedQuotaBytes, nowIso, bucketScope);

  const auditStmt = buildConditionalAuditInsertStatement(
    params.d1,
    params.actor,
    {
      eventCategory: 'media',
      eventType: 'MEDIA_UPLOAD_COMPLETED',
      targetCategory: 'media_asset',
      targetId: asset.id,
      metadata: {
        uploadId: session.id,
        bucketScope,
        category: asset.category,
        byteSize: bytes.byteLength,
        storageTier: 'standard',
      },
    },
    nowIso
  );

  const results = await params.d1.batch([
    markSessionCompleteStmt,
    promoteAssetStmt,
    commitQuotaStmt,
    auditStmt,
  ]);

  if ((results[0]?.meta.changes ?? 0) !== 1 || (results[3]?.meta.changes ?? 0) !== 1) {
    throw new ApiError(409, 'CONFLICT', 'Concurrent modification occurred during upload completion.');
  }

  const refreshed = await mediaRepo.findAssetById(asset.id);
  return {
    uploadId: session.id,
    asset: projectAdminMediaSummary(refreshed!),
  };
}
