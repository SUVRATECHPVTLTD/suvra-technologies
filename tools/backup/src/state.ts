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
import type { BackupStorageDestination } from './storageLocal';
import type {
  BackupConfig,
  BackupMode,
  BackupOperationalState,
  BackupRunRecord,
  BackupRunState,
  BillableProvider,
  ProviderRequestCounterMap,
  ReconciliationAntiRollbackState,
  RequestDispatchEvent,
  RuntimeEnvironment,
  SanitizedAlertEvent,
  StorageReservationEvent,
} from './types';

export const SINGLE_HOST_ANTI_REPLAY_LIMITATION =
  'Single-host local anti-replay storage (reconciliation-anti-replay.json + backup-state.json under OS file locking) prevents local crash replay, missing-receipt replay, single-file rollback, and concurrent same-host restore consumption, but does NOT provide distributed multi-host consensus or cross-host rollback resistance without shared external durable storage.';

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
  providerRequestsByMonth?: Record<string, ProviderRequestCounterMap>;
  simulatedRequestsByMonth?: Record<string, number>;
  requestDispatchEvents?: RequestDispatchEvent[];
  storageReservationEvents?: StorageReservationEvent[];
  legalHoldBackupIds?: string[];
  incidentHoldBackupIds?: string[];
  reconciliationSecurity?: ReconciliationAntiRollbackState;
}

export interface AntiReplayJournalDocument {
  schemaVersion: '1.0.0';
  authorityScope: 'single_host_local';
  limitationNotice: string;
  updatedAtUtc: string;
  reconciliationSecurity: ReconciliationAntiRollbackState;
  stateDigestSha256: string;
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

export function getAntiReplayFilePath(stateDir: string): string {
  return path.join(path.resolve(stateDir), 'reconciliation-anti-replay.json');
}

function defaultReconciliationSecurity(): ReconciliationAntiRollbackState {
  return {
    highestAcceptedRevisionByEnv: {},
    highestAcceptedRosterRevisionByEnv: {},
    consumedProductionLedgerIds: {},
  };
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => stableSortValue(v));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = stableSortValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function validateAndNormalizeReconciliationSecurity(
  raw: unknown,
  sourceLabel: string
): ReconciliationAntiRollbackState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_CORRUPT',
      `${sourceLabel} is missing valid reconciliationSecurity anti-rollback metadata.`
    );
  }
  const obj = raw as Record<string, unknown>;
  if (
    !obj.highestAcceptedRevisionByEnv ||
    typeof obj.highestAcceptedRevisionByEnv !== 'object' ||
    Array.isArray(obj.highestAcceptedRevisionByEnv) ||
    !obj.consumedProductionLedgerIds ||
    typeof obj.consumedProductionLedgerIds !== 'object' ||
    Array.isArray(obj.consumedProductionLedgerIds)
  ) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_CORRUPT',
      `${sourceLabel} contains malformed reconciliationSecurity structure.`
    );
  }

  const highestAcceptedRevisionByEnv: Partial<Record<RuntimeEnvironment, number>> = {};
  for (const [env, rev] of Object.entries(obj.highestAcceptedRevisionByEnv as Record<string, unknown>)) {
    if (
      (env !== 'local' && env !== 'staging' && env !== 'production') ||
      typeof rev !== 'number' ||
      !Number.isInteger(rev) ||
      rev < 0
    ) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_CORRUPT',
        `${sourceLabel} has invalid highestAcceptedRevisionByEnv entry for "${env}".`
      );
    }
    highestAcceptedRevisionByEnv[env] = rev;
  }

  const highestAcceptedRosterRevisionByEnv: Partial<Record<RuntimeEnvironment, number>> = {};
  if (obj.highestAcceptedRosterRevisionByEnv !== undefined) {
    if (
      !obj.highestAcceptedRosterRevisionByEnv ||
      typeof obj.highestAcceptedRosterRevisionByEnv !== 'object' ||
      Array.isArray(obj.highestAcceptedRosterRevisionByEnv)
    ) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_CORRUPT',
        `${sourceLabel} has malformed highestAcceptedRosterRevisionByEnv.`
      );
    }
    for (const [env, rev] of Object.entries(obj.highestAcceptedRosterRevisionByEnv as Record<string, unknown>)) {
      if (
        (env !== 'local' && env !== 'staging' && env !== 'production') ||
        typeof rev !== 'number' ||
        !Number.isInteger(rev) ||
        rev < 0
      ) {
        throw new OperationalStateError(
          'ANTI_REPLAY_STATE_CORRUPT',
          `${sourceLabel} has invalid highestAcceptedRosterRevisionByEnv entry for "${env}".`
        );
      }
      highestAcceptedRosterRevisionByEnv[env] = rev;
    }
  }

  const consumedProductionLedgerIds: ReconciliationAntiRollbackState['consumedProductionLedgerIds'] = {};
  for (const [ledgerId, entry] of Object.entries(
    obj.consumedProductionLedgerIds as Record<string, unknown>
  )) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_CORRUPT',
        `${sourceLabel} has malformed consumed ledger entry "${ledgerId}".`
      );
    }
    const e = entry as Record<string, unknown>;
    if (
      typeof e.consumedAtUtc !== 'string' ||
      typeof e.backupId !== 'string' ||
      (e.environment !== 'local' && e.environment !== 'staging' && e.environment !== 'production') ||
      typeof e.revision !== 'number' ||
      !Number.isInteger(e.revision) ||
      e.revision < 1
    ) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_CORRUPT',
        `${sourceLabel} consumed ledger entry "${ledgerId}" failed schema validation.`
      );
    }
    consumedProductionLedgerIds[ledgerId] = {
      consumedAtUtc: e.consumedAtUtc,
      backupId: e.backupId,
      environment: e.environment,
      revision: e.revision,
    };
  }

  return {
    highestAcceptedRevisionByEnv,
    highestAcceptedRosterRevisionByEnv,
    consumedProductionLedgerIds,
  };
}

