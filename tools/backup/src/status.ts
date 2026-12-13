import { STORAGE_CRITICAL_RATIO, STORAGE_WARNING_RATIO } from './config';
import { buildRetentionPlan, formatUtcAsIst, type RetentionPlan } from './retention';
import { getMonthlyRequestsUsed, loadOperationalState } from './state';
import { createLocalVaultDestination } from './storageLocal';
import type { BackupConfig, BackupRunRecord, SanitizedAlertEvent } from './types';

export interface OperationalBackupStatus {
  generatedAtUtc: string;
  generatedAtIst: string;
  mode: BackupConfig['mode'];
  remoteEnabled: boolean;
  scheduleEnabled: boolean;
  retentionEnabled: boolean;
  storageProvider: BackupConfig['storageProvider'];
  activeKeyId: string;
  targetSchedule: {
    cronUtc: string;
    cronIst: string;
    dailyRetention: number;
    weeklyRetention: number;
    rpoHoursTarget: number;
    rtoHoursTarget: number;
  };
  budgets: {
    currentVaultBytes: number;
    maxStorageBytes: number;
    utilizationPercent: number;
    warning70ThresholdBytes: number;
    critical90ThresholdBytes: number;
    warningState: 'ok' | 'warning_70' | 'critical_90';
    currentMonthlyRequests: number;
    simulatedMonthlyRequests: number;
    maxMonthlyRequests: number;
  };
  totals: {
    totalRuns: number;
    verifiedRuns: number;
    shallowCheckedRuns: number;
    incompleteOrFailedRuns: number;
    skippedBudgetRuns: number;
    dedupeIndexEntries: number;
    legalHoldCount: number;
    incidentHoldCount: number;
  };
  latestVerifiedRun: BackupRunRecord | null;
  latestRestoreTestedAt: string | null;
  retentionPlan: RetentionPlan;
  recentAlerts: SanitizedAlertEvent[];
}

export async function generateOperationalStatus(
  config: BackupConfig,
  nowUtc: string = new Date().toISOString()
): Promise<OperationalBackupStatus> {
  const state = loadOperationalState(config.stateDir);
  const currentMonthlyRequests = getMonthlyRequestsUsed(state, nowUtc);
  const monthKey = nowUtc.slice(0, 7);
  const simulatedMonthlyRequests = state.simulatedRequestsByMonth?.[monthKey] ?? 0;

  let currentVaultBytes = 0;
  if (config.storageProvider === 'local') {
    const dest = createLocalVaultDestination(config.localVaultDir);
    const usage = await dest.getTotalUsageBytes();
    currentVaultBytes = usage.totalBytes;
  }

  const ratio = config.maxStorageBytes > 0 ? currentVaultBytes / config.maxStorageBytes : 0;
  const warningState: 'ok' | 'warning_70' | 'critical_90' =
    ratio >= STORAGE_CRITICAL_RATIO
      ? 'critical_90'
      : ratio >= STORAGE_WARNING_RATIO
        ? 'warning_70'
        : 'ok';

  const verifiedRuns = state.runs
    .filter((r) => r.state === 'verified')
    .sort((a, b) => (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt));

  const retentionPlan = buildRetentionPlan({
    runs: state.runs,
    legalHoldBackupIds: state.legalHoldBackupIds,
    incidentHoldBackupIds: state.incidentHoldBackupIds,
    nowUtc,
  });

  return {
    generatedAtUtc: nowUtc,
    generatedAtIst: formatUtcAsIst(nowUtc),
    mode: config.mode,
    remoteEnabled: config.remoteEnabled,
    scheduleEnabled: config.scheduleEnabled,
    retentionEnabled: config.retentionEnabled,
    storageProvider: config.storageProvider,
    activeKeyId: config.encryptionKeyId,
    targetSchedule: {
      cronUtc: '30 20 * * *',
      cronIst: '02:00 IST daily (20:30 UTC previous day)',
      dailyRetention: 14,
      weeklyRetention: 4,
      rpoHoursTarget: 24,
      rtoHoursTarget: 4,
    },
    budgets: {
      currentVaultBytes,
      maxStorageBytes: config.maxStorageBytes,
      utilizationPercent: Number((ratio * 100).toFixed(4)),
      warning70ThresholdBytes: Math.floor(config.maxStorageBytes * STORAGE_WARNING_RATIO),
      critical90ThresholdBytes: Math.floor(config.maxStorageBytes * STORAGE_CRITICAL_RATIO),
      warningState,
      currentMonthlyRequests,
      simulatedMonthlyRequests,
      maxMonthlyRequests: config.maxMonthlyRequests,
    },
    totals: {
      totalRuns: state.runs.length,
      verifiedRuns: verifiedRuns.length,
      shallowCheckedRuns: state.runs.filter((r) => r.assuranceLevel === 'shallow_checked').length,
      incompleteOrFailedRuns: state.runs.filter((r) => r.state === 'failed' || r.state === 'incomplete').length,
      skippedBudgetRuns: state.runs.filter((r) => r.state === 'skipped_budget').length,
      dedupeIndexEntries: Object.keys(state.dedupeIndex).length,
      legalHoldCount: state.legalHoldBackupIds?.length ?? 0,
      incidentHoldCount: state.incidentHoldBackupIds?.length ?? 0,
    },
    latestVerifiedRun: verifiedRuns[0] ?? null,
    latestRestoreTestedAt: state.lastRestoreDrillAt ?? null,
    retentionPlan,
    recentAlerts: state.alerts.slice(-15),
  };
}

