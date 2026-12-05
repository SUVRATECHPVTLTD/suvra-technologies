import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Singleton persistent circuit breaker protecting Workers AI capacity from
 * sustained provider outages or accounting overshoot discrepancies.
 */
export const assistantCircuitBreaker = sqliteTable(
  'assistant_circuit_breaker',
  {
    id: text('id').primaryKey().default('default'),
    state: text('state').notNull().default('closed'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    lastFailureCode: text('last_failure_code'),
    lastFailureAt: text('last_failure_at'),
    openedAt: text('opened_at'),
    openedUntil: text('opened_until'),
    halfOpenProbeRequestId: text('half_open_probe_request_id'),
    overshootTrippedCount: integer('overshoot_tripped_count').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('chk_assistant_cb_singleton', sql`${table.id} = 'default'`),
    check('chk_assistant_cb_state', sql`${table.state} IN ('closed', 'open', 'half_open')`),
    check('chk_assistant_cb_failures_nonneg', sql`${table.consecutiveFailures} >= 0`),
    check('chk_assistant_cb_overshoot_nonneg', sql`${table.overshootTrippedCount} >= 0`),
    check('chk_assistant_cb_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