function computeAntiReplayJournalDigest(doc: Omit<AntiReplayJournalDocument, 'stateDigestSha256'>): string {
  return crypto
    .createHash('sha256')
    .update(`suvra-anti-replay-v1|${JSON.stringify(stableSortValue(doc))}`, 'utf8')
    .digest('hex');
}

function assertAntiReplayConsistency(
  fromState: ReconciliationAntiRollbackState,
  fromJournal: ReconciliationAntiRollbackState
): void {
  const envs: RuntimeEnvironment[] = ['local', 'staging', 'production'];
  for (const env of envs) {
    const sRev = fromState.highestAcceptedRevisionByEnv[env] ?? 0;
    const jRev = fromJournal.highestAcceptedRevisionByEnv[env] ?? 0;
    if (sRev !== jRev) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_ROLLED_BACK',
        `Detected anti-replay ledger revision mismatch for ${env}: backup-state=${sRev}, journal=${jRev}. Refusing authorization.`
      );
    }

    const sRosterRev = fromState.highestAcceptedRosterRevisionByEnv?.[env] ?? 0;
    const jRosterRev = fromJournal.highestAcceptedRosterRevisionByEnv?.[env] ?? 0;
    if (sRosterRev !== jRosterRev) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_ROLLED_BACK',
        `Detected anti-replay roster revision mismatch for ${env}: backup-state=${sRosterRev}, journal=${jRosterRev}. Refusing authorization.`
      );
    }
  }

  const allLedgerIds = new Set([
    ...Object.keys(fromState.consumedProductionLedgerIds),
    ...Object.keys(fromJournal.consumedProductionLedgerIds),
  ]);
  for (const ledgerId of allLedgerIds) {
    const a = fromState.consumedProductionLedgerIds[ledgerId];
    const b = fromJournal.consumedProductionLedgerIds[ledgerId];
    if (
      !a ||
      !b ||
      a.consumedAtUtc !== b.consumedAtUtc ||
      a.backupId !== b.backupId ||
      a.environment !== b.environment ||
      a.revision !== b.revision
    ) {
      throw new OperationalStateError(
        'ANTI_REPLAY_STATE_ROLLED_BACK',
        `Detected anti-replay mismatch for consumed ledger "${ledgerId}" between backup-state and authoritative journal.`
      );
    }
  }
}

