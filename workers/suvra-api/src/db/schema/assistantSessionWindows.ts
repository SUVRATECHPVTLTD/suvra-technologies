import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Hashed short-lived sliding window counters enforcing per-session AI request caps
 * without persisting raw conversation IDs, IP addresses, or chat transcripts.
 */
export const assistantSessionWindows = sqliteTable(
  'assistant_session_windows',
  {
    sessionKeyHash: text('session_key_hash').primaryKey(),
    aiRequestCount: integer('ai_request_count').notNull().default(0),
    windowStartedAt: text('window_started_at').notNull(),
    windowExpiresAt: text('window_expires_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_assistant_sess_expires').on(table.windowExpiresAt),
    check('chk_assistant_sess_hash_len', sql`length(${table.sessionKeyHash}) = 64`),
    check('chk_assistant_sess_count_nonneg', sql`${table.aiRequestCount} >= 0`),
    check(
      'chk_assistant_sess_started_utc',
      sql`${table.windowStartedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_assistant_sess_expires_utc',
      sql`${table.windowExpiresAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check('chk_assistant_sess_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
