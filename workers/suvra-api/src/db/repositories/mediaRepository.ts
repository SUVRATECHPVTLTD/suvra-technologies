import { and, desc, eq } from 'drizzle-orm';
import {
  buildConditionalAuditInsertStatement,
  buildDirectAuditInsertStatement,
  type AuditActorContext,
} from '../../lib/cms/publicationService';
import type { SuvraDatabase } from '../client';
import type {
  MediaBucketScope,
  MediaCategory,
  MediaLifecycleStatus,
} from '../constants';
import { clientAuthorizations, mediaAssets, mediaUploadSessions } from '../schema';
import type {
  AdminSafeMediaSummary,
  MediaAssetRow,
  MediaUploadSessionRow,
  PaginatedResult,
} from '../types';
import { clampPagination } from './enquiriesRepository';
import type { WorkflowOutcome } from './pricingRepository';
import { createStorageQuotaRepository } from './storageQuotaRepository';

export function projectAdminMediaSummary(row: MediaAssetRow): AdminSafeMediaSummary {
  const isPublicEligible =
    row.bucketScope === 'public_cms' &&
    row.lifecycleStatus === 'approved' &&
    row.validationStatus === 'passed' &&
    (row.screeningStatus === 'passed_synthetic_local' ||
      row.screeningStatus === 'passed_external');

  return {
    id: row.id,
    bucketScope: row.bucketScope,
    category: row.category,
    storageTier: row.storageTier,
    objectKey: row.objectKey,
    originalFilenameSanitized: row.originalFilenameSanitized,
    declaredMimeType: row.declaredMimeType,
    sniffedMimeType: row.sniffedMimeType,
    fileExtension: row.fileExtension,
    byteSize: row.byteSize,
    sha256: row.sha256,
    width: row.width,
    height: row.height,
    altText: row.altText,
    caption: row.caption,
    lifecycleStatus: row.lifecycleStatus,
    validationStatus: row.validationStatus,
    screeningStatus: row.screeningStatus,
    screeningProvider: row.screeningProvider,
    isClientAuthorizedProject: row.isClientAuthorizedProject === 1,
    clientAuthorizationId: row.clientAuthorizationId,
    linkedResourceType: row.linkedResourceType,
    linkedResourceId: row.linkedResourceId,
    legalHold: row.legalHold === 1,
    retentionUntil: row.retentionUntil,
    version: row.version,
    createdByActor: row.createdByActor,
    submittedByActor: row.submittedByActor,
    submittedAt: row.submittedAt,
    approvedByActor: row.approvedByActor,
    approvedAt: row.approvedAt,
    withdrawnByActor: row.withdrawnByActor,
    withdrawnAt: row.withdrawnAt,
    withdrawalReason: row.withdrawalReason,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    publicDeliveryUrl: isPublicEligible ? `/api/media/${row.id}` : null,
  };
}

