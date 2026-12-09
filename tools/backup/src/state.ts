import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertNoSymlinksAlongPath } from './pathSafety';
import type { BackupOperationalState, BackupRunRecord, BackupRunState, SanitizedAlertEvent } from './types';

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
}

export interface ExtendedBackupOperationalState extends BackupOperationalState {
  dedupeIndex: Record<string, DedupeEntry>;
}

const VALID_STATE_TRANSITIONS: Record<BackupRunState, ReadonlyArray<BackupRunState>> = {
  planned: ['preflight_passed', 'skipped_budget', 'failed', 'cancelled'],
  preflight_passed: ['running', 'failed', 'cancelled'],
  running: ['snapshot_created', 'failed', 'incomplete', 'cancelled'],
  snapshot_created: ['encrypted', 'failed', 'incomplete', 'cancelled'],
  encrypted: ['uploaded', 'failed', 'incomplete', 'cancelled'],
  uploaded: ['verification_pending', 'verified', 'failed', 'incomplete'],
  verification_pending: ['verified', 'failed', 'incomplete'],
  verified: ['verified'],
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

  if (!fs.existsSync(filePath)) {
    return {
      schemaVersion: '1.0.0',
      monthlyRequestsByMonth: {},
      runs: [],
      alerts: [],
      dedupeIndex: {},
    };
  }

  assertNoSymlinksAlongPath(filePath);
  const raw = fs.readFileSync(filePath, 'utf8');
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
    dedupeIndex: parsed.dedupeIndex ?? {},
  };
}

export function saveOperationalState(stateDir: string, state: ExtendedBackupOperationalState): void {
  const dir = path.resolve(stateDir);
  assertNoSymlinksAlongPath(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = getStateFilePath(dir);
  assertNoSymlinksAlongPath(filePath);

  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
  const fd = fs.openSync(tmp, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(state, null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

export function recordMonthlyRequests(
  state: ExtendedBackupOperationalState,
  requestsUsed: number,
  nowIso: string = new Date().toISOString()
): void {
  const monthKey = nowIso.slice(0, 7); // YYYY-MM UTC
  state.monthlyRequestsByMonth[monthKey] = (state.monthlyRequestsByMonth[monthKey] ?? 0) + Math.max(0, requestsUsed);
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