export function loadOperationalState(
  stateDir: string,
  options?: { failOnCorrupt?: boolean }
): ExtendedBackupOperationalState {
  const dir = path.resolve(stateDir);
  assertNoSymlinksAlongPath(dir);
  const filePath = getStateFilePath(dir);
  const antiReplayPath = getAntiReplayFilePath(dir);

  const st = lstatIfExists(filePath);
  const arStat = lstatIfExists(antiReplayPath);

  if (!st && !arStat) {
    return {
      schemaVersion: '1.0.0',
      monthlyRequestsByMonth: {},
      providerRequestsByMonth: {},
      simulatedRequestsByMonth: {},
      requestDispatchEvents: [],
      storageReservationEvents: [],
      legalHoldBackupIds: [],
      incidentHoldBackupIds: [],
      reconciliationSecurity: defaultReconciliationSecurity(),
      runs: [],
      alerts: [],
      dedupeIndex: {},
    };
  }

  if (st && !arStat) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_RESET_DETECTED',
      'Authoritative anti-replay journal (reconciliation-anti-replay.json) is missing while backup-state.json exists; refusing silent reset.'
    );
  }
  if (!st && arStat) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_RESET_DETECTED',
      'Operational state (backup-state.json) is missing while authoritative anti-replay journal exists; refusing silent state reset.'
    );
  }

  assertNoSymlinksAlongPath(filePath);
  assertNoSymlinksAlongPath(antiReplayPath);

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

  const stateRec = validateAndNormalizeReconciliationSecurity(
    parsed.reconciliationSecurity,
    'backup-state.json'
  );

  const rawJournal = readFileNoFollow(antiReplayPath, 4 * 1024 * 1024).toString('utf8');
  let journal: AntiReplayJournalDocument;
  try {
    journal = JSON.parse(rawJournal) as AntiReplayJournalDocument;
  } catch {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_CORRUPT',
      'Authoritative anti-replay journal JSON is corrupt.'
    );
  }

  if (
    !journal ||
    typeof journal !== 'object' ||
    journal.schemaVersion !== '1.0.0' ||
    journal.authorityScope !== 'single_host_local' ||
    typeof journal.updatedAtUtc !== 'string' ||
    typeof journal.stateDigestSha256 !== 'string'
  ) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_CORRUPT',
      'Authoritative anti-replay journal schema is invalid.'
    );
  }

  const journalRec = validateAndNormalizeReconciliationSecurity(
    journal.reconciliationSecurity,
    'reconciliation-anti-replay.json'
  );
  const expectedDigest = computeAntiReplayJournalDigest({
    schemaVersion: journal.schemaVersion,
    authorityScope: journal.authorityScope,
    limitationNotice: journal.limitationNotice,
    updatedAtUtc: journal.updatedAtUtc,
    reconciliationSecurity: journal.reconciliationSecurity,
  });
  if (journal.stateDigestSha256 !== expectedDigest) {
    throw new OperationalStateError(
      'ANTI_REPLAY_STATE_CORRUPT',
      'Authoritative anti-replay journal integrity digest verification failed.'
    );
  }

  assertAntiReplayConsistency(stateRec, journalRec);

  return {
    ...parsed,
    providerRequestsByMonth: parsed.providerRequestsByMonth ?? {},
    simulatedRequestsByMonth: parsed.simulatedRequestsByMonth ?? {},
    requestDispatchEvents: Array.isArray(parsed.requestDispatchEvents) ? parsed.requestDispatchEvents : [],
    storageReservationEvents: Array.isArray(parsed.storageReservationEvents) ? parsed.storageReservationEvents : [],
    legalHoldBackupIds: Array.isArray(parsed.legalHoldBackupIds) ? parsed.legalHoldBackupIds : [],
    incidentHoldBackupIds: Array.isArray(parsed.incidentHoldBackupIds) ? parsed.incidentHoldBackupIds : [],
    reconciliationSecurity: journalRec,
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

  const normalizedRec = validateAndNormalizeReconciliationSecurity(
    state.reconciliationSecurity ?? defaultReconciliationSecurity(),
    'state.reconciliationSecurity'
  );
  state.reconciliationSecurity = normalizedRec;
  state.providerRequestsByMonth = state.providerRequestsByMonth ?? {};

  const journalBody: Omit<AntiReplayJournalDocument, 'stateDigestSha256'> = {
    schemaVersion: '1.0.0',
    authorityScope: 'single_host_local',
    limitationNotice: SINGLE_HOST_ANTI_REPLAY_LIMITATION,
    updatedAtUtc: new Date().toISOString(),
    reconciliationSecurity: normalizedRec,
  };
  const journalDoc: AntiReplayJournalDocument = {
    ...journalBody,
    stateDigestSha256: computeAntiReplayJournalDigest(journalBody),
  };

  // Persist authoritative anti-replay journal FIRST so partial crash never rolls back replay state silently
  const antiReplayPath = getAntiReplayFilePath(dir);
  writeFileExclusiveOrAtomic(antiReplayPath, JSON.stringify(journalDoc, null, 2), 0o600);

  const filePath = getStateFilePath(dir);
  writeFileExclusiveOrAtomic(filePath, JSON.stringify(state, null, 2), 0o600);
}

