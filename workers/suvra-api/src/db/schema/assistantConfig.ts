import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const assistantConfig = sqliteTable(
  'assistant_config',
  {
    id: text('id').primaryKey().default('default'),
    enabled: integer('enabled').notNull().default(1),
    aiBackendEnabled: integer('ai_backend_enabled').notNull().default(0),
    maxInputChars: integer('max_input_chars').notNull().default(500),
    maxOutputTokens: integer('max_output_tokens').notNull().default(450),
    maxSessionAiRequests: integer('max_session_ai_requests').notNull().default(10),
    dailyAiBudgetRequests: integer('daily_ai_budget_requests').notNull().default(500),
    welcomeMessage: text('welcome_message').notNull(),
    fallbackMessage: text('fallback_message').notNull(),
    updatedByIdentityId: text('updated_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    updatedByActor: text('updated_by_actor').notNull().default('system_seed'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('chk_assistant_config_singleton', sql`${table.id} = 'default'`),
    check('chk_assistant_config_enabled', sql`${table.enabled} IN (0, 1)`),
    check('chk_assistant_config_ai_killswitch', sql`${table.aiBackendEnabled} IN (0, 1)`),
    check('chk_assistant_config_max_input', sql`${table.maxInputChars} BETWEEN 100 AND 2000`),
    check('chk_assistant_config_max_output', sql`${table.maxOutputTokens} BETWEEN 64 AND 1000`),
    check(
      'chk_assistant_config_max_session',
      sql`${table.maxSessionAiRequests} BETWEEN 1 AND 50`
    ),
    check(
      'chk_assistant_config_daily_budget',
      sql`${table.dailyAiBudgetRequests} BETWEEN 0 AND 10000`
    ),
    check(
      'chk_assistant_config_welcome_len',
      sql`length(${table.welcomeMessage}) BETWEEN 10 AND 1000`
    ),
    check(
      'chk_assistant_config_fallback_len',
      sql`length(${table.fallbackMessage}) BETWEEN 10 AND 1000`
    ),
    check(
      'chk_assistant_config_updated_actor',
      sql`length(${table.updatedByActor}) BETWEEN 1 AND 160`
    ),
    check(
      'chk_assistant_config_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
