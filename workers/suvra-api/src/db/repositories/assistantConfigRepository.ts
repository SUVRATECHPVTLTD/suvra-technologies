import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import { ASSISTANT_SINGLETON_ID } from '../constants';
import { assistantConfig } from '../schema';
import type { AssistantConfigRow, PublicSafeAssistantConfig } from '../types';

const UpdateAssistantConfigSchema = z
  .object({
    enabled: z.boolean(),
    aiBackendEnabled: z.literal(false).default(false),
    maxInputChars: z.number().int().min(100).max(2000),
    maxOutputTokens: z.number().int().min(64).max(1000),
    maxSessionAiRequests: z.number().int().min(1).max(50),
    dailyAiBudgetRequests: z.number().int().min(0).max(10000),
    welcomeMessage: z.string().trim().min(10).max(1000),
    fallbackMessage: z.string().trim().min(10).max(1000),
    updatedByIdentityId: z.string().trim().min(8).max(64).nullable().optional(),
    updatedByActor: z.string().trim().min(1).max(160),
  })
  .strict();

export type UpdateAssistantConfigInput = z.input<typeof UpdateAssistantConfigSchema>;

export function createAssistantConfigRepository(db: SuvraDatabase) {
  return {
    async getPublicSafe(): Promise<PublicSafeAssistantConfig | null> {
      const [row] = await db
        .select({
          enabled: assistantConfig.enabled,
          aiBackendEnabled: assistantConfig.aiBackendEnabled,
          maxInputChars: assistantConfig.maxInputChars,
          maxOutputTokens: assistantConfig.maxOutputTokens,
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
        maxSessionAiRequests: row.maxSessionAiRequests,
        welcomeMessage: row.welcomeMessage,
        fallbackMessage: row.fallbackMessage,
      };
    },

    async getForAdmin(): Promise<AssistantConfigRow | null> {
      const [row] = await db
        .select({
          id: assistantConfig.id,
          enabled: assistantConfig.enabled,
          aiBackendEnabled: assistantConfig.aiBackendEnabled,
          maxInputChars: assistantConfig.maxInputChars,
          maxOutputTokens: assistantConfig.maxOutputTokens,
          maxSessionAiRequests: assistantConfig.maxSessionAiRequests,
          dailyAiBudgetRequests: assistantConfig.dailyAiBudgetRequests,
          welcomeMessage: assistantConfig.welcomeMessage,
          fallbackMessage: assistantConfig.fallbackMessage,
          updatedByIdentityId: assistantConfig.updatedByIdentityId,
          updatedByActor: assistantConfig.updatedByActor,
          updatedAt: assistantConfig.updatedAt,
        })
        .from(assistantConfig)
        .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
        .limit(1);

      return row ?? null;
    },

    async updateConfig(
      rawInput: UpdateAssistantConfigInput,
      nowIso = new Date().toISOString()
    ): Promise<AssistantConfigRow | null> {
      const input = UpdateAssistantConfigSchema.parse(rawInput);

      const updated = await db
        .update(assistantConfig)
        .set({
          enabled: input.enabled ? 1 : 0,
          aiBackendEnabled: 0,
          maxInputChars: input.maxInputChars,
          maxOutputTokens: input.maxOutputTokens,
          maxSessionAiRequests: input.maxSessionAiRequests,
          dailyAiBudgetRequests: input.dailyAiBudgetRequests,
          welcomeMessage: input.welcomeMessage,
          fallbackMessage: input.fallbackMessage,
          updatedByIdentityId: input.updatedByIdentityId ?? null,
          updatedByActor: input.updatedByActor,
          updatedAt: nowIso,
        })
        .where(eq(assistantConfig.id, ASSISTANT_SINGLETON_ID))
        .returning();

      return updated[0] ?? null;
    },
  };
}
