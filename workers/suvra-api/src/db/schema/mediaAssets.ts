import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { clientAuthorizations } from './clientAuthorizations';

export const mediaAssets = sqliteTable(
  'media_assets',
  {
    id: text('id').primaryKey(),
    bucketScope: text('bucket_scope').notNull(),
    category: text('category').notNull(),
    storageTier: text('storage_tier').notNull().default('standard'),
    objectKey: text('object_key').notNull(),
    quarantineKey: text('quarantine_key'),
    originalFilenameSanitized: text('original_filename_sanitized').notNull(),
    declaredMimeType: text('declared_mime_type').notNull(),
    sniffedMimeType: text('sniffed_mime_type'),
    fileExtension: text('file_extension').notNull(),
    byteSize: integer('byte_size').notNull().default(0),
    sha256: text('sha256'),
    width: integer('width'),
    height: integer('height'),
    altText: text('alt_text'),
    caption: text('caption'),
    lifecycleStatus: text('lifecycle_status').notNull().default('quarantined'),
    validationStatus: text('validation_status').notNull().default('pending'),
    validationSummaryJson: text('validation_summary_json'),
    screeningStatus: text('screening_status').notNull().default('pending'),
    screeningProvider: text('screening_provider'),
    isClientAuthorizedProject: integer('is_client_authorized_project').notNull().default(0),
    clientAuthorizationId: text('client_authorization_id').references(
      () => clientAuthorizations.id,
      { onDelete: 'set null' }
    ),
    linkedResourceType: text('linked_resource_type'),
    linkedResourceId: text('linked_resource_id'),
    legalHold: integer('legal_hold').notNull().default(0),
    retentionUntil: text('retention_until'),
    version: integer('version').notNull().default(1),
    createdByIdentityId: text('created_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    createdByActor: text('created_by_actor').notNull(),
    submittedByActor: text('submitted_by_actor'),
    submittedAt: text('submitted_at'),
    approvedByIdentityId: text('approved_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    approvedByActor: text('approved_by_actor'),
    approvedAt: text('approved_at'),
    withdrawnByActor: text('withdrawn_by_actor'),
    withdrawnAt: text('withdrawn_at'),
    withdrawalReason: text('withdrawal_reason'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_media_assets_object_key').on(table.objectKey),
    index('idx_media_assets_scope_status').on(table.bucketScope, table.lifecycleStatus),
    index('idx_media_assets_category').on(table.category),
    index('idx_media_assets_sha256').on(table.sha256),
    index('idx_media_assets_linked').on(table.linkedResourceType, table.linkedResourceId),
    check(
      'chk_media_assets_bucket_scope',
      sql`${table.bucketScope} IN ('public_cms', 'private_attachments')`
    ),
    check(
      'chk_media_assets_category',
      sql`${table.category} IN ('cms_article_cover', 'cms_case_study_visual', 'cms_portfolio_asset', 'client_authorization_evidence', 'private_client_attachment', 'private_admin_document')`
    ),
    check(
      'chk_media_assets_scope_category_match',
      sql`(${table.bucketScope} = 'public_cms' AND ${table.category} IN ('cms_article_cover', 'cms_case_study_visual', 'cms_portfolio_asset')) OR (${table.bucketScope} = 'private_attachments' AND ${table.category} IN ('client_authorization_evidence', 'private_client_attachment', 'private_admin_document'))`
    ),
    check('chk_media_assets_storage_tier', sql`${table.storageTier} = 'standard'`),
    check('chk_media_assets_byte_size_nonneg', sql`${table.byteSize} >= 0`),
    check(
      'chk_media_assets_sha256_len',
      sql`${table.sha256} IS NULL OR length(${table.sha256}) = 64`
    ),
    check(
      'chk_media_assets_dims_pos',
      sql`(${table.width} IS NULL OR (${table.width} >= 1 AND ${table.width} <= 4096)) AND (${table.height} IS NULL OR (${table.height} >= 1 AND ${table.height} <= 4096))`
    ),
    check(
      'chk_media_assets_lifecycle',
      sql`${table.lifecycleStatus} IN ('quarantined', 'validated', 'in_review', 'approved', 'withdrawn', 'delete_pending', 'deleted', 'rejected')`
    ),
    check(
      'chk_media_assets_validation',
      sql`${table.validationStatus} IN ('pending', 'passed', 'failed')`
    ),
    check(
      'chk_media_assets_validation_json',
      sql`${table.validationSummaryJson} IS NULL OR json_valid(${table.validationSummaryJson}) = 1`
    ),
    check(
      'chk_media_assets_screening',
      sql`${table.screeningStatus} IN ('pending', 'passed_synthetic_local', 'passed_external', 'quarantined_flagged', 'unconfigured_blocked')`
    ),
    check(
      'chk_media_assets_client_auth_bool',
      sql`${table.isClientAuthorizedProject} IN (0, 1)`
    ),
    check('chk_media_assets_legal_hold_bool', sql`${table.legalHold} IN (0, 1)`),
    check('chk_media_assets_version_pos', sql`${table.version} >= 1`),
    check(
      'chk_media_assets_approved_integrity',
      sql`${table.lifecycleStatus} != 'approved' OR (${table.validationStatus} = 'passed' AND ${table.screeningStatus} IN ('passed_synthetic_local', 'passed_external') AND ${table.approvedByActor} IS NOT NULL AND ${table.approvedAt} IS NOT NULL)`
    ),
    check('chk_media_assets_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_media_assets_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
