import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const assistantConfig = sqliteTable(
  'assistant_config',
  {
    id: text('id').primaryKey().default('default'),
    enabled: integer('enabled').notNull().default(1),
    aiBackendEnabled: integer('ai_backend_enabled').notNull().default(0),
    activeModelId: text('active_model_id')
      .notNull()
      .default('@cf/meta/llama-3.1-8b-instruct-fp8-fast'),
    maxInputChars: integer('max_input_chars').notNull().default(500),
    maxOutputTokens: integer('max_output_tokens').notNull().default(450),
    maxContextTurns: integer('max_context_turns').notNull().default(4),
    maxSessionAiRequests: integer('max_session_ai_requests').notNull().default(10),
    sessionWindowSeconds: integer('session_window_seconds').notNull().default(600),
    dailyAiBudgetRequests: integer('daily_ai_budget_requests').notNull().default(500),
    dailyNeuronBudget: integer('daily_neuron_budget').notNull().default(8000),
    maxConcurrentAi: integer('max_concurrent_ai').notNull().default(5),
    requestTimeoutMs: integer('request_timeout_ms').notNull().default(12000),
    welcomeMessage: text('welcome_message').notNull(),
    fallbackMessage: text('fallback_message').notNull(),
    version: integer('version').notNull().default(1),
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
    check(
      'chk_assistant_config_model_id',
      sql`${table.activeModelId} IN (
        '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        '@cf/meta/llama-3.2-3b-instruct',
        '@cf/meta/llama-3.2-1b-instruct'
      )`
    ),
    check('chk_assistant_config_max_input', sql`${table.maxInputChars} BETWEEN 100 AND 2000`),
    check('chk_assistant_config_max_output', sql`${table.maxOutputTokens} BETWEEN 64 AND 1000`),
    check('chk_assistant_config_max_ctx_turns', sql`${table.maxContextTurns} BETWEEN 0 AND 8`),
    check(
      'chk_assistant_config_max_session',
      sql`${table.maxSessionAiRequests} BETWEEN 1 AND 50`
    ),
    check(
      'chk_assistant_config_session_win',
      sql`${table.sessionWindowSeconds} BETWEEN 60 AND 3600`
    ),
    // D1 table constraints allow <= 10,000 for schema migration stability; runtime env, admin API,
    // repository Zod validation, and budgetService strictly enforce max 500 requests/day & 8,000 Neurons/day.
    check(
      'chk_assistant_config_daily_budget',
      sql`${table.dailyAiBudgetRequests} BETWEEN 0 AND 10000`
    ),
    check(
      'chk_assistant_config_neuron_budget',
      sql`${table.dailyNeuronBudget} BETWEEN 0 AND 10000`
    ),
    check('chk_assistant_config_max_concurrent', sql`${table.maxConcurrentAi} BETWEEN 1 AND 20`),
    check('chk_assistant_config_timeout_ms', sql`${table.requestTimeoutMs} BETWEEN 1000 AND 15000`),
    check('chk_assistant_config_version_pos', sql`${table.version} >= 1`),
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
