import type { MediaBucketScope } from '../constants';
import type { StorageUsageCounterRow } from '../types';
import type { SuvraDatabase } from '../client';
import { storageUsageCounters } from '../schema';
import { eq } from 'drizzle-orm';
import type { RuntimeConfig } from '../../types/api';

export interface BucketQuotaCheckResult {
  allowed: boolean;
  reason?: 'BUCKET_QUOTA_EXCEEDED' | 'PENDING_UPLOAD_LIMIT_EXCEEDED';
  counter: StorageUsageCounterRow;
}

export function getQuotaLimitForBucket(config: RuntimeConfig, bucketScope: MediaBucketScope): {
  maxBucketBytes: number;
  maxPendingUploads: number;
} {
  return {
    maxBucketBytes:
      bucketScope === 'public_cms'
        ? config.maxPublicMediaBucketBytes
        : config.maxPrivateAttachmentsBucketBytes,
    maxPendingUploads: config.maxPendingMediaUploads,
  };
}

export function createStorageQuotaRepository(db: SuvraDatabase, d1: D1Database) {
  return {
    async ensureCountersExist(nowIso = new Date().toISOString()): Promise<void> {
      await d1.batch([
        d1
          .prepare(
            `INSERT OR IGNORE INTO storage_usage_counters (
              bucket_scope, active_bytes, reserved_bytes, active_object_count, pending_session_count, updated_at
            ) VALUES ('public_cms', 0, 0, 0, 0, ?)`
          )
          .bind(nowIso),
        d1
          .prepare(
            `INSERT OR IGNORE INTO storage_usage_counters (
              bucket_scope, active_bytes, reserved_bytes, active_object_count, pending_session_count, updated_at
            ) VALUES ('private_attachments', 0, 0, 0, 0, ?)`
          )
          .bind(nowIso),
      ]);
    },

    async getCounter(bucketScope: MediaBucketScope, nowIso = new Date().toISOString()): Promise<StorageUsageCounterRow> {
      await this.ensureCountersExist(nowIso);
      const [row] = await db
        .select()
        .from(storageUsageCounters)
        .where(eq(storageUsageCounters.bucketScope, bucketScope))
        .limit(1);

      if (!row) {
        return {
          bucketScope,
          activeBytes: 0,
          reservedBytes: 0,
          activeObjectCount: 0,
          pendingSessionCount: 0,
          lastReconciledAt: null,
          updatedAt: nowIso,
        };
      }
      return row;
    },

    async listAllCounters(nowIso = new Date().toISOString()): Promise<StorageUsageCounterRow[]> {
      await this.ensureCountersExist(nowIso);
      return db.select().from(storageUsageCounters);
    },

    buildEnsureCounterStatement(bucketScope: MediaBucketScope, nowIso: string): D1PreparedStatement {
      return d1
        .prepare(
          `INSERT OR IGNORE INTO storage_usage_counters (
            bucket_scope, active_bytes, reserved_bytes, active_object_count, pending_session_count, updated_at
          ) VALUES (?, 0, 0, 0, 0, ?)`
        )
        .bind(bucketScope, nowIso);
    },

    buildReserveQuotaStatement(params: {
      bucketScope: MediaBucketScope;
      reserveBytes: number;
      maxBucketBytes: number;
      maxPendingUploads: number;
      nowIso: string;
    }): D1PreparedStatement {
      return d1
        .prepare(
          `UPDATE storage_usage_counters
           SET reserved_bytes = reserved_bytes + ?,
               pending_session_count = pending_session_count + 1,
               updated_at = ?
           WHERE bucket_scope = ?
             AND (active_bytes + reserved_bytes + ?) <= ?
             AND (pending_session_count + 1) <= ?`
        )
        .bind(
          params.reserveBytes,
          params.nowIso,
          params.bucketScope,
          params.reserveBytes,
          params.maxBucketBytes,
          params.maxPendingUploads
        );
    },

    buildCommitUploadQuotaStatement(params: {
      bucketScope: MediaBucketScope;
      reservedBytes: number;
      actualBytes: number;
      nowIso: string;
    }): D1PreparedStatement {
      return d1
        .prepare(
          `UPDATE storage_usage_counters
           SET active_bytes = active_bytes + ?,
               reserved_bytes = MAX(0, reserved_bytes - ?),
               active_object_count = active_object_count + 1,
               pending_session_count = MAX(0, pending_session_count - 1),
               updated_at = ?
           WHERE bucket_scope = ?`
        )
        .bind(params.actualBytes, params.reservedBytes, params.nowIso, params.bucketScope);
    },

    buildReleaseReservationStatement(params: {
      bucketScope: MediaBucketScope;
      reservedBytes: number;
      nowIso: string;
    }): D1PreparedStatement {
      return d1
        .prepare(
          `UPDATE storage_usage_counters
           SET reserved_bytes = MAX(0, reserved_bytes - ?),
               pending_session_count = MAX(0, pending_session_count - 1),
               updated_at = ?
           WHERE bucket_scope = ?`
        )
        .bind(params.reservedBytes, params.nowIso, params.bucketScope);
    },

    buildReleaseActiveBytesStatement(params: {
      bucketScope: MediaBucketScope;
      byteSize: number;
      nowIso: string;
    }): D1PreparedStatement {
      return d1
        .prepare(
          `UPDATE storage_usage_counters
           SET active_bytes = MAX(0, active_bytes - ?),
               active_object_count = MAX(0, active_object_count - 1),
               updated_at = ?
           WHERE bucket_scope = ?`
        )
        .bind(params.byteSize, params.nowIso, params.bucketScope);
    },
  };
}
