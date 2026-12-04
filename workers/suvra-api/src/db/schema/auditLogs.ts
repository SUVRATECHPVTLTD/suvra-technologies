import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id').notNull(),
    eventCategory: text('event_category').notNull(),
    eventType: text('event_type').notNull(),
    actorIdentityId: text('actor_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    actorEmailMasked: text('actor_email_masked'),
    actorRole: text('actor_role'),
    targetCategory: text('target_category').notNull(),
    targetId: text('target_id').notNull(),
    outcome: text('outcome').notNull(),
    reasonCode: text('reason_code'),
    ipHashPrefix: text('ip_hash_prefix'),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_logs_created').on(table.createdAt),
    index('idx_audit_logs_event_created').on(table.eventType, table.createdAt),
    index('idx_audit_logs_actor_created').on(table.actorIdentityId, table.createdAt),
    check('chk_audit_logs_request_id_len', sql`length(${table.requestId}) BETWEEN 8 AND 64`),
    check(
      'chk_audit_logs_event_category',
      sql`${table.eventCategory} IN ('security', 'auth', 'rbac', 'data_access', 'commercial', 'cms', 'media', 'system')`
    ),
    check(
      'chk_audit_logs_event_type',
      sql`${table.eventType} IN (
        'AUTH_SUCCESS',
        'AUTH_FAILURE',
        'RBAC_DENIED',
        'TURNSTILE_VERIFIED',
        'TURNSTILE_REJECTED',
        'RATE_LIMIT_EXCEEDED',
        'IDEMPOTENCY_REPLAYED',
        'IDEMPOTENCY_CONFLICT',
        'CORS_REJECTED',
        'JSON_REJECTED',
        'SECURITY_STATUS_INSPECTED',
        'REQUEST_INTEGRITY_VERIFIED',
        'DB_READINESS_FAILED',
        'RETENTION_CLEANUP_EXECUTED',
        'ENQUIRY_CREATED',
        'ENQUIRY_DUPLICATE_REPLAYED',
        'ENQUIRY_ACCESSED',
        'ENQUIRY_STATUS_UPDATED',
        'ENQUIRY_NOTIFICATION_FAILED',
        'ENQUIRY_RETENTION_CLEANUP',
        'PRICING_DRAFT_CREATED',
        'PRICING_DRAFT_UPDATED',
        'PRICING_REVIEW_SUBMITTED',
        'PRICING_APPROVED',
        'PRICING_REJECTED',
        'PRICING_PUBLISHED',
        'PRICING_UNPUBLISHED',
        'PRICING_REVISION_RESTORED',
        'CONTENT_DRAFT_CREATED',
        'CONTENT_DRAFT_UPDATED',
        'CONTENT_REVIEW_SUBMITTED',
        'CONTENT_APPROVED',
        'CONTENT_REJECTED',
        'CONTENT_PUBLISHED',
        'CONTENT_UNPUBLISHED',
        'CONTENT_ARCHIVED',
        'CONTENT_REVISION_RESTORED',
        'CLIENT_AUTHORIZATION_CREATED',
        'CLIENT_AUTHORIZATION_VERIFIED',
        'CLIENT_AUTHORIZATION_REVOKED',
        'MEDIA_UPLOAD_INITIATED',
        'MEDIA_UPLOAD_COMPLETED',
        'MEDIA_UPLOAD_FAILED',
        'MEDIA_VALIDATION_FAILED',
        'MEDIA_QUARANTINED',
        'MEDIA_REVIEW_SUBMITTED',
        'MEDIA_APPROVED',
        'MEDIA_WITHDRAWN',
        'MEDIA_DELETED',
        'MEDIA_DOWNLOAD_TOKEN_ISSUED',
        'MEDIA_DOWNLOADED',
        'MEDIA_PUBLIC_ACCESS_DENIED',
        'MEDIA_QUOTA_EXCEEDED',
        'MEDIA_RECONCILIATION_EXECUTED'
      )`
    ),
    check(
      'chk_audit_logs_actor_role',
      sql`${table.actorRole} IS NULL OR ${table.actorRole} IN ('owner', 'editor')`
    ),
    check(
      'chk_audit_logs_actor_email_masked',
      sql`${table.actorEmailMasked} IS NULL OR length(${table.actorEmailMasked}) <= 160`
    ),
    check(
      'chk_audit_logs_target_category',
      sql`${table.targetCategory} IN (
        'route',
        'enquiry',
        'enquiry_notification',
        'pricing',
        'pricing_revision',
        'article',
        'article_revision',
        'case_study',
        'case_study_revision',
        'client_authorization',
        'media_asset',
        'media_upload',
        'storage_quota',
        'admin_identity',
        'assistant_config',
        'idempotency',
        'database',
        'system'
      )`
    ),
    check('chk_audit_logs_target_id_len', sql`length(${table.targetId}) BETWEEN 1 AND 128`),
    check('chk_audit_logs_outcome', sql`${table.outcome} IN ('allow', 'deny', 'error')`),
    check(
      'chk_audit_logs_reason_len',
      sql`${table.reasonCode} IS NULL OR length(${table.reasonCode}) <= 80`
    ),
    check(
      'chk_audit_logs_ip_prefix_len',
      sql`${table.ipHashPrefix} IS NULL OR length(${table.ipHashPrefix}) = 12`
    ),
    check(
      'chk_audit_logs_metadata_json',
      sql`${table.metadataJson} IS NULL OR (json_valid(${table.metadataJson}) = 1 AND length(${table.metadataJson}) <= 2048)`
    ),
    check(
      'chk_audit_logs_created_utc',
      sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
