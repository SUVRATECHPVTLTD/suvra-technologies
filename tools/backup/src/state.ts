import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AcquiredLock } from './locking';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  readFileNoFollow,
  writeFileExclusiveOrAtomic,
} from './pathSafety';
import type {
  BackupMode,
  BackupOperationalState,
  BackupRunRecord,
  BackupRunState,
  SanitizedAlertEvent,
} from './types';

export class OperationalStateError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'OperationalStateError';
    this.code = code;
  }
}

export interface DedupeEntry {
  scope: 'public_cms' | 'private_attachments';
  keyId: string;
  vaultKey: string;
  opaqueId: string;
  ciphertextSha256: string;
  ciphertextBytes: number;
  plaintextBytes: number;
  verifiedBackupId: string;
  verifiedManifestSha256?: string;
}

export interface ExtendedBackupOperationalState extends BackupOperationalState {
  dedupeIndex: Record<string, DedupeEntry>;
  simulatedRequestsByMonth?: Record<string, number>;
  legalHoldBackupIds?: string[];
  incidentHoldBackupIds?: string[];
}

const VALID_STATE_TRANSITIONS: Record<BackupRunState, ReadonlyArray<BackupRunState>> = {
  planned: ['preflight_passed', 'skipped_budget', 'failed', 'cancelled'],
  preflight_passed: ['running', 'failed', 'cancelled'],
  running: ['snapshot_created', 'failed', 'incomplete', 'cancelled'],
  snapshot_created: ['encrypted', 'failed', 'incomplete', 'cancelled'],
  encrypted: ['uploaded', 'failed', 'incomplete', 'cancelled'],
  uploaded: ['verification_pending', 'verified', 'failed', 'incomplete'],
  verification_pending: ['verified', 'failed', 'incomplete'],
  verified: ['verified', 'failed', 'incomplete'],
  failed: [],
  incomplete: [],
  skipped_budget: [],
  cancelled: [],
};

export function assertValidRunTransition(from: BackupRunState, to: BackupRunState): void {
  if (!VALID_STATE_TRANSITIONS[from]?.includes(to)) {
    throw new OperationalStateError(
      'INVALID_STATE_TRANSITION',
      `Invalid backup run state transition: "${from}" -> "${to}".`
    );
  }
}

export function getStateFilePath(stateDir: string): string {
  return path.join(path.resolve(stateDir), 'backup-state.json');
}

export function loadOperationalState(
  stateDir: string,
  options?: { failOnCorrupt?: boolean }
): ExtendedBackupOperationalState {
  const dir = path.resolve(stateDir);
  assertNoSymlinksAlongPath(dir);
  const filePath = getStateFilePath(dir);

  const st = lstatIfExists(filePath);
  if (!st) {
    return {
      schemaVersion: '1.0.0',
      monthlyRequestsByMonth: {},
      simulatedRequestsByMonth: {},
      legalHoldBackupIds: [],
      incidentHoldBackupIds: [],
      runs: [],
      alerts: [],
      dedupeIndex: {},
    };
  }

  assertNoSymlinksAlongPath(filePath);
  const raw = readFileNoFollow(filePath, 16 * 1024 * 1024).toString('utf8');
  let parsed: ExtendedBackupOperationalState;
  try {
    parsed = JSON.parse(raw) as ExtendedBackupOperationalState;
  } catch (err) {
    if (options?.failOnCorrupt) {
      throw new OperationalStateError('CORRUPT_OPERATIONAL_STATE', 'Backup state JSON is corrupt.');
    }
    throw err;
  }

  if (
    !parsed ||
    parsed.schemaVersion !== '1.0.0' ||
    !Array.isArray(parsed.runs) ||
    !Array.isArray(parsed.alerts) ||
    typeof parsed.monthlyRequestsByMonth !== 'object'
  ) {
    throw new OperationalStateError('INVALID_OPERATIONAL_STATE', 'Backup state file schema invalid.');
  }

  return {
    ...parsed,
    simulatedRequestsByMonth: parsed.simulatedRequestsByMonth ?? {},
    legalHoldBackupIds: Array.isArray(parsed.legalHoldBackupIds) ? parsed.legalHoldBackupIds : [],
    incidentHoldBackupIds: Array.isArray(parsed.incidentHoldBackupIds) ? parsed.incidentHoldBackupIds : [],
    dedupeIndex: parsed.dedupeIndex ?? {},
  };
}

export function saveOperationalState(
  stateDir: string,
  state: ExtendedBackupOperationalState,
  activeLock?: AcquiredLock
): void {
  if (activeLock) {
    activeLock.verifyOwnership();
  }
  const dir = path.resolve(stateDir);
  assertNoSymlinksAlongPath(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = getStateFilePath(dir);
  writeFileExclusiveOrAtomic(filePath, JSON.stringify(state, null, 2), 0o600);
}

export function recordMonthlyRequests(
  state: ExtendedBackupOperationalState,
  requestsUsed: number,
  nowIso: string = new Date().toISOString(),
  mode: BackupMode = 'local'
): void {
  if (!Number.isFinite(requestsUsed) || requestsUsed <= 0) return;
  const monthKey = nowIso.slice(0, 7); // YYYY-MM UTC
  const delta = Math.ceil(requestsUsed);
  state.monthlyRequestsByMonth[monthKey] = (state.monthlyRequestsByMonth[monthKey] ?? 0) + delta;
  if (mode !== 'remote') {
    state.simulatedRequestsByMonth = state.simulatedRequestsByMonth ?? {};
    state.simulatedRequestsByMonth[monthKey] = (state.simulatedRequestsByMonth[monthKey] ?? 0) + delta;
  }
}

export function getMonthlyRequestsUsed(
  state: ExtendedBackupOperationalState,
  nowIso: string = new Date().toISOString()
): number {
  const monthKey = nowIso.slice(0, 7);
  return state.monthlyRequestsByMonth[monthKey] ?? 0;
}

export function upsertRunRecord(state: ExtendedBackupOperationalState, run: BackupRunRecord): void {
  const idx = state.runs.findIndex((r) => r.runId === run.runId);
  if (idx >= 0) {
    state.runs[idx] = run;
  } else {
    state.runs.push(run);
  }
  if (run.state === 'verified') {
    state.lastSuccessAt = run.completedAt ?? run.updatedAt;
  }
  if (run.lastRestoreTestedAt) {
    state.lastRestoreDrillAt = run.lastRestoreTestedAt;
  }
}

export function appendAlertToState(
  state: ExtendedBackupOperationalState,
  alert: SanitizedAlertEvent
): void {
  state.alerts.push(alert);
  if (state.alerts.length > 200) {
    state.alerts = state.alerts.slice(-200);
  }
}

export function computeKeyedDedupeFingerprint(params: {
  manifestMacKey: Buffer;
  scope: 'public_cms' | 'private_attachments';
  plaintextSha256: string;
  plaintextBytes: number;
  keyId: string;
}): string {
  return crypto
    .createHmac('sha256', params.manifestMacKey)
    .update(`${params.scope}:${params.plaintextSha256}:${params.plaintextBytes}:${params.keyId}`, 'utf8')
    .digest('hex');
}
