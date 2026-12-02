import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { enquiries } from './enquiries';

export const enquiryNotifications = sqliteTable(
  'enquiry_notifications',
  {
    id: text('id').primaryKey(),
    enquiryId: text('enquiry_id')
      .notNull()
      .references(() => enquiries.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull().default('email_founder'),
    status: text('status').notNull().default('pending'),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextRetryAt: text('next_retry_at'),
    providerRef: text('provider_ref'),
    lastErrorCode: text('last_error_code'),
    dedupeKey: text('dedupe_key').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uidx_enquiry_notifications_dedupe_key').on(table.dedupeKey),
    index('idx_enquiry_notifications_status_retry').on(table.status, table.nextRetryAt),
    index('idx_enquiry_notifications_enquiry_id').on(table.enquiryId),
    check('chk_enquiry_notifications_id_len', sql`length(${table.id}) BETWEEN 8 AND 64`),
    check(
      'chk_enquiry_notifications_channel',
      sql`${table.channel} IN ('email_founder', 'whatsapp_alert', 'webhook_internal')`
    ),
    check(
      'chk_enquiry_notifications_status',
      sql`${table.status} IN ('pending', 'sent', 'failed', 'skipped')`
    ),
    check(
      'chk_enquiry_notifications_attempts',
      sql`${table.attemptCount} BETWEEN 0 AND 10`
    ),
    check(
      'chk_enquiry_notifications_max_attempts',
      sql`${table.maxAttempts} BETWEEN 1 AND 10`
    ),
    check(
      'chk_enquiry_notifications_retry_utc',
      sql`${table.nextRetryAt} IS NULL OR ${table.nextRetryAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_enquiry_notifications_provider_ref_len',
      sql`${table.providerRef} IS NULL OR length(${table.providerRef}) <= 128`
    ),
    check(
      'chk_enquiry_notifications_error_code_len',
      sql`${table.lastErrorCode} IS NULL OR length(${table.lastErrorCode}) <= 80`
    ),
    check(
      'chk_enquiry_notifications_dedupe_len',
      sql`length(${table.dedupeKey}) BETWEEN 8 AND 128`
    ),
    check(
      'chk_enquiry_notifications_created_utc',
      sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_enquiry_notifications_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