const EVENT_RETENTION_CAP = 5_000;

export function recordMonthlyRequests(
  state: ExtendedBackupOperationalState,
  requestsUsed: number,
  nowIso: string = new Date().toISOString(),
  mode: BackupMode = 'local',
  provider?: BillableProvider
): void {
  if (!Number.isFinite(requestsUsed) || requestsUsed <= 0) return;
  const monthKey = nowIso.slice(0, 7); // YYYY-MM UTC
  const delta = Math.ceil(requestsUsed);
  state.monthlyRequestsByMonth[monthKey] = (state.monthlyRequestsByMonth[monthKey] ?? 0) + delta;
  if (provider) {
    state.providerRequestsByMonth = state.providerRequestsByMonth ?? {};
    state.providerRequestsByMonth[monthKey] = state.providerRequestsByMonth[monthKey] ?? {};
    state.providerRequestsByMonth[monthKey]![provider] =
      (state.providerRequestsByMonth[monthKey]![provider] ?? 0) + delta;
    state.requestDispatchEvents = state.requestDispatchEvents ?? [];
    state.requestDispatchEvents.push({
      timestampUtc: nowIso,
      provider,
      count: delta,
      mode,
    });
    if (state.requestDispatchEvents.length > EVENT_RETENTION_CAP) {
      state.requestDispatchEvents = state.requestDispatchEvents.slice(-EVENT_RETENTION_CAP);
    }
  }
  if (mode !== 'remote') {
    state.simulatedRequestsByMonth = state.simulatedRequestsByMonth ?? {};
    state.simulatedRequestsByMonth[monthKey] = (state.simulatedRequestsByMonth[monthKey] ?? 0) + delta;
  }
}

export function recordStorageReservationEvent(
  state: ExtendedBackupOperationalState,
  bytes: number,
  nowIso: string = new Date().toISOString(),
  provider: BillableProvider = 'oci'
): void {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  state.storageReservationEvents = state.storageReservationEvents ?? [];
  state.storageReservationEvents.push({
    timestampUtc: nowIso,
    provider,
    bytes: Math.ceil(bytes),
  });
  if (state.storageReservationEvents.length > EVENT_RETENTION_CAP) {
    state.storageReservationEvents = state.storageReservationEvents.slice(-EVENT_RETENTION_CAP);
  }
}

