import { z } from 'zod';
import { createDatabaseClient } from '../../db/client';
import { MEDIA_BUCKET_SCOPES, type MediaBucketScope } from '../../db/constants';
import { createStorageQuotaRepository } from '../../db/repositories/storageQuotaRepository';
import {
  buildDirectAuditInsertStatement,
  type AuditActorContext,
} from '../cms/publicationService';
import { ApiError } from '../errors';
import { resolveR2BucketBinding } from '../storage/r2Binding';
import type { RuntimeConfig, WorkerBindings } from '../../types/api';

export const MediaReconcileRequestSchema = z
  .object({
    bucketScope: z.enum([...MEDIA_BUCKET_SCOPES, 'all'] as const).default('all'),
    dryRun: z.boolean().default(true),
    maxItemsPerBucket: z.number().int().min(1).max(100).default(50),
  })
  .strict();

export interface BucketReconciliationSummary {
  bucketScope: MediaBucketScope;
  expiredSessionsFound: number;
  expiredSessionsCleaned: number;
  deletePendingFinalized: number;
  orphanedR2ObjectsFound: number;
  orphanedR2ObjectsDeleted: number;
  missingR2ObjectAssetIds: string[];
  recomputedActiveBytes: number;
  recomputedReservedBytes: number;
  recomputedActiveObjectCount: number;
  recomputedPendingSessionCount: number;
}

export interface MediaReconciliationReport {
  dryRun: boolean;
  reconciledAt: string;
  buckets: BucketReconciliationSummary[];
}

