import type { BackupStorageDestination } from './storageLocal';
import type { ExtendedBackupOperationalState } from './state';
import type { BackupConfig, BackupRunRecord } from './types';

export const DAILY_RETENTION_COUNT = 14;
export const WEEKLY_RETENTION_COUNT = 4;

export interface RetentionDecisionItem {
  backupId: string;
  runId: string;
  createdAtUtc: string;
  createdAtIst: string;
  bucketDayUtc: string;
  bucketWeekUtc: string;
  action: 'keep' | 'prune';
  reasons: string[];
  referencedVaultKeys: string[];
}

export interface RetentionPlan {
  evaluatedAtUtc: string;
  evaluatedAtIst: string;
  dailyLimit: number;
  weeklyLimit: number;
  totalEvaluated: number;
  keptCount: number;
  pruneCandidateCount: number;
  protectedLastVerifiedBackupId: string | null;
  items: RetentionDecisionItem[];
  vaultKeysToDelete: string[];
  protectedSharedVaultKeysCount: number;
}

export interface PruneResult {
  dryRun: boolean;
  executed: boolean;
  deletedKeys: string[];
  deletedManifestBackupIds: string[];
  requestsUsed: number;
  plan: RetentionPlan;
}

export function formatUtcAsIst(isoUtc: string): string {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return isoUtc;
  // IST = UTC+05:30 (+19,800,000 ms)
  const ist = new Date(ms + 19_800_000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss} IST`;
}

function getIsoWeekBucketUtc(isoUtc: string): string {
  const date = new Date(isoUtc);
  const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function buildRetentionPlan(params: {
  runs: BackupRunRecord[];
  nowUtc?: string;
  dailyLimit?: number;
  weeklyLimit?: number;
}): RetentionPlan {
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const dailyLimit = params.dailyLimit ?? DAILY_RETENTION_COUNT;
  const weeklyLimit = params.weeklyLimit ?? WEEKLY_RETENTION_COUNT;

  const verifiedRuns = params.runs
    .filter((r) => r.state === 'verified')
    .slice()
    .sort((a, b) => (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt));

  const latestVerified = verifiedRuns[0] ?? null;

  const keptDailyIds = new Set<string>();
  const keptWeeklyIds = new Set<string>();
  const seenDays = new Set<string>();
  const seenWeeks = new Set<string>();

  for (const run of verifiedRuns) {
    const ts = run.completedAt ?? run.startedAt;
    const day = ts.slice(0, 10);
    const week = getIsoWeekBucketUtc(ts);

    if (!seenDays.has(day) && seenDays.size < dailyLimit) {
      seenDays.add(day);
      keptDailyIds.add(run.runId);
    }
    if (!seenWeeks.has(week) && seenWeeks.size < weeklyLimit) {
      seenWeeks.add(week);
      keptWeeklyIds.add(run.runId);
    }
  }

  const keptVaultKeys = new Set<string>();
  const decisions: RetentionDecisionItem[] = [];

  for (const run of verifiedRuns) {
    const ts = run.completedAt ?? run.startedAt;
    const reasons: string[] = [];
    if (latestVerified && run.runId === latestVerified.runId) {
      reasons.push('last_verified_recovery_point_protected');
    }
    if (keptDailyIds.has(run.runId)) {
      reasons.push(`within_daily_${dailyLimit}`);
    }
    if (keptWeeklyIds.has(run.runId)) {
      reasons.push(`within_weekly_${weeklyLimit}`);
    }

    const action: 'keep' | 'prune' = reasons.length > 0 ? 'keep' : 'prune';
    if (action === 'prune') {
      reasons.push('exceeds_daily_and_weekly_retention');
    }

    const keysForRun = Array.from(
      new Set([...run.referencedVaultKeys, ...(run.manifestVaultKey ? [run.manifestVaultKey] : [])])
    );

    if (action === 'keep') {
      for (const k of keysForRun) {
        keptVaultKeys.add(k);
      }
    }

    decisions.push({
      backupId: run.backupId,
      runId: run.runId,
      createdAtUtc: ts,
      createdAtIst: formatUtcAsIst(ts),
      bucketDayUtc: ts.slice(0, 10),
      bucketWeekUtc: getIsoWeekBucketUtc(ts),
      action,
      reasons,
      referencedVaultKeys: keysForRun,
    });
  }

  // Reference-counted dedupe safety: only delete keys NOT referenced by ANY kept recovery point
  const candidateDeleteKeys = new Set<string>();
  let protectedSharedVaultKeysCount = 0;

  for (const d of decisions) {
    if (d.action !== 'prune') continue;
    for (const k of d.referencedVaultKeys) {
      if (keptVaultKeys.has(k)) {
        protectedSharedVaultKeysCount += 1;
      } else {
        candidateDeleteKeys.add(k);
      }
    }
  }

  return {
    evaluatedAtUtc: nowUtc,
    evaluatedAtIst: formatUtcAsIst(nowUtc),
    dailyLimit,
    weeklyLimit,
    totalEvaluated: verifiedRuns.length,
    keptCount: decisions.filter((d) => d.action === 'keep').length,
    pruneCandidateCount: decisions.filter((d) => d.action === 'prune').length,
    protectedLastVerifiedBackupId: latestVerified?.backupId ?? null,
    items: decisions,
    vaultKeysToDelete: Array.from(candidateDeleteKeys).sort(),
    protectedSharedVaultKeysCount,
  };
}

export async function executeRetentionPrune(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  destination: BackupStorageDestination;
  dryRun?: boolean;
  maxDeleteBatch?: number;
  nowUtc?: string;
}): Promise<PruneResult> {
  const dryRun = params.dryRun ?? true;
  const maxBatch = Math.max(1, Math.min(200, params.maxDeleteBatch ?? 100));
  const plan = buildRetentionPlan({
    runs: params.state.runs,
    ...(params.nowUtc ? { nowUtc: params.nowUtc } : {}),
  });

  if (dryRun) {
    return {
      dryRun: true,
      executed: false,
      deletedKeys: [],
      deletedManifestBackupIds: [],
      requestsUsed: 0,
      plan,
    };
  }

  if (params.config.mode === 'remote' && !params.config.retentionEnabled) {
    throw new Error(
      'Fail-closed retention guard: remote pruning requires BACKUP_RETENTION_ENABLED=true.'
    );
  }
  if (!params.config.retentionEnabled && params.config.mode !== 'local') {
    throw new Error(
      'Fail-closed retention guard: non-dry-run pruning requires BACKUP_RETENTION_ENABLED=true.'
    );
  }

  const batchKeys = plan.vaultKeysToDelete.slice(0, maxBatch);
  const deletedKeys: string[] = [];
  let requestsUsed = 0;

  for (const key of batchKeys) {
    const res = await params.destination.deleteObject(key);
    requestsUsed += res.requestsUsed;
    if (res.deleted) {
      deletedKeys.push(key);
    }
  }

  const prunedBackupIds = plan.items
    .filter((i) => i.action === 'prune')
    .map((i) => i.backupId);

  // Clean pruned backup references from dedupeIndex so stale deleted vaultKeys are never reused
  const deletedSet = new Set(deletedKeys);
  for (const [fp, entry] of Object.entries(params.state.dedupeIndex)) {
    if (deletedSet.has(entry.vaultKey)) {
      delete params.state.dedupeIndex[fp];
    }
  }

  // Remove pruned runs whose manifest was deleted
  params.state.runs = params.state.runs.filter(
    (r) => !(prunedBackupIds.includes(r.backupId) && (!r.manifestVaultKey || deletedSet.has(r.manifestVaultKey)))
  );

  return {
    dryRun: false,
    executed: true,
    deletedKeys,
    deletedManifestBackupIds: prunedBackupIds,
    requestsUsed,
    plan,
  };
}
