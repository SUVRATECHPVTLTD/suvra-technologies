import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import { assistantUsageLogs } from '../schema';
import type { AssistantUsageLogRow } from '../types';

const IncrementAssistantUsageSchema = z
  .object({
    dayBucket: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    aiRequestDelta: z.number().int().min(0).max(1000).default(0),
    faqInterceptDelta: z.number().int().min(0).max(1000).default(0),
    quotaRejectedDelta: z.number().int().min(0).max(1000).default(0),
    neuronsEstimatedDelta: z.number().int().min(0).max(100_000).default(0),
  })
  .strict();

export type IncrementAssistantUsageInput = z.input<typeof IncrementAssistantUsageSchema>;

export function createAssistantUsageRepository(db: SuvraDatabase) {
  return {
    async getByDayBucket(dayBucket: string): Promise<AssistantUsageLogRow | null> {
      const [row] = await db
        .select({
          dayBucket: assistantUsageLogs.dayBucket,
          aiRequestCount: assistantUsageLogs.aiRequestCount,
          faqInterceptCount: assistantUsageLogs.faqInterceptCount,
          quotaRejectedCount: assistantUsageLogs.quotaRejectedCount,
          neuronsEstimated: assistantUsageLogs.neuronsEstimated,
          updatedAt: assistantUsageLogs.updatedAt,
        })
        .from(assistantUsageLogs)
        .where(eq(assistantUsageLogs.dayBucket, dayBucket))
        .limit(1);

      return row ?? null;
    },

    /**
     * Atomically upserts daily usage counters using SQLite ON CONFLICT DO UPDATE arithmetic,
     * eliminating lost updates under concurrent invocations while storing zero user prompts.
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
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: assistantUsageLogs.dayBucket,
          set: {
            aiRequestCount: sql`${assistantUsageLogs.aiRequestCount} + ${input.aiRequestDelta}`,
            faqInterceptCount: sql`${assistantUsageLogs.faqInterceptCount} + ${input.faqInterceptDelta}`,
            quotaRejectedCount: sql`${assistantUsageLogs.quotaRejectedCount} + ${input.quotaRejectedDelta}`,
            neuronsEstimated: sql`${assistantUsageLogs.neuronsEstimated} + ${input.neuronsEstimatedDelta}`,
            updatedAt: nowIso,
          },
        })
        .returning();

      return row!;
    },

    async listRecentBounded(limit = 30): Promise<AssistantUsageLogRow[]> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 90);
      return db
        .select({
          dayBucket: assistantUsageLogs.dayBucket,
          aiRequestCount: assistantUsageLogs.aiRequestCount,
          faqInterceptCount: assistantUsageLogs.faqInterceptCount,
          quotaRejectedCount: assistantUsageLogs.quotaRejectedCount,
          neuronsEstimated: assistantUsageLogs.neuronsEstimated,
          updatedAt: assistantUsageLogs.updatedAt,
        })
        .from(assistantUsageLogs)
        .orderBy(desc(assistantUsageLogs.dayBucket))
        .limit(safeLimit);
    },
  };
}
