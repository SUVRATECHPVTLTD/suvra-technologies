import { and, count, eq, inArray, lte, or, sql } from 'drizzle-orm';
import type { SuvraDatabase } from '../client';
import {
  assistantBudgetReservations,
  assistantSessionWindows,
  auditLogs,
  enquiries,
  enquiryNotifications,
  idempotencyKeys,
} from '../schema';
import { createAuditLogsRepository } from './auditLogsRepository';
import { createEnquiriesRepository } from './enquiriesRepository';
import { createIdempotencyRepository } from './idempotencyRepository';

/**
 * Proposed engineering defaults for privacy retention windows.
 * These remain provisional until formal owner and legal sign-off is recorded.
 */
export const PROPOSED_RETENTION_DEFAULTS = {
  enquiryDefaultRetentionDays: 365,
  auditLogRetentionDays: 365,
  idempotencyKeyTtlSeconds: 600,
  assistantBudgetReservationRetentionDays: 14,
  approvalStatus: 'proposed_engineering_default_pending_signoff',
} as const;

export interface RetentionCleanupOptions {
  nowIso?: string;
  dryRun?: boolean;
  maxBatchPerTable?: number;
  enquiryCutoffIso?: string;
  auditCutoffIso?: string;
  idempotencyCutoffIso?: string;
  actorIdentityId?: string | null;
  actorEmail?: string | null;
  actorRole?: 'owner' | 'editor' | null;
  requestId?: string;
}

export interface RetentionCleanupReport {
  dryRun: boolean;
  executedAt: string;
  eligibleOrPurged: {
    idempotencyKeys: number;
    enquiries: number;
    enquiryNotifications: number;
    auditLogs: number;
    assistantSessionWindows: number;
    assistantBudgetReservations: number;
  };
}

function subtractDaysIso(nowIso: string, days: number): string {
  const ms = Date.parse(nowIso) - days * 86_400_000;
  return new Date(ms).toISOString();
}

async function purgeExpiredAssistantSessionWindows(
  db: SuvraDatabase,
  cutoffIso: string,
  limit: number
): Promise<{ purgedCount: number }> {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
  const candidates = await db
    .select({ sessionKeyHash: assistantSessionWindows.sessionKeyHash })
    .from(assistantSessionWindows)
    .where(lte(assistantSessionWindows.windowExpiresAt, cutoffIso))
    .limit(safeLimit);

  if (candidates.length === 0) {
    return { purgedCount: 0 };
  }

  const keys = candidates.map((c) => c.sessionKeyHash);
  const deleted = await db
    .delete(assistantSessionWindows)
    .where(inArray(assistantSessionWindows.sessionKeyHash, keys))
    .returning({ sessionKeyHash: assistantSessionWindows.sessionKeyHash });

  return { purgedCount: deleted.length };
}

async function purgeExpiredAssistantBudgetReservations(
  db: SuvraDatabase,
  cutoffIso: string,
  limit: number
): Promise<{ purgedCount: number }> {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
  const candidates = await db
    .select({ requestId: assistantBudgetReservations.requestId })
    .from(assistantBudgetReservations)
    .where(
      and(
        inArray(assistantBudgetReservations.status, [
          'settled',
          'timed_out',
          'failed',
          'released',
          'expired_reclaimed',
        ]),
        lte(assistantBudgetReservations.createdAt, cutoffIso)
      )
    )
    .limit(safeLimit);

  if (candidates.length === 0) {
    return { purgedCount: 0 };
  }

  const ids = candidates.map((c) => c.requestId);
  const deleted = await db
    .delete(assistantBudgetReservations)
    .where(inArray(assistantBudgetReservations.requestId, ids))
    .returning({ requestId: assistantBudgetReservations.requestId });

  return { purgedCount: deleted.length };
}

async function purgeObsoleteNotifications(
  db: SuvraDatabase,
  cutoffIso: string,
  limit: number
): Promise<{ purgedCount: number }> {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
  const candidates = await db
    .select({ id: enquiryNotifications.id })
    .from(enquiryNotifications)
    .innerJoin(enquiries, eq(enquiryNotifications.enquiryId, enquiries.id))
    .where(
      and(
        eq(enquiries.legalHold, 0),
        lte(enquiryNotifications.updatedAt, cutoffIso),
        or(
          inArray(enquiryNotifications.status, ['sent', 'skipped']),
          and(
            eq(enquiryNotifications.status, 'failed'),
            sql`${enquiryNotifications.attemptCount} >= ${enquiryNotifications.maxAttempts}`
          )
        )
      )
    )
    .limit(safeLimit);

  if (candidates.length === 0) {
    return { purgedCount: 0 };
  }

  const ids = candidates.map((c) => c.id);
  const deleted = await db
    .delete(enquiryNotifications)
    .where(inArray(enquiryNotifications.id, ids))
    .returning({ id: enquiryNotifications.id });

  return { purgedCount: deleted.length };
}

