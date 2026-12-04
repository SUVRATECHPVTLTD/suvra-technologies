import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { mediaAssets } from './mediaAssets';

export const mediaUploadSessions = sqliteTable(
  'media_upload_sessions',
  {
    id: text('id').primaryKey(),
    mediaAssetId: text('media_asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    bucketScope: text('bucket_scope').notNull(),
    category: text('category').notNull(),
    quarantineObjectKey: text('quarantine_object_key').notNull(),
    finalObjectKey: text('final_object_key').notNull(),
    expectedMimeType: text('expected_mime_type').notNull(),
    declaredMaxBytes: integer('declared_max_bytes').notNull(),
    reservedQuotaBytes: integer('reserved_quota_bytes').notNull(),
    declaredSha256: text('declared_sha256'),
    actualByteSize: integer('actual_byte_size'),
    actualSha256: text('actual_sha256'),
    uploadStatus: text('upload_status').notNull().default('initiated'),
    tokenNonce: text('token_nonce').notNull(),
    expiresAt: text('expires_at').notNull(),
    completedAt: text('completed_at'),
    failureCode: text('failure_code'),
    createdByIdentityId: text('created_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    createdByActor: text('created_by_actor').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_media_upload_sessions_qkey').on(table.quarantineObjectKey),
    index('idx_media_upload_sessions_status_exp').on(table.uploadStatus, table.expiresAt),
    index('idx_media_upload_sessions_asset').on(table.mediaAssetId),
    check(
      'chk_upload_sess_scope',
      sql`${table.bucketScope} IN ('public_cms', 'private_attachments')`
    ),
    check('chk_upload_sess_max_bytes', sql`${table.declaredMaxBytes} >= 1024`),
    check('chk_upload_sess_reserved_nonneg', sql`${table.reservedQuotaBytes} >= 0`),
    check(
      'chk_upload_sess_status',
      sql`${table.uploadStatus} IN ('initiated', 'uploaded_quarantine', 'completed', 'expired', 'failed', 'cancelled')`
    ),
    check('chk_upload_sess_expires_utc', sql`${table.expiresAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_upload_sess_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_upload_sess_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