export function getRequestsDispatchedSince(
  state: ExtendedBackupOperationalState,
  sinceIsoUtc: string,
  upToIsoUtc?: string,
  provider?: BillableProvider
): number {
  const sinceMs = Date.parse(sinceIsoUtc);
  if (!Number.isFinite(sinceMs)) return 0;
  const upToMs = upToIsoUtc ? Date.parse(upToIsoUtc) : Number.POSITIVE_INFINITY;
  const events = state.requestDispatchEvents ?? [];
  let sum = 0;
  for (const ev of events) {
    if (provider && ev.provider !== provider) continue;
    const t = Date.parse(ev.timestampUtc);
    if (!Number.isFinite(t)) continue;
    if (t >= sinceMs && t <= upToMs && Number.isFinite(ev.count) && ev.count > 0) {
      sum += ev.count;
    }
  }
  return sum;
}

export function getStorageBytesReservedSince(
  state: ExtendedBackupOperationalState,
  sinceIsoUtc: string,
  upToIsoUtc?: string,
  provider?: BillableProvider
): number {
  const sinceMs = Date.parse(sinceIsoUtc);
  if (!Number.isFinite(sinceMs)) return 0;
  const upToMs = upToIsoUtc ? Date.parse(upToIsoUtc) : Number.POSITIVE_INFINITY;
  const events = state.storageReservationEvents ?? [];
  let sum = 0;
  for (const ev of events) {
    if (provider && ev.provider !== provider) continue;
    const t = Date.parse(ev.timestampUtc);
    if (!Number.isFinite(t)) continue;
    if (t >= sinceMs && t <= upToMs && Number.isFinite(ev.bytes) && ev.bytes > 0) {
      sum += ev.bytes;
    }
  }
  return sum;
}

export function getMonthlyRequestsUsed(
  state: ExtendedBackupOperationalState,
  nowIso: string = new Date().toISOString()
): number {
  const monthKey = nowIso.slice(0, 7);
  return state.monthlyRequestsByMonth[monthKey] ?? 0;
}

export function getProviderMonthlyRequestsUsed(
  state: ExtendedBackupOperationalState,
  provider: BillableProvider,
  nowIso: string = new Date().toISOString()
): number {
  const monthKey = nowIso.slice(0, 7);
  return state.providerRequestsByMonth?.[monthKey]?.[provider] ?? 0;
}

export interface ExecutionTimeRequestGuardContext {
  attemptIso: string;
  provider: BillableProvider;
  deltaRequests: number;
  projectedStateMonthlyRequests: number;
}

export interface ExecutionTimeStorageGuardContext {
  attemptIso: string;
  provider: BillableProvider;
  plannedUploadBytes: number;
}

export interface DurableRequestAccountant {
  reserveAndPersistBeforeDispatch: (provider: BillableProvider, count?: number) => void;
  reconcileAdditionalUninstrumented: (provider: BillableProvider, additionalCount: number) => void;
  assertStorageHeadroom: (provider: BillableProvider, plannedUploadBytes: number) => void;
  reserveStorageBytesBeforeUpload: (provider: BillableProvider, ciphertextBytes: number) => void;
  getRunRequestsUsed: () => number;
  getProviderRunRequestsUsed: (provider: BillableProvider) => number;
  getCurrentMonthRequests: () => number;
  assertBudgetHeadroom: (extraRequests?: number, provider?: BillableProvider) => void;
}

