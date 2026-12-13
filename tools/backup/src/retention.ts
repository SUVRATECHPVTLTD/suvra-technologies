import crypto from 'node:crypto';
import {
  checkPreNetworkBudgetGate,
  createExecutionTimeCostGuards,
  validateRemoteProviderAuthorization,
} from './costPreflight';
import { sha256Hex } from './crypto';
import type { KeyManager, ResolvedAuthorizationKey } from './keyManager';
import { acquireExclusiveLock, type AcquiredLock } from './locking';
import { verifyManifestSignature } from './manifest';
import {
  createDurableRequestAccountant,
  OperationalStateError,
  saveOperationalState,
  wrapDestinationWithDurableAccounting,
  type ExtendedBackupOperationalState,
  type HookableStorageDestination,
} from './state';
import type { BackupStorageDestination } from './storageLocal';
import type {
  BackupConfig,
  BackupManifest,
  BackupRunRecord,
  RemoteProviderUsageEvidence,
  RuntimeEnvironment,
  SignedManifestDocument,
  SignedRemoteProviderUsageEvidence,
} from './types';

export const DAILY_RETENTION_COUNT = 14;
export const WEEKLY_RETENTION_COUNT = 4;

export class RetentionAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RetentionAuthError';
    this.code = code;
  }
}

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
  protectedHoldBackupIds: string[];
  reconstructedFromManifests: boolean;
  planDigestSha256: string;
  items: RetentionDecisionItem[];
  vaultKeysToDelete: string[];
  protectedSharedVaultKeysCount: number;
}

