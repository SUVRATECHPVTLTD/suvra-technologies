import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import { ASSISTANT_SINGLETON_ID } from '../constants';
import { assistantCircuitBreaker, assistantUsageLogs } from '../schema';
import type { AssistantCircuitBreakerRow, AssistantUsageLogRow } from '../types';

const IncrementAssistantUsageSchema = z
  .object({
    dayBucket: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    aiRequestDelta: z.number().int().min(0).max(1000).default(0),
    faqInterceptDelta: z.number().int().min(0).max(1000).default(0),
    quotaRejectedDelta: z.number().int().min(0).max(1000).default(0),
    neuronsEstimatedDelta: z.number().int().min(0).max(100_000).default(0),
    neuronsReservedDelta: z.number().int().min(0).max(100_000).default(0),
    neuronsProviderConfirmedDelta: z.number().int().min(0).max(100_000).default(0),
    aiFailureDelta: z.number().int().min(0).max(1000).default(0),
    aiTimeoutDelta: z.number().int().min(0).max(1000).default(0),
    promptInjectionBlockedDelta: z.number().int().min(0).max(1000).default(0),
    sensitiveDataBlockedDelta: z.number().int().min(0).max(1000).default(0),
    accountingOvershootDelta: z.number().int().min(0).max(1000).default(0),
    tokensInputEstimatedDelta: z.number().int().min(0).max(500_000).default(0),
    tokensOutputEstimatedDelta: z.number().int().min(0).max(500_000).default(0),
  })
  .strict();

export type IncrementAssistantUsageInput = z.input<typeof IncrementAssistantUsageSchema>;

export function createAssistantUsageRepository(db: SuvraDatabase) {
  return {
    async getByDayBucket(dayBucket: string): Promise<AssistantUsageLogRow | null> {
      const [row] = await db
        .select()
        .from(assistantUsageLogs)
        .where(eq(assistantUsageLogs.dayBucket, dayBucket))
        .limit(1);

      return row ?? null;
    },

    async getCircuitBreaker(): Promise<AssistantCircuitBreakerRow | null> {
      const [row] = await db
        .select()
        .from(assistantCircuitBreaker)
        .where(eq(assistantCircuitBreaker.id, ASSISTANT_SINGLETON_ID))
        .limit(1);

      return row ?? null;
    },

    /**
     * Atomically upserts aggregate daily usage counters using SQLite ON CONFLICT DO UPDATE arithmetic,
     * eliminating lost updates while storing zero user prompts or chat transcripts.
     */
    async incrementAtomicCounters(
      rawInput: IncrementAssistantUsageInput,
      nowIso = new Date().toISOString()
    ): Promise<AssistantUsageLogRow> {
      const input = IncrementAssistantUsageSchema.parse(rawInput);

      const [row] = await db
        .insert(assistantUsageLogs)
        .values({
          dayBucket: input.dayBucket,
          aiRequestCount: input.aiRequestDelta,
          faqInterceptCount: input.faqInterceptDelta,
          quotaRejectedCount: input.quotaRejectedDelta,
          neuronsEstimated: input.neuronsEstimatedDelta,
          neuronsReserved: input.neuronsReservedDelta,
          neuronsProviderConfirmed: input.neuronsProviderConfirmedDelta,
          aiFailureCount: input.aiFailureDelta,
          aiTimeoutCount: input.aiTimeoutDelta,
          promptInjectionBlockedCount: input.promptInjectionBlockedDelta,
          sensitiveDataBlockedCount: input.sensitiveDataBlockedDelta,
          accountingOvershootCount: input.accountingOvershootDelta,
          tokensInputEstimated: input.tokensInputEstimatedDelta,
          tokensOutputEstimated: input.tokensOutputEstimatedDelta,
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: assistantUsageLogs.dayBucket,
          set: {
            aiRequestCount: sql`${assistantUsageLogs.aiRequestCount} + ${input.aiRequestDelta}`,
            faqInterceptCount: sql`${assistantUsageLogs.faqInterceptCount} + ${input.faqInterceptDelta}`,
            quotaRejectedCount: sql`${assistantUsageLogs.quotaRejectedCount} + ${input.quotaRejectedDelta}`,
            neuronsEstimated: sql`${assistantUsageLogs.neuronsEstimated} + ${input.neuronsEstimatedDelta}`,
            neuronsReserved: sql`${assistantUsageLogs.neuronsReserved} + ${input.neuronsReservedDelta}`,
            neuronsProviderConfirmed: sql`${assistantUsageLogs.neuronsProviderConfirmed} + ${input.neuronsProviderConfirmedDelta}`,
            aiFailureCount: sql`${assistantUsageLogs.aiFailureCount} + ${input.aiFailureDelta}`,
            aiTimeoutCount: sql`${assistantUsageLogs.aiTimeoutCount} + ${input.aiTimeoutDelta}`,
            promptInjectionBlockedCount: sql`${assistantUsageLogs.promptInjectionBlockedCount} + ${input.promptInjectionBlockedDelta}`,
            sensitiveDataBlockedCount: sql`${assistantUsageLogs.sensitiveDataBlockedCount} + ${input.sensitiveDataBlockedDelta}`,
            accountingOvershootCount: sql`${assistantUsageLogs.accountingOvershootCount} + ${input.accountingOvershootDelta}`,
            tokensInputEstimated: sql`${assistantUsageLogs.tokensInputEstimated} + ${input.tokensInputEstimatedDelta}`,
            tokensOutputEstimated: sql`${assistantUsageLogs.tokensOutputEstimated} + ${input.tokensOutputEstimatedDelta}`,
            updatedAt: nowIso,
          },
        })
        .returning();

      return row!;
    },

    async listRecentBounded(limit = 30): Promise<AssistantUsageLogRow[]> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 90);
      return db
        .select()
        .from(assistantUsageLogs)
        .orderBy(desc(assistantUsageLogs.dayBucket))
        .limit(safeLimit);
    },
  };
}
