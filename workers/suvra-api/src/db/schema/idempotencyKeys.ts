import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    id: text('id').primaryKey(),
    scopedKey: text('scoped_key').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    operation: text('operation').notNull(),
    scopeHash: text('scope_hash').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    status: text('status').notNull(),
    reservationToken: text('reservation_token'),
    responseStatus: integer('response_status'),
    responseContentType: text('response_content_type'),
    responseRef: text('response_ref'),
    responseBodyJson: text('response_body_json'),
    reservedAt: text('reserved_at').notNull(),
    completedAt: text('completed_at'),
    expiresAt: text('expires_at').notNull(),
  },
  (table) => [
    uniqueIndex('uidx_idempotency_scoped_key').on(table.scopedKey),
    uniqueIndex('uidx_idempotency_scope_tuple').on(
      table.operation,
      table.scopeHash,
      table.idempotencyKey
    ),
    index('idx_idempotency_expires_at').on(table.expiresAt),
    check('chk_idempotency_key_len', sql`length(${table.idempotencyKey}) BETWEEN 8 AND 64`),
    check('chk_idempotency_operation_len', sql`length(${table.operation}) BETWEEN 3 AND 120`),
    check('chk_idempotency_scope_len', sql`length(${table.scopeHash}) BETWEEN 6 AND 128`),
    check('chk_idempotency_fp_sha256', sql`length(${table.requestFingerprint}) = 64`),
    check(
      'chk_idempotency_status',
      sql`${table.status} IN ('in_progress', 'completed', 'failed')`
    ),
    check(
      'chk_idempotency_reservation_token_len',
      sql`${table.reservationToken} IS NULL OR length(${table.reservationToken}) BETWEEN 16 AND 64`
    ),
    check(
      'chk_idempotency_response_status',
      sql`${table.responseStatus} IS NULL OR (${table.responseStatus} BETWEEN 200 AND 599)`
    ),
    check(
      'chk_idempotency_response_body_len',
      sql`${table.responseBodyJson} IS NULL OR length(${table.responseBodyJson}) <= 16384`
    ),
    check(
      'chk_idempotency_completed_consistency',
      sql`${table.status} != 'completed' OR (${table.responseStatus} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`
    ),
    check(
      'chk_idempotency_reserved_utc',
      sql`${table.reservedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_idempotency_completed_utc',
      sql`${table.completedAt} IS NULL OR ${table.completedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_idempotency_expires_utc',
      sql`${table.expiresAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