export interface PruneResult {
  dryRun: boolean;
  executed: boolean;
  partialFailure: boolean;
  planDigestSha256: string;
  deletedKeys: string[];
  failedDeletes: Array<{ key: string; error: string }>;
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

export function reconstructVaultKeysFromManifest(
  manifest: BackupManifest,
  manifestVaultKey: string
): string[] {
  return Array.from(
    new Set([
      manifestVaultKey,
      manifest.d1.encryptedSnapshot.vaultKey,
      manifest.r2.encryptedInventory.vaultKey,
      ...manifest.r2.vaultArtifactIndex.map((x) => x.vaultKey),
    ])
  ).sort();
}

export function buildRetentionPlan(params: {
  runs: BackupRunRecord[];
  legalHoldBackupIds?: string[] | undefined;
  incidentHoldBackupIds?: string[] | undefined;
  authenticatedManifests?: Map<string, { manifest: BackupManifest; manifestVaultKey: string }> | undefined;
  nowUtc?: string | undefined;
  dailyLimit?: number | undefined;
  weeklyLimit?: number | undefined;
}): RetentionPlan {
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const dailyLimit = params.dailyLimit ?? DAILY_RETENTION_COUNT;
  const weeklyLimit = params.weeklyLimit ?? WEEKLY_RETENTION_COUNT;
  const holdSet = new Set<string>([
    ...(params.legalHoldBackupIds ?? []),
    ...(params.incidentHoldBackupIds ?? []),
  ]);

  const verifiedRuns = params.runs
    .filter((r) => r.state === 'verified')
    .slice()
    .sort((a, b) => (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt));

  // Protect the latest verified recoverable backup first (preferring restore-tested/fully_recoverable verified runs)
  const latestRecoverable =
    verifiedRuns.find((r) => r.assuranceLevel === 'fully_recoverable') ??
    verifiedRuns.find((r) => r.assuranceLevel === 'integrity_verified') ??
    verifiedRuns[0] ??
    null;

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
  const protectedHoldBackupIds = new Set<string>();

  for (const run of verifiedRuns) {
    const ts = run.completedAt ?? run.startedAt;
    const reasons: string[] = [];

    if (run.legalHold || holdSet.has(run.backupId)) {
      reasons.push('legal_or_incident_hold_protected');
      protectedHoldBackupIds.add(run.backupId);
    }
    if (latestRecoverable && run.runId === latestRecoverable.runId) {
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

    const authRecord = params.authenticatedManifests?.get(run.backupId);
    const keysForRun = authRecord
      ? reconstructVaultKeysFromManifest(authRecord.manifest, authRecord.manifestVaultKey)
      : Array.from(
          new Set([...run.referencedVaultKeys, ...(run.manifestVaultKey ? [run.manifestVaultKey] : [])])
        ).sort();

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

  const vaultKeysToDelete = Array.from(candidateDeleteKeys).sort();
  // Delete data blobs BEFORE manifests so partial interruption preserves manifest recoverability
  vaultKeysToDelete.sort((a, b) => {
    const aManifest = a.startsWith('manifests/') ? 1 : 0;
    const bManifest = b.startsWith('manifests/') ? 1 : 0;
    if (aManifest !== bManifest) return aManifest - bManifest;
    return a.localeCompare(b);
  });

  const planDigestSha256 = sha256Hex(
    JSON.stringify({
      items: decisions.map((d) => ({
        backupId: d.backupId,
        action: d.action,
        referencedVaultKeys: d.referencedVaultKeys,
      })),
      vaultKeysToDelete,
    })
  );

  return {
    evaluatedAtUtc: nowUtc,
    evaluatedAtIst: formatUtcAsIst(nowUtc),
    dailyLimit,
    weeklyLimit,
    totalEvaluated: verifiedRuns.length,
    keptCount: decisions.filter((d) => d.action === 'keep').length,
    pruneCandidateCount: decisions.filter((d) => d.action === 'prune').length,
    protectedLastVerifiedBackupId: latestRecoverable?.backupId ?? null,
    protectedHoldBackupIds: Array.from(protectedHoldBackupIds).sort(),
    reconstructedFromManifests: Boolean(params.authenticatedManifests),
    planDigestSha256,
    items: decisions,
    vaultKeysToDelete,
    protectedSharedVaultKeysCount,
  };
}

async function loadAndVerifyVaultManifests(params: {
  runs: BackupRunRecord[];
  destination: BackupStorageDestination;
  keyManager: KeyManager;
}): Promise<{
  authenticatedManifests: Map<string, { manifest: BackupManifest; manifestVaultKey: string }>;
  requestsUsed: number;
}> {
  let requestsUsed = 0;
  const listed = await params.destination.listObjects('manifests/');
  requestsUsed += listed.requestsUsed;

  const vaultManifestKeys = new Set(
    listed.keys
      .map((k) => k.key)
      .filter((k) => k.startsWith('manifests/') && k.endsWith('.manifest.json'))
  );

  const authenticatedManifests = new Map<string, { manifest: BackupManifest; manifestVaultKey: string }>();

  for (const mKey of Array.from(vaultManifestKeys).sort()) {
    const obj = await params.destination.getObject(mKey);
    requestsUsed += obj.requestsUsed;
    let doc: SignedManifestDocument;
    try {
      doc = JSON.parse(obj.data.toString('utf8')) as SignedManifestDocument;
    } catch {
      throw new RetentionAuthError(
        'RETENTION_MANIFEST_CORRUPT',
        `Fail closed: retained vault manifest "${mKey}" contains invalid JSON.`
      );
    }
    try {
      const verified = verifyManifestSignature(doc, (kId) => params.keyManager.getKeyById(kId));
      authenticatedManifests.set(verified.backupId, { manifest: verified, manifestVaultKey: mKey });
    } catch (err) {
      throw new RetentionAuthError(
        'RETENTION_MANIFEST_AUTH_FAILED',
        `Fail closed: retained vault manifest "${mKey}" failed HMAC verification: ${(err as Error).message}`
      );
    }
  }

  for (const run of params.runs) {
    if (run.state !== 'verified') continue;
    if (!authenticatedManifests.has(run.backupId)) {
      throw new RetentionAuthError(
        'RETENTION_MANIFEST_MISSING',
        `Fail closed: verified run "${run.backupId}" in operational state is missing its authenticated manifest in vault.`
      );
    }
  }

  return { authenticatedManifests, requestsUsed };
}

export async function executeRetentionPrune(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  destination: BackupStorageDestination;
  keyManager?: KeyManager;
  dryRun?: boolean;
  maxDeleteBatch?: number;
  expectedPlanDigestSha256?: string;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  activeLock?: AcquiredLock;
  nowUtc?: string;
  nowUtcProvider?: () => string;
}): Promise<PruneResult> {
  const dryRun = params.dryRun ?? true;
  const maxBatch = Math.max(1, Math.min(200, params.maxDeleteBatch ?? 100));
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const nowProvider = params.nowUtcProvider ?? (() => nowUtc);

  if (!dryRun && params.config.mode === 'remote' && !params.config.retentionEnabled) {
    throw new RetentionAuthError(
      'RETENTION_DISABLED',
      'Fail-closed retention guard: remote pruning requires BACKUP_RETENTION_ENABLED=true.'
    );
  }
  if (!dryRun && !params.config.retentionEnabled && params.config.mode !== 'local') {
    throw new RetentionAuthError(
      'RETENTION_DISABLED',
      'Fail-closed retention guard: non-dry-run pruning requires BACKUP_RETENTION_ENABLED=true.'
    );
  }

  if (!dryRun && !params.keyManager) {
    throw new RetentionAuthError(
      'MISSING_KEY_MANAGER',
      'Fail-closed retention guard: authenticated pruning requires a KeyManager to verify retained manifests.'
    );
  }

  const preNetGate = checkPreNetworkBudgetGate({
    config: params.config,
    state: params.state,
    estimatedInitialDiscoveryRequests: 2 + params.state.runs.length,
    ...(params.remoteProviderUsageEvidence
      ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
      : {}),
    ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
    ...(params.expectedUsageEnvironment
      ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
      : {}),
    ...(params.requireProviderEvidence !== undefined
      ? { requireProviderEvidence: params.requireProviderEvidence }
      : {}),
    operation: 'prune',
    nowIso: nowProvider(),
  });
  if (!preNetGate.allowed) {
    throw new RetentionAuthError(
      preNetGate.reasonCode ?? 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED',
      preNetGate.reasonMessage ?? 'Retention blocked by pre-network budget/provider gate.'
    );
  }

  const ownedLock =
    (!dryRun || params.destination.provider !== 'local' || params.config.mode !== 'local') &&
    !params.activeLock
      ? acquireExclusiveLock({
          stateDir: params.config.stateDir,
          runId: `prune-${crypto.randomUUID().slice(0, 8)}`,
          operation: 'prune',
        })
      : null;
  const activeLock = params.activeLock ?? ownedLock ?? undefined;
  const guards = createExecutionTimeCostGuards({
    config: params.config,
    state: params.state,
    operation: 'prune',
    ...(params.remoteProviderUsageEvidence
      ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
      : {}),
    ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
    ...(params.expectedUsageEnvironment
      ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
      : {}),
    ...(params.requireProviderEvidence !== undefined
      ? { requireProviderEvidence: params.requireProviderEvidence }
      : {}),
  });
  const accountant = createDurableRequestAccountant({
    config: params.config,
    state: params.state,
    ...(activeLock ? { activeLock } : {}),
    executionTimeGuard: guards.executionTimeGuard,
    storageBudgetGuard: guards.storageBudgetGuard,
    nowUtcProvider: nowProvider,
  });
  const accountedDest = wrapDestinationWithDurableAccounting({
    destination: params.destination as HookableStorageDestination,
    accountant,
  });
  const destination = accountedDest.destination;

  try {
    let authenticatedManifests:
      | Map<string, { manifest: BackupManifest; manifestVaultKey: string }>
      | undefined;

    if (params.keyManager) {
      const verified = await loadAndVerifyVaultManifests({
        runs: params.state.runs,
        destination,
        keyManager: params.keyManager,
      });
      authenticatedManifests = verified.authenticatedManifests;
    }

    const plan = buildRetentionPlan({
      runs: params.state.runs,
      legalHoldBackupIds: params.state.legalHoldBackupIds,
      incidentHoldBackupIds: params.state.incidentHoldBackupIds,
      authenticatedManifests,
      nowUtc,
    });

    if (
      params.expectedPlanDigestSha256 &&
      plan.planDigestSha256 !== params.expectedPlanDigestSha256
    ) {
      throw new RetentionAuthError(
        'RETENTION_STALE_PLAN',
        `Prune authorization bound to plan digest "${params.expectedPlanDigestSha256}", but current authenticated plan is "${plan.planDigestSha256}".`
      );
    }

    if (dryRun) {
      return {
        dryRun: true,
        executed: false,
        partialFailure: false,
        planDigestSha256: plan.planDigestSha256,
        deletedKeys: [],
        failedDeletes: [],
        deletedManifestBackupIds: [],
        requestsUsed: accountant.getRunRequestsUsed(),
        plan,
      };
    }

    // Re-validate plan & budget headroom before destructive deletions
    const batchKeys = plan.vaultKeysToDelete.slice(0, maxBatch);
    const deleteGate = validateRemoteProviderAuthorization({
      config: params.config,
      state: params.state,
      projectedRunBytes: 0,
      projectedRunRequests: batchKeys.length,
      ...(params.remoteProviderUsageEvidence
        ? { remoteProviderUsageEvidence: params.remoteProviderUsageEvidence }
        : {}),
      ...(params.resolveUsageAuthKey ? { resolveUsageAuthKey: params.resolveUsageAuthKey } : {}),
      ...(params.expectedUsageEnvironment
        ? { expectedUsageEnvironment: params.expectedUsageEnvironment }
        : {}),
      ...(params.requireProviderEvidence !== undefined
        ? { requireProviderEvidence: params.requireProviderEvidence }
        : {}),
      operation: 'prune',
      nowIso: nowProvider(),
    });
    if (!deleteGate.allowed) {
      throw new RetentionAuthError(
        deleteGate.reasonCode ?? 'REMOTE_AUTHORIZATION_FAILED',
        deleteGate.reasonMessage ?? 'Retention delete batch blocked by budget/provider gate.'
      );
    }
    const deletedKeys: string[] = [];
    const failedDeletes: Array<{ key: string; error: string }> = [];

    for (const key of batchKeys) {
      activeLock?.verifyOwnership();
      try {
        const res = await destination.deleteObject(key);
        if (res.deleted) {
          deletedKeys.push(key);
        }
      } catch (err) {
        if (err instanceof OperationalStateError) {
          throw err;
        }
        failedDeletes.push({ key, error: (err as Error).message });
        // Stop remaining deletions cleanly on partial outage so confirmed state stays coherent
        break;
      }
    }

    const deletedSet = new Set(deletedKeys);
    const deletedManifestBackupIds: string[] = [];
    for (const item of plan.items) {
      if (item.action !== 'prune') continue;
      const run = params.state.runs.find((r) => r.backupId === item.backupId);
      const manifestKey = run?.manifestVaultKey ?? `manifests/${item.backupId}.manifest.json`;
      if (deletedSet.has(manifestKey)) {
        deletedManifestBackupIds.push(item.backupId);
      }
    }

    // Evict deleted keys from dedupeIndex so future incremental runs never point to deleted blobs
    for (const [fp, entry] of Object.entries(params.state.dedupeIndex)) {
      if (deletedSet.has(entry.vaultKey)) {
        delete params.state.dedupeIndex[fp];
      }
    }

    // Remove ONLY runs whose manifest was confirmed deleted
    const deletedBackupSet = new Set(deletedManifestBackupIds);
    params.state.runs = params.state.runs.filter((r) => !deletedBackupSet.has(r.backupId));

    saveOperationalState(params.config.stateDir, params.state, activeLock);

    return {
      dryRun: false,
      executed: true,
      partialFailure: failedDeletes.length > 0,
      planDigestSha256: plan.planDigestSha256,
      deletedKeys,
      failedDeletes,
      deletedManifestBackupIds,
      requestsUsed: accountant.getRunRequestsUsed(),
      plan,
    };
  } finally {
    accountedDest.detach();
    if (ownedLock) {
      ownedLock.release();
    }
  }
}
