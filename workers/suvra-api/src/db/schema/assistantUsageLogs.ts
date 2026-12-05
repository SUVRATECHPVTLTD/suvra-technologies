import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Strictly aggregate daily assistant counters.
 * Zero raw chat messages, visitor prompts, replies, or conversation transcripts are stored here.
 */
export const assistantUsageLogs = sqliteTable(
  'assistant_usage_logs',
  {
    dayBucket: text('day_bucket').primaryKey(),
    aiRequestCount: integer('ai_request_count').notNull().default(0),
    faqInterceptCount: integer('faq_intercept_count').notNull().default(0),
    quotaRejectedCount: integer('quota_rejected_count').notNull().default(0),
    neuronsEstimated: integer('neurons_estimated').notNull().default(0),
    neuronsReserved: integer('neurons_reserved').notNull().default(0),
    neuronsProviderConfirmed: integer('neurons_provider_confirmed').notNull().default(0),
    aiFailureCount: integer('ai_failure_count').notNull().default(0),
    aiTimeoutCount: integer('ai_timeout_count').notNull().default(0),
    promptInjectionBlockedCount: integer('prompt_injection_blocked_count').notNull().default(0),
    sensitiveDataBlockedCount: integer('sensitive_data_blocked_count').notNull().default(0),
    accountingOvershootCount: integer('accounting_overshoot_count').notNull().default(0),
    tokensInputEstimated: integer('tokens_input_estimated').notNull().default(0),
    tokensOutputEstimated: integer('tokens_output_estimated').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'chk_assistant_usage_day_bucket',
      sql`${table.dayBucket} GLOB '????-??-??' AND length(${table.dayBucket}) = 10`
    ),
    check('chk_assistant_usage_ai_nonneg', sql`${table.aiRequestCount} >= 0`),
    check('chk_assistant_usage_faq_nonneg', sql`${table.faqInterceptCount} >= 0`),
    check('chk_assistant_usage_quota_nonneg', sql`${table.quotaRejectedCount} >= 0`),
    check('chk_assistant_usage_neurons_nonneg', sql`${table.neuronsEstimated} >= 0`),
    check('chk_assistant_usage_reserved_nonneg', sql`${table.neuronsReserved} >= 0`),
    check('chk_assistant_usage_prov_conf_nonneg', sql`${table.neuronsProviderConfirmed} >= 0`),
    check('chk_assistant_usage_fail_nonneg', sql`${table.aiFailureCount} >= 0`),
    check('chk_assistant_usage_timeout_nonneg', sql`${table.aiTimeoutCount} >= 0`),
    check('chk_assistant_usage_inj_nonneg', sql`${table.promptInjectionBlockedCount} >= 0`),
    check('chk_assistant_usage_sensitive_nonneg', sql`${table.sensitiveDataBlockedCount} >= 0`),
    check('chk_assistant_usage_overshoot_nonneg', sql`${table.accountingOvershootCount} >= 0`),
    check('chk_assistant_usage_tok_in_nonneg', sql`${table.tokensInputEstimated} >= 0`),
    check('chk_assistant_usage_tok_out_nonneg', sql`${table.tokensOutputEstimated} >= 0`),
    check(
      'chk_assistant_usage_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