export function createDurableRequestAccountant(params: {
  config: BackupConfig;
  state: ExtendedBackupOperationalState;
  activeLock?: AcquiredLock;
  runRecord?: BackupRunRecord;
  nowUtcProvider?: () => string;
  executionTimeGuard?: (ctx: ExecutionTimeRequestGuardContext) => void;
  storageBudgetGuard?: (ctx: ExecutionTimeStorageGuardContext) => void;
}): DurableRequestAccountant {
  const { config, state, activeLock, runRecord, executionTimeGuard, storageBudgetGuard } = params;
  const nowProvider = params.nowUtcProvider ?? (() => new Date().toISOString());
  let totalForRun = 0;
  const byProvider: Partial<Record<BillableProvider, number>> = {};

  function assertBudgetHeadroom(extraRequests = 0, provider: BillableProvider = config.storageProvider === 'oci' ? 'oci' : 'local_sim'): void {
    const nowIso = nowProvider();
    const currentMonthTotal = getMonthlyRequestsUsed(state, nowIso);
    if (currentMonthTotal + extraRequests > config.maxMonthlyRequests) {
      throw new OperationalStateError(
        'MONTHLY_REQUEST_BUDGET_EXCEEDED',
        `Execution halted before dispatch: monthly request count (${currentMonthTotal} + ${extraRequests}) exceeds ceiling (${config.maxMonthlyRequests}).`
      );
    }
    executionTimeGuard?.({
      attemptIso: nowIso,
      provider,
      deltaRequests: extraRequests,
      projectedStateMonthlyRequests: currentMonthTotal + extraRequests,
    });
  }

  function reserveAndPersistBeforeDispatch(provider: BillableProvider, count = 1): void {
    if (!Number.isFinite(count) || count <= 0) return;
    const delta = Math.ceil(count);
    activeLock?.verifyOwnership();

    const attemptIso = nowProvider();
    const currentMonthTotal = getMonthlyRequestsUsed(state, attemptIso);
    if (currentMonthTotal + delta > config.maxMonthlyRequests) {
      throw new OperationalStateError(
        'MONTHLY_REQUEST_BUDGET_EXCEEDED',
        `Execution halted before dispatch: monthly request count (${currentMonthTotal} + ${delta}) exceeds ceiling (${config.maxMonthlyRequests}).`
      );
    }

    executionTimeGuard?.({
      attemptIso,
      provider,
      deltaRequests: delta,
      projectedStateMonthlyRequests: currentMonthTotal + delta,
    });

    recordMonthlyRequests(state, delta, attemptIso, config.mode, provider);
    totalForRun += delta;
    byProvider[provider] = (byProvider[provider] ?? 0) + delta;

    if (runRecord) {
      runRecord.apiRequestsUsed += delta;
      runRecord.updatedAt = attemptIso;
      upsertRunRecord(state, { ...runRecord });
    }

    saveOperationalState(config.stateDir, state, activeLock);
  }

  function reconcileAdditionalUninstrumented(provider: BillableProvider, additionalCount: number): void {
    if (!Number.isFinite(additionalCount) || additionalCount <= 0) return;
    const delta = Math.ceil(additionalCount);
    activeLock?.verifyOwnership();
    const attemptIso = nowProvider();
    recordMonthlyRequests(state, delta, attemptIso, config.mode, provider);
    totalForRun += delta;
    byProvider[provider] = (byProvider[provider] ?? 0) + delta;
    if (runRecord) {
      runRecord.apiRequestsUsed += delta;
      runRecord.updatedAt = attemptIso;
      upsertRunRecord(state, { ...runRecord });
    }
    saveOperationalState(config.stateDir, state, activeLock);
  }

  function assertStorageHeadroom(provider: BillableProvider, plannedUploadBytes: number): void {
    activeLock?.verifyOwnership();
    const attemptIso = nowProvider();
    storageBudgetGuard?.({
      attemptIso,
      provider,
      plannedUploadBytes,
    });
  }

  function reserveStorageBytesBeforeUpload(provider: BillableProvider, ciphertextBytes: number): void {
    if (!Number.isFinite(ciphertextBytes) || ciphertextBytes <= 0) return;
    activeLock?.verifyOwnership();
    const attemptIso = nowProvider();
    storageBudgetGuard?.({
      attemptIso,
      provider,
      plannedUploadBytes: ciphertextBytes,
    });
    recordStorageReservationEvent(state, ciphertextBytes, attemptIso, provider);
    saveOperationalState(config.stateDir, state, activeLock);
  }

  return {
    reserveAndPersistBeforeDispatch,
    reconcileAdditionalUninstrumented,
    assertStorageHeadroom,
    reserveStorageBytesBeforeUpload,
    getRunRequestsUsed: () => totalForRun,
    getProviderRunRequestsUsed: (provider) => byProvider[provider] ?? 0,
    getCurrentMonthRequests: () => getMonthlyRequestsUsed(state, nowProvider()),
    assertBudgetHeadroom,
  };
}

export interface HookableStorageDestination extends BackupStorageDestination {
  attachPreDispatchAccounting?: (hook: () => void) => () => void;
}

