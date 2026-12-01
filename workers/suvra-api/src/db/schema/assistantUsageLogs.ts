import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const assistantUsageLogs = sqliteTable(
  'assistant_usage_logs',
  {
    dayBucket: text('day_bucket').primaryKey(),
    aiRequestCount: integer('ai_request_count').notNull().default(0),
    faqInterceptCount: integer('faq_intercept_count').notNull().default(0),
    quotaRejectedCount: integer('quota_rejected_count').notNull().default(0),
    neuronsEstimated: integer('neurons_estimated').notNull().default(0),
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
    check(
      'chk_assistant_usage_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
