import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { buildConditionalAuditInsertStatement, type AuditActorContext } from '../../lib/cms/publicationService';
import type { SuvraDatabase } from '../client';
import {
  ASSISTANT_DEFAULT_MAX_CONCURRENT_AI,
  ASSISTANT_DEFAULT_MAX_NEURONS_PER_DAY,
  ASSISTANT_SINGLETON_ID,
  DEFAULT_WORKERS_AI_MODEL,
  VERIFIED_WORKERS_AI_MODELS,
} from '../constants';
import { assistantConfig } from '../schema';
import type { AssistantConfigRow, PublicSafeAssistantConfig } from '../types';
import type { WorkflowOutcome } from './pricingRepository';

const UpdateAssistantConfigSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    enabled: z.boolean(),
    aiBackendEnabled: z.boolean(),
    activeModelId: z.enum(VERIFIED_WORKERS_AI_MODELS),
    maxInputChars: z.number().int().min(100).max(2000),
    maxOutputTokens: z.number().int().min(64).max(1000),
    maxContextTurns: z.number().int().min(0).max(8),
    maxSessionAiRequests: z.number().int().min(1).max(50),
    sessionWindowSeconds: z.number().int().min(60).max(3600),
    dailyAiBudgetRequests: z.number().int().min(0).max(10_000),
    dailyNeuronBudget: z.number().int().min(0).max(10_000),
    maxConcurrentAi: z.number().int().min(1).max(20).optional(),
    requestTimeoutMs: z.number().int().min(1_000).max(15_000),
    welcomeMessage: z.string().trim().min(10).max(1000),
    fallbackMessage: z.string().trim().min(10).max(1000),
  })
  .strict();

export type UpdateAssistantConfigInput = z.input<typeof UpdateAssistantConfigSchema>;