export function wrapDestinationWithDurableAccounting(params: {
  destination: HookableStorageDestination;
  accountant: DurableRequestAccountant;
  provider?: BillableProvider;
}): { destination: BackupStorageDestination; detach: () => void } {
  const { destination, accountant } = params;
  const provider: BillableProvider =
    params.provider ?? (destination.provider === 'oci' ? 'oci' : 'local_sim');

  // If the destination supports per-HTTP-attempt hooks (e.g. OCI S3 client with retries & pagination),
  // attach directly so every HTTP fetch—including pagination pages, retries, and failures—is persisted before dispatch without double-counting.
  if (typeof destination.attachPreDispatchAccounting === 'function') {
    const detach = destination.attachPreDispatchAccounting(() => {
      accountant.reserveAndPersistBeforeDispatch(provider, 1);
    });
    return { destination, detach };
  }

  async function runAccounted<T extends { requestsUsed?: number }>(
    fn: () => Promise<T>
  ): Promise<T> {
    const before = accountant.getRunRequestsUsed();
    accountant.reserveAndPersistBeforeDispatch(provider, 1);
    const res = await fn();
    const reported = res.requestsUsed ?? 1;
    const observedDelta = accountant.getRunRequestsUsed() - before;
    if (reported > observedDelta) {
      accountant.reconcileAdditionalUninstrumented(provider, reported - observedDelta);
    }
    return res;
  }

  const wrapped: BackupStorageDestination = {
    provider: destination.provider,
    vaultLabel: destination.vaultLabel,
    putObject: (key, data) => runAccounted(() => destination.putObject(key, data)),
    getObject: (key) => runAccounted(() => destination.getObject(key)),
    ...(destination.putObjectFromFile
      ? {
          putObjectFromFile: (key, filePath, signal) =>
            runAccounted(() => destination.putObjectFromFile!(key, filePath, signal)),
        }
      : {}),
    ...(destination.getObjectToFile
      ? {
          getObjectToFile: (key, outPath, options) =>
            runAccounted(() => destination.getObjectToFile!(key, outPath, options)),
        }
      : {}),
    headObject: (key) => runAccounted(() => destination.headObject(key)),
    deleteObject: (key) => runAccounted(() => destination.deleteObject(key)),
    listObjects: (prefix) => runAccounted(() => destination.listObjects(prefix)),
    getTotalUsageBytes: () => runAccounted(() => destination.getTotalUsageBytes()),
  };

  return {
    destination: wrapped,
    detach: () => {},
  };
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

export function recordConsumedReconciliationLedger(params: {
  state: ExtendedBackupOperationalState;
  environment: RuntimeEnvironment;
  ledgerId: string;
  ledgerRevision: number;
  rosterRevision?: number;
  backupId: string;
  consumedAtUtc: string;
}): void {
  params.state.reconciliationSecurity = params.state.reconciliationSecurity ?? defaultReconciliationSecurity();
  const currentMax = params.state.reconciliationSecurity.highestAcceptedRevisionByEnv[params.environment] ?? 0;
  if (params.ledgerRevision > currentMax) {
    params.state.reconciliationSecurity.highestAcceptedRevisionByEnv[params.environment] = params.ledgerRevision;
  }
  if (params.rosterRevision !== undefined) {
    params.state.reconciliationSecurity.highestAcceptedRosterRevisionByEnv =
      params.state.reconciliationSecurity.highestAcceptedRosterRevisionByEnv ?? {};
    const prevRosterMax =
      params.state.reconciliationSecurity.highestAcceptedRosterRevisionByEnv[params.environment] ?? 0;
    if (params.rosterRevision > prevRosterMax) {
      params.state.reconciliationSecurity.highestAcceptedRosterRevisionByEnv[params.environment] =
        params.rosterRevision;
    }
  }
  params.state.reconciliationSecurity.consumedProductionLedgerIds[params.ledgerId] = {
    consumedAtUtc: params.consumedAtUtc,
    backupId: params.backupId,
    environment: params.environment,
    revision: params.ledgerRevision,
  };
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