export async function executeMediaReconciliation(params: {
  d1: D1Database;
  bindings: WorkerBindings | undefined;
  config: RuntimeConfig;
  actor: AuditActorContext;
  rawInput?: z.input<typeof MediaReconcileRequestSchema>;
  nowIso?: string;
}): Promise<MediaReconciliationReport> {
  if (params.actor.role !== 'owner') {
    throw new ApiError(403, 'FORBIDDEN', 'Only Owner role can run media storage reconciliation.');
  }
  if (!params.config.enableMediaStorage) {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Media storage reconciliation requires ENABLE_MEDIA_STORAGE to be enabled.'
    );
  }

  const input = MediaReconcileRequestSchema.parse(params.rawInput ?? {});
  const nowIso = params.nowIso ?? new Date().toISOString();
  const db = createDatabaseClient(params.d1);
  const quotaRepo = createStorageQuotaRepository(db, params.d1);
  await quotaRepo.ensureCountersExist(nowIso);

  const scopes: MediaBucketScope[] =
    input.bucketScope === 'all' ? ['public_cms', 'private_attachments'] : [input.bucketScope];

  const bucketsReport: BucketReconciliationSummary[] = [];

  for (const scope of scopes) {
    const bucket = resolveR2BucketBinding(params.bindings, scope);

    // 1. Bounded lookup of expired initiated / quarantine sessions
    const expiredSessionsRes = await params.d1
      .prepare(
        `SELECT id, media_asset_id, quarantine_object_key
         FROM media_upload_sessions
         WHERE bucket_scope = ?
           AND upload_status IN ('initiated', 'uploaded_quarantine')
           AND expires_at <= ?
         LIMIT ?`
      )
      .bind(scope, nowIso, input.maxItemsPerBucket)
      .all<{ id: string; media_asset_id: string; quarantine_object_key: string }>();

    const expiredSessions = expiredSessionsRes.results ?? [];
    let expiredSessionsCleaned = 0;

    if (!input.dryRun && expiredSessions.length > 0) {
      for (const sess of expiredSessions) {
        await bucket.delete(sess.quarantine_object_key);
        await params.d1.batch([
          params.d1
            .prepare(
              `UPDATE media_upload_sessions
               SET upload_status = 'expired',
                   failure_code = 'RECONCILED_EXPIRED',
                   updated_at = ?
               WHERE id = ? AND upload_status IN ('initiated', 'uploaded_quarantine')`
            )
            .bind(nowIso, sess.id),
          params.d1
            .prepare(
              `UPDATE media_assets
               SET lifecycle_status = 'rejected',
                   quarantine_key = NULL,
                   updated_at = ?
               WHERE id = ? AND lifecycle_status = 'quarantined' AND legal_hold = 0`
            )
            .bind(nowIso, sess.media_asset_id),
        ]);
        expiredSessionsCleaned += 1;
      }
    }

    // 2. Finalize any stuck delete_pending records (never touch legal_hold=1 or CMS-published assets)
    const stuckDeletesRes = await params.d1
      .prepare(
        `SELECT id, object_key, quarantine_key
         FROM media_assets
         WHERE bucket_scope = ?
           AND lifecycle_status = 'delete_pending'
           AND legal_hold = 0
         LIMIT ?`
      )
      .bind(scope, input.maxItemsPerBucket)
      .all<{ id: string; object_key: string; quarantine_key: string | null }>();

    const stuckDeletes = stuckDeletesRes.results ?? [];
    let deletePendingFinalized = 0;

    if (!input.dryRun && stuckDeletes.length > 0) {
      for (const item of stuckDeletes) {
        const publishedRef = await params.d1
          .prepare(
            `SELECT 1 AS hit FROM cms_articles a
             INNER JOIN cms_article_revisions r ON r.id = a.published_revision_id
             WHERE a.status = 'published' AND r.media_asset_id = ?
             UNION ALL
             SELECT 1 AS hit FROM cms_case_studies cs
             INNER JOIN cms_case_study_revisions cr ON cr.id = cs.published_revision_id
             WHERE cs.status = 'published' AND cr.media_asset_id = ?
             LIMIT 1`
          )
          .bind(item.id, item.id)
          .first<{ hit: number }>();

        if (publishedRef) {
          continue;
        }

        if (item.object_key) await bucket.delete(item.object_key);
        if (item.quarantine_key && item.quarantine_key !== item.object_key) {
          await bucket.delete(item.quarantine_key);
        }

        await params.d1
          .prepare(
            `UPDATE media_assets
             SET lifecycle_status = 'deleted',
                 quarantine_key = NULL,
                 deleted_at = ?,
                 updated_at = ?
             WHERE id = ? AND lifecycle_status = 'delete_pending' AND legal_hold = 0`
          )
          .bind(nowIso, nowIso, item.id)
          .run();
        deletePendingFinalized += 1;
      }
    }

    // 3. Collect known D1 keys to classify orphaned R2 objects safely
    const knownAssetsRes = await params.d1
      .prepare(
        `SELECT id, object_key, quarantine_key, lifecycle_status, legal_hold
         FROM media_assets
         WHERE bucket_scope = ? AND lifecycle_status != 'deleted'
         LIMIT 500`
      )
      .bind(scope)
      .all<{
        id: string;
        object_key: string;
        quarantine_key: string | null;
        lifecycle_status: string;
        legal_hold: number;
      }>();

    const activeSessKeysRes = await params.d1
      .prepare(
        `SELECT quarantine_object_key
         FROM media_upload_sessions
         WHERE bucket_scope = ? AND upload_status IN ('initiated', 'uploaded_quarantine')
         LIMIT 500`
      )
      .bind(scope)
      .all<{ quarantine_object_key: string }>();

    const referencedKeys = new Set<string>();
    for (const a of knownAssetsRes.results ?? []) {
      if (a.object_key) referencedKeys.add(a.object_key);
      if (a.quarantine_key) referencedKeys.add(a.quarantine_key);
    }
    for (const s of activeSessKeysRes.results ?? []) {
      if (s.quarantine_object_key) referencedKeys.add(s.quarantine_object_key);
    }

    const r2Listing = await bucket.list({ limit: input.maxItemsPerBucket });
    let orphanedR2ObjectsFound = 0;
    let orphanedR2ObjectsDeleted = 0;

    for (const obj of r2Listing.objects) {
      if (!referencedKeys.has(obj.key)) {
        orphanedR2ObjectsFound += 1;
        if (!input.dryRun) {
          await bucket.delete(obj.key);
          orphanedR2ObjectsDeleted += 1;
        }
      }
    }

    // 4. Bounded check of active assets to flag missing R2 backing objects
    const activeCheckAssets = (knownAssetsRes.results ?? [])
      .filter((a) =>
        ['validated', 'in_review', 'approved', 'withdrawn'].includes(a.lifecycle_status)
      )
      .slice(0, input.maxItemsPerBucket);

    const missingR2ObjectAssetIds: string[] = [];
    for (const a of activeCheckAssets) {
      const head = await bucket.head(a.object_key);
      if (!head) {
        missingR2ObjectAssetIds.push(a.id);
      }
    }

    // 5. Recompute authoritative D1 active + reserved storage counters
    const activeTotals = await params.d1
      .prepare(
        `SELECT
           COALESCE(SUM(byte_size), 0) AS total_bytes,
           COUNT(*) AS total_count
         FROM media_assets
         WHERE bucket_scope = ?
           AND lifecycle_status IN ('validated', 'in_review', 'approved', 'withdrawn', 'delete_pending')`
      )
      .bind(scope)
      .first<{ total_bytes: number; total_count: number }>();

    const pendingTotals = await params.d1
      .prepare(
        `SELECT
           COALESCE(SUM(reserved_quota_bytes), 0) AS total_reserved,
           COUNT(*) AS total_pending
         FROM media_upload_sessions
         WHERE bucket_scope = ?
           AND upload_status IN ('initiated', 'uploaded_quarantine')
           AND expires_at > ?`
      )
      .bind(scope, nowIso)
      .first<{ total_reserved: number; total_pending: number }>();

    const recomputedActiveBytes = activeTotals?.total_bytes ?? 0;
    const recomputedActiveObjectCount = activeTotals?.total_count ?? 0;
    const recomputedReservedBytes = pendingTotals?.total_reserved ?? 0;
    const recomputedPendingSessionCount = pendingTotals?.total_pending ?? 0;

    if (!input.dryRun) {
      await params.d1
        .prepare(
          `UPDATE storage_usage_counters
           SET active_bytes = ?,
               reserved_bytes = ?,
               active_object_count = ?,
               pending_session_count = ?,
               last_reconciled_at = ?,
               updated_at = ?
           WHERE bucket_scope = ?`
        )
        .bind(
          recomputedActiveBytes,
          recomputedReservedBytes,
          recomputedActiveObjectCount,
          recomputedPendingSessionCount,
          nowIso,
          nowIso,
          scope
        )
        .run();
    }

    bucketsReport.push({
      bucketScope: scope,
      expiredSessionsFound: expiredSessions.length,
      expiredSessionsCleaned,
      deletePendingFinalized,
      orphanedR2ObjectsFound,
      orphanedR2ObjectsDeleted,
      missingR2ObjectAssetIds,
      recomputedActiveBytes,
      recomputedReservedBytes,
      recomputedActiveObjectCount,
      recomputedPendingSessionCount,
    });
  }

  await params.d1.batch([
    buildDirectAuditInsertStatement(
      params.d1,
      params.actor,
      {
        eventCategory: 'media',
        eventType: 'MEDIA_RECONCILIATION_EXECUTED',
        targetCategory: 'storage_quota',
        targetId: input.bucketScope,
        metadata: {
          dryRun: input.dryRun,
          maxItemsPerBucket: input.maxItemsPerBucket,
          bucketCount: bucketsReport.length,
        },
      },
      nowIso
    ),
  ]);

  return {
    dryRun: input.dryRun,
    reconciledAt: nowIso,
    buckets: bucketsReport,
  };
}