export async function runBoundedRetentionCleanup(
  db: SuvraDatabase,
  options: RetentionCleanupOptions = {}
): Promise<RetentionCleanupReport> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const dryRun = options.dryRun ?? false;
  const maxBatch = Math.min(Math.max(1, Math.trunc(options.maxBatchPerTable ?? 50)), 200);

  const idempotencyCutoffIso = options.idempotencyCutoffIso ?? nowIso;
  const enquiryCutoffIso = options.enquiryCutoffIso ?? nowIso;
  const auditCutoffIso =
    options.auditCutoffIso ??
    subtractDaysIso(nowIso, PROPOSED_RETENTION_DEFAULTS.auditLogRetentionDays);
  const assistantReservationCutoffIso = subtractDaysIso(
    nowIso,
    PROPOSED_RETENTION_DEFAULTS.assistantBudgetReservationRetentionDays
  );

  if (dryRun) {
    const [
      idemCountRow,
      enquiryCountRow,
      notificationCountRow,
      auditCountRow,
      sessionWinCountRow,
      reservationCountRow,
    ] = await db.batch([
      db
        .select({ total: count() })
        .from(idempotencyKeys)
        .where(lte(idempotencyKeys.expiresAt, idempotencyCutoffIso)),
      db
        .select({ total: count() })
        .from(enquiries)
        .where(and(eq(enquiries.legalHold, 0), lte(enquiries.retentionUntil, enquiryCutoffIso))),
      db
        .select({ total: count() })
        .from(enquiryNotifications)
        .innerJoin(enquiries, eq(enquiryNotifications.enquiryId, enquiries.id))
        .where(
          and(
            eq(enquiries.legalHold, 0),
            lte(enquiryNotifications.updatedAt, enquiryCutoffIso),
            or(
              inArray(enquiryNotifications.status, ['sent', 'skipped']),
              and(
                eq(enquiryNotifications.status, 'failed'),
                sql`${enquiryNotifications.attemptCount} >= ${enquiryNotifications.maxAttempts}`
              )
            )
          )
        ),
      db
        .select({ total: count() })
        .from(auditLogs)
        .where(lte(auditLogs.createdAt, auditCutoffIso)),
      db
        .select({ total: count() })
        .from(assistantSessionWindows)
        .where(lte(assistantSessionWindows.windowExpiresAt, nowIso)),
      db
        .select({ total: count() })
        .from(assistantBudgetReservations)
        .where(
          and(
            inArray(assistantBudgetReservations.status, [
              'settled',
              'timed_out',
              'failed',
              'released',
              'expired_reclaimed',
            ]),
            lte(assistantBudgetReservations.createdAt, assistantReservationCutoffIso)
          )
        ),
    ]);

    return {
      dryRun: true,
      executedAt: nowIso,
      eligibleOrPurged: {
        idempotencyKeys: idemCountRow[0]?.total ?? 0,
        enquiries: enquiryCountRow[0]?.total ?? 0,
        enquiryNotifications: notificationCountRow[0]?.total ?? 0,
        auditLogs: auditCountRow[0]?.total ?? 0,
        assistantSessionWindows: sessionWinCountRow[0]?.total ?? 0,
        assistantBudgetReservations: reservationCountRow[0]?.total ?? 0,
      },
    };
  }

  const idempotencyRepo = createIdempotencyRepository(db);
  const enquiriesRepo = createEnquiriesRepository(db);
  const auditLogsRepo = createAuditLogsRepository(db);

  // Purge obsolete notifications before deleting parent enquiries so accurate pre-cascade counts are recorded
  const notificationResult = await purgeObsoleteNotifications(db, enquiryCutoffIso, maxBatch);
  const [idemResult, enquiryResult, auditResult, sessionWinResult, reservationResult] =
    await Promise.all([
      idempotencyRepo.purgeExpired(idempotencyCutoffIso, maxBatch),
      enquiriesRepo.purgeExpiredEligible(enquiryCutoffIso, maxBatch),
      auditLogsRepo.purgeOlderThan(auditCutoffIso, maxBatch),
      purgeExpiredAssistantSessionWindows(db, nowIso, maxBatch),
      purgeExpiredAssistantBudgetReservations(db, assistantReservationCutoffIso, maxBatch),
    ]);

  const requestId = options.requestId ?? crypto.randomUUID();
  const auditMetadata = {
    purgedIdempotencyKeys: idemResult.purgedCount,
    purgedEnquiries: enquiryResult.purgedCount,
    purgedEnquiryNotifications: notificationResult.purgedCount,
    purgedAuditLogs: auditResult.purgedCount,
    purgedAssistantSessionWindows: sessionWinResult.purgedCount,
    purgedAssistantBudgetReservations: reservationResult.purgedCount,
    batchCap: maxBatch,
  };

  await auditLogsRepo.append({
    requestId,
    eventCategory: 'system',
    eventType: 'RETENTION_CLEANUP_EXECUTED',
    actorIdentityId: options.actorIdentityId ?? null,
    actorEmail: options.actorEmail ?? null,
    actorRole: options.actorRole ?? null,
    targetCategory: 'database',
    targetId: 'retention_cleanup',
    outcome: 'allow',
    metadata: auditMetadata,
    createdAt: nowIso,
  });

  if (enquiryResult.purgedCount > 0 || notificationResult.purgedCount > 0) {
    await auditLogsRepo.append({
      requestId,
      eventCategory: 'system',
      eventType: 'ENQUIRY_RETENTION_CLEANUP',
      actorIdentityId: options.actorIdentityId ?? null,
      actorEmail: options.actorEmail ?? null,
      actorRole: options.actorRole ?? null,
      targetCategory: 'enquiry',
      targetId: 'enquiry_retention_cleanup',
      outcome: 'allow',
      metadata: {
        purgedEnquiries: enquiryResult.purgedCount,
        purgedEnquiryNotifications: notificationResult.purgedCount,
        batchCap: maxBatch,
      },
      createdAt: nowIso,
    });
  }

  return {
    dryRun: false,
    executedAt: nowIso,
    eligibleOrPurged: {
      idempotencyKeys: idemResult.purgedCount,
      enquiries: enquiryResult.purgedCount,
      enquiryNotifications: notificationResult.purgedCount,
      auditLogs: auditResult.purgedCount,
      assistantSessionWindows: sessionWinResult.purgedCount,
      assistantBudgetReservations: reservationResult.purgedCount,
    },
  };
}