export function renderOperationalReportMarkdown(status: OperationalBackupStatus): string {
  const latest = status.latestVerifiedRun;
  return [
    `# Suvra Technologies — Backup & DR Operational Report`,
    ``,
    `- **Generated UTC**: ${status.generatedAtUtc}`,
    `- **Generated IST**: ${status.generatedAtIst}`,
    `- **Mode / Provider**: \`${status.mode}\` / \`${status.storageProvider}\` (remoteEnabled=${status.remoteEnabled}, scheduleEnabled=${status.scheduleEnabled}, retentionEnabled=${status.retentionEnabled})`,
    `- **Active Key ID**: \`${status.activeKeyId}\``,
    `- **Schedule Target**: ${status.targetSchedule.cronIst} (\`${status.targetSchedule.cronUtc}\` UTC)`,
    `- **RPO / RTO Targets**: <= ${status.targetSchedule.rpoHoursTarget}h RPO / <= ${status.targetSchedule.rtoHoursTarget}h RTO`,
    ``,
    `## Budget & Storage Utilization`,
    `- **Current Vault Storage**: ${status.budgets.currentVaultBytes} B / ${status.budgets.maxStorageBytes} B (${status.budgets.utilizationPercent}%, state=${status.budgets.warningState})`,
    `- **Monthly Requests Used**: ${status.budgets.currentMonthlyRequests} / ${status.budgets.maxMonthlyRequests} (Simulated/Local: ${status.budgets.simulatedMonthlyRequests})`,
    ``,
    `## Recovery Point Summary`,
    `- **Verified Recovery Points**: ${status.totals.verifiedRuns} (Total runs: ${status.totals.totalRuns}, Shallow Checked: ${status.totals.shallowCheckedRuns}, Failed/Incomplete: ${status.totals.incompleteOrFailedRuns}, Skipped Budget: ${status.totals.skippedBudgetRuns})`,
    `- **Holds Protected**: Legal Holds=${status.totals.legalHoldCount}, Incident Holds=${status.totals.incidentHoldCount}`,
    `- **Latest Verified Backup**: ${
      latest
        ? `${latest.backupId} (assurance=${latest.assuranceLevel}, securityLockdownApplied=${String(latest.evidence?.securityLockdownApplied ?? false)}, reconciliationApplied=${String(latest.evidence?.reconciliationApplied ?? false)}, applicationRecoveryVerified=${String(latest.evidence?.applicationRecoveryVerified ?? false)}, productionReopeningAuthorized=${String(latest.productionReopeningAuthorized ?? latest.evidence?.productionReopeningAuthorized ?? false)})`
        : 'None yet'
    }`,
    `- **Latest Restore Drill**: ${status.latestRestoreTestedAt ?? 'Not yet tested'}`,
    `- **Retention Plan**: Keep ${status.retentionPlan.keptCount}, Prune Candidates ${status.retentionPlan.pruneCandidateCount}`,
  ].join('\n');
}
