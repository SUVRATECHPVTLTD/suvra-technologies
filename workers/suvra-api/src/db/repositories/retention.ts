import { and, count, eq, lte } from 'drizzle-orm';
import type { SuvraDatabase } from '../client';
import { auditLogs, enquiries, idempotencyKeys } from '../schema';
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
    auditLogs: number;
  };
}

function subtractDaysIso(nowIso: string, days: number): string {
  const ms = Date.parse(nowIso) - days * 86_400_000;
  return new Date(ms).toISOString();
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

  if (dryRun) {
    const [idemCountRow, enquiryCountRow, auditCountRow] = await db.batch([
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
        .from(auditLogs)
        .where(lte(auditLogs.createdAt, auditCutoffIso)),
    ]);

    return {
      dryRun: true,
      executedAt: nowIso,
      eligibleOrPurged: {
        idempotencyKeys: idemCountRow[0]?.total ?? 0,
        enquiries: enquiryCountRow[0]?.total ?? 0,
        auditLogs: auditCountRow[0]?.total ?? 0,
      },
    };
  }

  const idempotencyRepo = createIdempotencyRepository(db);
  const enquiriesRepo = createEnquiriesRepository(db);
  const auditLogsRepo = createAuditLogsRepository(db);

  const [idemResult, enquiryResult, auditResult] = await Promise.all([
    idempotencyRepo.purgeExpired(idempotencyCutoffIso, maxBatch),
    enquiriesRepo.purgeExpiredEligible(enquiryCutoffIso, maxBatch),
    auditLogsRepo.purgeOlderThan(auditCutoffIso, maxBatch),
  ]);

  await auditLogsRepo.append({
    requestId: options.requestId ?? crypto.randomUUID(),
    eventCategory: 'system',
    eventType: 'RETENTION_CLEANUP_EXECUTED',
    actorIdentityId: options.actorIdentityId ?? null,
    actorEmail: options.actorEmail ?? null,
    actorRole: options.actorRole ?? null,
    targetCategory: 'database',
    targetId: 'retention_cleanup',
    outcome: 'allow',
    metadata: {
      purgedIdempotencyKeys: idemResult.purgedCount,
      purgedEnquiries: enquiryResult.purgedCount,
      purgedAuditLogs: auditResult.purgedCount,
      batchCap: maxBatch,
    },
    createdAt: nowIso,
  });

  return {
    dryRun: false,
    executedAt: nowIso,
    eligibleOrPurged: {
      idempotencyKeys: idemResult.purgedCount,
      enquiries: enquiryResult.purgedCount,
      auditLogs: auditResult.purgedCount,
    },
  };
}
