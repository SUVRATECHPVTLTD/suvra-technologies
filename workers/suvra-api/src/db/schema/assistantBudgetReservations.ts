import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Per-request atomic budget reservation & settlement ledger (stores zero chat prompts or replies).
 */
export const assistantBudgetReservations = sqliteTable(
  'assistant_budget_reservations',
  {
    requestId: text('request_id').primaryKey(),
    dayBucket: text('day_bucket').notNull(),
    providerMode: text('provider_mode').notNull(),
    modelId: text('model_id').notNull(),
    reservedRequests: integer('reserved_requests').notNull().default(1),
    reservedNeurons: integer('reserved_neurons').notNull(),
    actualNeurons: integer('actual_neurons'),
    inputTokensEstimated: integer('input_tokens_estimated'),
    outputTokensEstimated: integer('output_tokens_estimated'),
    status: text('status').notNull().default('reserved'),
    failureCode: text('failure_code'),
    createdAt: text('created_at').notNull(),
    settledAt: text('settled_at'),
  },
  (table) => [
    index('idx_assistant_res_day_status').on(table.dayBucket, table.status),
    check('chk_assistant_res_req_len', sql`length(${table.requestId}) BETWEEN 8 AND 64`),
    check(
      'chk_assistant_res_day_bucket',
      sql`${table.dayBucket} GLOB '????-??-??' AND length(${table.dayBucket}) = 10`
    ),
    check(
      'chk_assistant_res_provider',
      sql`${table.providerMode} IN ('synthetic_local', 'workers_ai')`
    ),
    check('chk_assistant_res_req_nonneg', sql`${table.reservedRequests} BETWEEN 1 AND 10`),
    check('chk_assistant_res_neurons_pos', sql`${table.reservedNeurons} >= 1`),
    check(
      'chk_assistant_res_actual_nonneg',
      sql`${table.actualNeurons} IS NULL OR ${table.actualNeurons} >= 0`
    ),
    check(
      'chk_assistant_res_status',
      sql`${table.status} IN ('reserved', 'settled', 'failed', 'timed_out', 'released')`
    ),
    check('chk_assistant_res_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check(
      'chk_assistant_res_settled_utc',
      sql`${table.settledAt} IS NULL OR ${table.settledAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