export function createAssistantConfigRepository(db: SuvraDatabase, d1?: D1Database) {
  return {
    async getPublicSafe(): Promise<PublicSafeAssistantConfig | null> {
      const [row] = await db
        .select({
          enabled: assistantConfig.enabled,
          aiBackendEnabled: assistantConfig.aiBackendEnabled,
          maxInputChars: assistantConfig.maxInputChars,
          maxOutputTokens: assistantConfig.maxOutputTokens,
          maxContextTurns: assistantConfig.maxContextTurns,
          maxSessionAiRequests: assistantConfig.maxSessionAiRequests,
          welcomeMessage: assistantConfig.welcomeMessage,
          fallbackMessage: assistantConfig.fallbackMessage,
        })
        .from(assistantConfig)
        .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
        .limit(1);

      if (!row) {
        return null;
      }

      return {
        enabled: row.enabled === 1,
        aiBackendEnabled: row.aiBackendEnabled === 1,
        maxInputChars: row.maxInputChars,
        maxOutputTokens: row.maxOutputTokens,
        maxContextTurns: row.maxContextTurns,
        maxSessionAiRequests: row.maxSessionAiRequests,
        welcomeMessage: row.welcomeMessage,
        fallbackMessage: row.fallbackMessage,
      };
    },

    async getForAdmin(): Promise<AssistantConfigRow | null> {
      const [row] = await db
        .select()
        .from(assistantConfig)
        .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
        .limit(1);

      return row ?? null;
    },

    async updateConfig(params: {
      rawInput: UpdateAssistantConfigInput;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<AssistantConfigRow>> {
      const input = UpdateAssistantConfigSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const current = await this.getForAdmin();
      if (!current) {
        return { ok: false, code: 'NOT_FOUND', message: 'Assistant singleton config is not seeded.' };
      }
      if (current.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected assistant config version ${input.expectedVersion}, current version is ${current.version}.`,
        };
      }

      const effectiveMaxConcurrent =
        input.maxConcurrentAi ?? current.maxConcurrentAi ?? ASSISTANT_DEFAULT_MAX_CONCURRENT_AI;

      if (d1) {
        const updateStmt = d1
          .prepare(
            `UPDATE assistant_config
             SET enabled = ?,
                 ai_backend_enabled = ?,
                 active_model_id = ?,
                 max_input_chars = ?,
                 max_output_tokens = ?,
                 max_context_turns = ?,
                 max_session_ai_requests = ?,
                 session_window_seconds = ?,
                 daily_ai_budget_requests = ?,
                 daily_neuron_budget = ?,
                 max_concurrent_ai = ?,
                 request_timeout_ms = ?,
                 welcome_message = ?,
                 fallback_message = ?,
                 version = version + 1,
                 updated_by_identity_id = ?,
                 updated_by_actor = ?,
                 updated_at = ?
             WHERE id = ? AND version = ?`
          )
          .bind(
            input.enabled ? 1 : 0,
            input.aiBackendEnabled ? 1 : 0,
            input.activeModelId || DEFAULT_WORKERS_AI_MODEL,
            input.maxInputChars,
            input.maxOutputTokens,
            input.maxContextTurns,
            input.maxSessionAiRequests,
            input.sessionWindowSeconds,
            input.dailyAiBudgetRequests,
            input.dailyNeuronBudget,
            effectiveMaxConcurrent,
            input.requestTimeoutMs,
            input.welcomeMessage,
            input.fallbackMessage,
            params.actor.identityId ?? null,
            params.actor.email,
            nowIso,
            ASSISTANT_SINGLETON_ID,
            input.expectedVersion
          );

        const auditStmt = buildConditionalAuditInsertStatement(
          d1,
          params.actor,
          {
            eventCategory: 'assistant',
            eventType: 'ASSISTANT_CONFIG_UPDATED',
            targetCategory: 'assistant_config',
            targetId: ASSISTANT_SINGLETON_ID,
            metadata: {
              enabled: input.enabled,
              aiBackendEnabled: input.aiBackendEnabled,
              activeModelId: input.activeModelId,
              dailyAiBudgetRequests: input.dailyAiBudgetRequests,
              dailyNeuronBudget: input.dailyNeuronBudget,
              maxConcurrentAi: effectiveMaxConcurrent,
              maxSessionAiRequests: input.maxSessionAiRequests,
              newVersion: input.expectedVersion + 1,
            },
          },
          nowIso
        );

        const results = await d1.batch([updateStmt, auditStmt]);
        if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
          return {
            ok: false,
            code: 'VERSION_CONFLICT',
            message: 'Concurrent assistant config update detected.',
          };
        }

        const updated = await this.getForAdmin();
        return { ok: true, data: updated! };
      }

      const [updated] = await db
        .update(assistantConfig)
        .set({
          enabled: input.enabled ? 1 : 0,
          aiBackendEnabled: input.aiBackendEnabled ? 1 : 0,
          activeModelId: input.activeModelId || DEFAULT_WORKERS_AI_MODEL,
          maxInputChars: input.maxInputChars,
          maxOutputTokens: input.maxOutputTokens,
          maxContextTurns: input.maxContextTurns,
          maxSessionAiRequests: input.maxSessionAiRequests,
          sessionWindowSeconds: input.sessionWindowSeconds,
          dailyAiBudgetRequests: input.dailyAiBudgetRequests,
          dailyNeuronBudget: input.dailyNeuronBudget ?? ASSISTANT_DEFAULT_MAX_NEURONS_PER_DAY,
          maxConcurrentAi: effectiveMaxConcurrent,
          requestTimeoutMs: input.requestTimeoutMs,
          welcomeMessage: input.welcomeMessage,
          fallbackMessage: input.fallbackMessage,
          version: input.expectedVersion + 1,
          updatedByIdentityId: params.actor.identityId ?? null,
          updatedByActor: params.actor.email,
          updatedAt: nowIso,
        })
        .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
        .returning();

      return updated
        ? { ok: true, data: updated }
        : { ok: false, code: 'NOT_FOUND', message: 'Assistant singleton config is not seeded.' };
    },

    async toggleKillSwitch(params: {
      aiBackendEnabled: boolean;
      expectedVersion: number;
      reason?: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<AssistantConfigRow>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const current = await this.getForAdmin();
      if (!current) {
        return { ok: false, code: 'NOT_FOUND', message: 'Assistant singleton config is not seeded.' };
      }
      if (current.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected assistant config version ${params.expectedVersion}, current version is ${current.version}.`,
        };
      }

      if (!d1) {
        const [updated] = await db
          .update(assistantConfig)
          .set({
            aiBackendEnabled: params.aiBackendEnabled ? 1 : 0,
            version: params.expectedVersion + 1,
            updatedByIdentityId: params.actor.identityId ?? null,
            updatedByActor: params.actor.email,
            updatedAt: nowIso,
          })
          .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
          .returning();
        return updated
          ? { ok: true, data: updated }
          : { ok: false, code: 'NOT_FOUND', message: 'Assistant config not found.' };
      }

      const updateStmt = d1
        .prepare(
          `UPDATE assistant_config
           SET ai_backend_enabled = ?,
               version = version + 1,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .bind(
          params.aiBackendEnabled ? 1 : 0,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          ASSISTANT_SINGLETON_ID,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_KILL_SWITCH_TOGGLED',
          targetCategory: 'assistant_config',
          targetId: ASSISTANT_SINGLETON_ID,
          metadata: {
            previousAiBackendEnabled: current.aiBackendEnabled === 1,
            aiBackendEnabled: params.aiBackendEnabled,
            reason: params.reason ?? null,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Concurrent kill switch update detected.',
        };
      }

      const updated = await this.getForAdmin();
      return { ok: true, data: updated! };
    },
  };
}
