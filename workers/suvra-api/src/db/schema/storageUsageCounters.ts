import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const storageUsageCounters = sqliteTable(
  'storage_usage_counters',
  {
    bucketScope: text('bucket_scope').primaryKey(),
    activeBytes: integer('active_bytes').notNull().default(0),
    reservedBytes: integer('reserved_bytes').notNull().default(0),
    activeObjectCount: integer('active_object_count').notNull().default(0),
    pendingSessionCount: integer('pending_session_count').notNull().default(0),
    lastReconciledAt: text('last_reconciled_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'chk_storage_counters_scope',
      sql`${table.bucketScope} IN ('public_cms', 'private_attachments')`
    ),
    check('chk_storage_counters_active_nonneg', sql`${table.activeBytes} >= 0`),
    check('chk_storage_counters_reserved_nonneg', sql`${table.reservedBytes} >= 0`),
    check('chk_storage_counters_obj_nonneg', sql`${table.activeObjectCount} >= 0`),
    check('chk_storage_counters_sess_nonneg', sql`${table.pendingSessionCount} >= 0`),
    check('chk_storage_counters_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