export function createMediaRepository(db: SuvraDatabase, d1: D1Database) {
  const quotaRepo = createStorageQuotaRepository(db, d1);

  return {
    async findAssetById(assetId: string): Promise<MediaAssetRow | null> {
      const [row] = await db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, assetId))
        .limit(1);
      return row ?? null;
    },

    async findUploadSessionById(uploadId: string): Promise<MediaUploadSessionRow | null> {
      const [row] = await db
        .select()
        .from(mediaUploadSessions)
        .where(eq(mediaUploadSessions.id, uploadId))
        .limit(1);
      return row ?? null;
    },

    async listAssetsForAdmin(params?: {
      bucketScope?: MediaBucketScope;
      category?: MediaCategory;
      lifecycleStatus?: MediaLifecycleStatus;
      limit?: number;
      offset?: number;
    }): Promise<PaginatedResult<AdminSafeMediaSummary>> {
      const { limit, offset } = clampPagination(params?.limit ?? 25, params?.offset ?? 0);
      const conditions = [];
      if (params?.bucketScope) conditions.push(eq(mediaAssets.bucketScope, params.bucketScope));
      if (params?.category) conditions.push(eq(mediaAssets.category, params.category));
      if (params?.lifecycleStatus) {
        conditions.push(eq(mediaAssets.lifecycleStatus, params.lifecycleStatus));
      }

      const rows = await db
        .select()
        .from(mediaAssets)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(mediaAssets.createdAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      return {
        items: rows.slice(0, limit).map(projectAdminMediaSummary),
        limit,
        offset,
        hasMore,
      };
    },

    async updateAssetMetadata(params: {
      assetId: string;
      expectedVersion: number;
      altText?: string | null;
      caption?: string | null;
      isClientAuthorizedProject?: boolean;
      clientAuthorizationId?: string | null;
      legalHold?: boolean;
      retentionUntil?: string | null;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<MediaAssetRow>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const asset = await this.findAssetById(params.assetId);
      if (!asset) {
        return { ok: false, code: 'NOT_FOUND', message: 'Media asset was not found.' };
      }
      if (asset.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${asset.version}.`,
        };
      }
      if (asset.lifecycleStatus === 'deleted' || asset.lifecycleStatus === 'delete_pending') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Deleted or delete-pending media assets cannot be edited.',
        };
      }
      if (asset.bucketScope === 'private_attachments' && params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can modify private attachment metadata.',
        };
      }
      if (asset.lifecycleStatus === 'approved' && params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can modify metadata of already-approved media assets.',
        };
      }

      const isGovernanceMutation =
        params.legalHold !== undefined ||
        params.retentionUntil !== undefined ||
        params.clientAuthorizationId !== undefined ||
        params.isClientAuthorizedProject !== undefined;
      if (isGovernanceMutation && params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can alter legal hold, retention, or client authorization fields.',
        };
      }

      const nextClientAuthId =
        params.clientAuthorizationId !== undefined
          ? params.clientAuthorizationId
          : asset.clientAuthorizationId;

      if (nextClientAuthId) {
        const [authRow] = await db
          .select()
          .from(clientAuthorizations)
          .where(eq(clientAuthorizations.id, nextClientAuthId))
          .limit(1);
        if (!authRow) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Referenced client authorization record does not exist.',
          };
        }
      }

      const nextAltText = params.altText !== undefined ? params.altText : asset.altText;
      const nextCaption = params.caption !== undefined ? params.caption : asset.caption;
      const nextIsClientAuth =
        params.isClientAuthorizedProject !== undefined
          ? params.isClientAuthorizedProject
            ? 1
            : 0
          : asset.isClientAuthorizedProject;
      const nextLegalHold =
        params.legalHold !== undefined ? (params.legalHold ? 1 : 0) : asset.legalHold;
      const nextRetention =
        params.retentionUntil !== undefined ? params.retentionUntil : asset.retentionUntil;

      const updateStmt = d1
        .prepare(
          `UPDATE media_assets
           SET alt_text = ?,
               caption = ?,
               is_client_authorized_project = ?,
               client_authorization_id = ?,
               legal_hold = ?,
               retention_until = ?,
               version = version + 1,
               updated_at = ?
           WHERE id = ? AND version = ? AND lifecycle_status NOT IN ('deleted', 'delete_pending')`
        )
        .bind(
          nextAltText,
          nextCaption,
          nextIsClientAuth,
          nextClientAuthId,
          nextLegalHold,
          nextRetention,
          nowIso,
          params.assetId,
          params.expectedVersion
        );

      const results = await d1.batch([updateStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent media update detected.' };
      }

      const updated = await this.findAssetById(params.assetId);
      return { ok: true, data: updated! };
    },

    async submitForReview(params: {
      assetId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<MediaAssetRow>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const asset = await this.findAssetById(params.assetId);
      if (!asset) {
        return { ok: false, code: 'NOT_FOUND', message: 'Media asset was not found.' };
      }
      if (asset.bucketScope === 'private_attachments' && params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can submit private attachments for review.',
        };
      }
      if (asset.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${asset.version}.`,
        };
      }
      if (asset.validationStatus !== 'passed') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset must pass binary validation before review submission.',
        };
      }
      if (
        asset.screeningStatus !== 'passed_synthetic_local' &&
        asset.screeningStatus !== 'passed_external'
      ) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset must pass malware screening before review submission.',
        };
      }
      if (asset.lifecycleStatus !== 'validated' && asset.lifecycleStatus !== 'rejected') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: `Media asset in status '${asset.lifecycleStatus}' cannot be submitted for review.`,
        };
      }

      const updateStmt = d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'in_review',
               submitted_by_actor = ?,
               submitted_at = ?,
               version = version + 1,
               updated_at = ?
           WHERE id = ?
             AND version = ?
             AND validation_status = 'passed'
             AND screening_status IN ('passed_synthetic_local', 'passed_external')
             AND lifecycle_status IN ('validated', 'rejected')`
        )
        .bind(params.actor.email, nowIso, nowIso, params.assetId, params.expectedVersion);

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_REVIEW_SUBMITTED',
          targetCategory: 'media_asset',
          targetId: params.assetId,
          metadata: {
            bucketScope: asset.bucketScope,
            category: asset.category,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent media update prevented review submission.',
        };
      }

      const updated = await this.findAssetById(params.assetId);
      return { ok: true, data: updated! };
    },

    async approveAsset(params: {
      assetId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<MediaAssetRow>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can approve media assets.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const asset = await this.findAssetById(params.assetId);
      if (!asset) {
        return { ok: false, code: 'NOT_FOUND', message: 'Media asset was not found.' };
      }
      if (asset.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${asset.version}.`,
        };
      }
      if (asset.lifecycleStatus !== 'in_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset must be submitted for review (in_review) before approval.',
        };
      }
      if (asset.validationStatus !== 'passed') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset has not passed file validation.',
        };
      }
      if (
        asset.screeningStatus !== 'passed_synthetic_local' &&
        asset.screeningStatus !== 'passed_external'
      ) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset has not cleared malware screening.',
        };
      }

      if (asset.isClientAuthorizedProject === 1) {
        if (!asset.clientAuthorizationId) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Client-project media requires a linked verified client authorization record.',
          };
        }
        const [auth] = await db
          .select()
          .from(clientAuthorizations)
          .where(eq(clientAuthorizations.id, asset.clientAuthorizationId))
          .limit(1);
        if (!auth || auth.verificationStatus !== 'verified') {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Linked client authorization record is not verified.',
          };
        }
        if (auth.expiresAt && auth.expiresAt <= nowIso) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Linked client authorization record has expired.',
          };
        }
      }

      const updateStmt = d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'approved',
               approved_by_identity_id = ?,
               approved_by_actor = ?,
               approved_at = ?,
               version = version + 1,
               updated_at = ?
           WHERE id = ?
             AND version = ?
             AND lifecycle_status = 'in_review'
             AND validation_status = 'passed'
             AND screening_status IN ('passed_synthetic_local', 'passed_external')`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          params.assetId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_APPROVED',
          targetCategory: 'media_asset',
          targetId: params.assetId,
          metadata: {
            bucketScope: asset.bucketScope,
            category: asset.category,
            byteSize: asset.byteSize,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent media update prevented approval.',
        };
      }

      const updated = await this.findAssetById(params.assetId);
      return { ok: true, data: updated! };
    },

    async withdrawAsset(params: {
      assetId: string;
      expectedVersion: number;
      reason: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<MediaAssetRow>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can withdraw media assets.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const asset = await this.findAssetById(params.assetId);
      if (!asset) {
        return { ok: false, code: 'NOT_FOUND', message: 'Media asset was not found.' };
      }
      if (asset.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${asset.version}.`,
        };
      }
      if (asset.lifecycleStatus === 'deleted' || asset.lifecycleStatus === 'delete_pending') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Deleted media assets cannot be withdrawn.',
        };
      }

      const updateStmt = d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'withdrawn',
               withdrawn_by_actor = ?,
               withdrawn_at = ?,
               withdrawal_reason = ?,
               version = version + 1,
               updated_at = ?
           WHERE id = ?
             AND version = ?
             AND lifecycle_status NOT IN ('deleted', 'delete_pending')`
        )
        .bind(
          params.actor.email,
          nowIso,
          params.reason,
          nowIso,
          params.assetId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_WITHDRAWN',
          targetCategory: 'media_asset',
          targetId: params.assetId,
          metadata: {
            bucketScope: asset.bucketScope,
            previousStatus: asset.lifecycleStatus,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent media update prevented withdrawal.',
        };
      }

      const updated = await this.findAssetById(params.assetId);
      return { ok: true, data: updated! };
    },

    async deleteAssetSafely(params: {
      assetId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      bucket: R2Bucket | undefined;
      nowIso?: string;
    }): Promise<WorkflowOutcome<MediaAssetRow>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can delete media assets.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const asset = await this.findAssetById(params.assetId);
      if (!asset) {
        return { ok: false, code: 'NOT_FOUND', message: 'Media asset was not found.' };
      }
      if (asset.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${asset.version}.`,
        };
      }
      if (asset.legalHold === 1) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset under active legal hold cannot be deleted.',
        };
      }
      if (asset.lifecycleStatus === 'deleted') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Media asset is already deleted.' };
      }

      const activeArticleRef = await d1
        .prepare(
          `SELECT a.id FROM cms_articles a
           INNER JOIN cms_article_revisions r ON r.id = a.published_revision_id
           WHERE a.status = 'published' AND r.media_asset_id = ?
           LIMIT 1`
        )
        .bind(params.assetId)
        .first<{ id: string }>();
      if (activeArticleRef) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset is referenced by a currently published article; unpublish or swap revision first.',
        };
      }

      const activeCsRef = await d1
        .prepare(
          `SELECT cs.id FROM cms_case_studies cs
           INNER JOIN cms_case_study_revisions r ON r.id = cs.published_revision_id
           WHERE cs.status = 'published' AND r.media_asset_id = ?
           LIMIT 1`
        )
        .bind(params.assetId)
        .first<{ id: string }>();
      if (activeCsRef) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Media asset is referenced by a currently published case study; unpublish or swap revision first.',
        };
      }

      const pendingStmt = d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'delete_pending',
               version = version + 1,
               updated_at = ?
           WHERE id = ? AND version = ? AND legal_hold = 0 AND lifecycle_status != 'deleted'`
        )
        .bind(nowIso, params.assetId, params.expectedVersion);

      const pendingRes = await d1.batch([pendingStmt]);
      if ((pendingRes[0]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent media modification prevented deletion.',
        };
      }

      // Delete R2 objects only AFTER D1 transitioned safely to delete_pending
      if (params.bucket) {
        if (asset.objectKey) {
          await params.bucket.delete(asset.objectKey);
        }
        if (asset.quarantineKey && asset.quarantineKey !== asset.objectKey) {
          await params.bucket.delete(asset.quarantineKey);
        }
      }

      const finalizeStmt = d1
        .prepare(
          `UPDATE media_assets
           SET lifecycle_status = 'deleted',
               deleted_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(nowIso, nowIso, params.assetId);

      const releaseStmt = quotaRepo.buildReleaseActiveBytesStatement({
        bucketScope: asset.bucketScope as MediaBucketScope,
        byteSize: asset.byteSize,
        nowIso,
      });

      const auditStmt = buildDirectAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'media',
          eventType: 'MEDIA_DELETED',
          targetCategory: 'media_asset',
          targetId: params.assetId,
          metadata: {
            bucketScope: asset.bucketScope,
            byteSize: asset.byteSize,
            previousStatus: asset.lifecycleStatus,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      await d1.batch([finalizeStmt, releaseStmt, auditStmt]);

      const updated = await this.findAssetById(params.assetId);
      return { ok: true, data: updated! };
    },
  };
}
