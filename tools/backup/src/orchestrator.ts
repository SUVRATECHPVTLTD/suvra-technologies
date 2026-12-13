import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import {
  checkPreNetworkBudgetGate,
  createExecutionTimeCostGuards,
  evaluateCostPreflight,
  type PreflightDecision,
} from './costPreflight';
import {
  decryptArtifact,
  decryptFileStreaming,
  encryptArtifact,
  encryptFileStreaming,
  sha256FileStreaming,
  sha256Hex,
} from './crypto';
import { exportRemoteD1Database } from './d1RemoteExport';
import { createConsistentLocalD1Snapshot, locateLocalD1SqliteFile, type D1SnapshotResult } from './d1Snapshot';
import type { KeyManager, ResolvedAuthorizationKey } from './keyManager';
import { acquireExclusiveLock } from './locking';
import type { BackupLogger } from './logger';
import {
  computeManifestSha256,
  signManifestDocument,
  verifyManifestSignature,
  type EncryptedInventoryPayload,
} from './manifest';
import {
  createPrivateStagingDir,
  lstatIfExists,
  readFileNoFollow,
  writeFileExclusiveOrAtomic,
  zeroAndRemoveDir,
} from './pathSafety';
import { scanLocalR2Sources, scanRemoteS3R2Sources, type R2InventoryScanResult } from './r2Source';
import {
  assertValidRunTransition,
  computeKeyedDedupeFingerprint,
  createDurableRequestAccountant,
  loadOperationalState,
  saveOperationalState,
  upsertRunRecord,
  wrapDestinationWithDurableAccounting,
  type DedupeEntry,
  type DurableRequestAccountant,
  type ExtendedBackupOperationalState,
  type HookableStorageDestination,
} from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type {
  BackupConfig,
  BackupManifest,
  BackupRunRecord,
  EncryptedBlobRef,
  RemoteProviderUsageEvidence,
  RuntimeEnvironment,
  SensitiveR2Entry,
  SignedManifestDocument,
  SignedRemoteProviderUsageEvidence,
} from './types';

export interface RunBackupOptions {
  config: BackupConfig;
  keyManager: KeyManager;
  logger: BackupLogger;
  repoMigrationsDir?: string;
  persistToDir?: string;
  d1SqlitePath?: string;
  fixtureR2Dir?: string;
  destinationOverride?: BackupStorageDestination;
  fetchImpl?: typeof fetch;
  remoteD1ApiBaseUrl?: string;
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  sourceGitCommit?: string;
  lockTtlMs?: number;
  nowIso?: string;
  nowUtcProvider?: () => string;
  simulateInterruptAfterStage?: 'snapshot_created' | 'encrypted' | 'uploaded';
}

export interface RunBackupOutcome {
  run: BackupRunRecord;
  manifest?: BackupManifest;
  preflight?: PreflightDecision;
  recoveredStaleLock: boolean;
}

class BackupPipelineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupPipelineError';
    this.code = code;
  }
}

async function runWithBoundedConcurrencyAbortable<T, R>(
  items: T[],
  limit: number,
  parentSignal: AbortSignal | undefined,
  fn: (item: T, signal: AbortSignal) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const batchAbort = new AbortController();
  const onParentAbort = () => batchAbort.abort(parentSignal?.reason ?? new Error('Run aborted'));
  if (parentSignal) {
    if (parentSignal.aborted) {
      batchAbort.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  let nextIdx = 0;
  let firstError: unknown = null;

  async function worker(): Promise<void> {
    while (true) {
      if (batchAbort.signal.aborted || firstError !== null) {
        return;
      }
      const idx = nextIdx++;
      if (idx >= items.length) {
        return;
      }
      try {
        results[idx] = await fn(items[idx]!, batchAbort.signal);
      } catch (err) {
        if (firstError === null) {
          firstError = err;
          batchAbort.abort(err);
        }
        return;
      }
    }
  }

  try {
    const workerCount = Math.min(limit, Math.max(1, items.length));
    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.allSettled(workers);
    if (firstError !== null) {
      throw firstError;
    }
    return results;
  } finally {
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function uploadBlobToDestination(
  destination: BackupStorageDestination,
  key: string,
  filePath: string,
  signal: AbortSignal
): Promise<{ requestsUsed: number; byteSize: number }> {
  if (destination.putObjectFromFile) {
    return destination.putObjectFromFile(key, filePath, signal);
  }
  const bytes = readFileNoFollow(filePath);
  return destination.putObject(key, bytes);
}

async function fetchBlobToStagingFile(params: {
  destination: BackupStorageDestination;
  key: string;
  outPath: string;
  maxBytes: number;
  signal?: AbortSignal;
}): Promise<{ requestsUsed: number; byteSize: number; sha256: string }> {
  if (params.destination.getObjectToFile) {
    return params.destination.getObjectToFile(params.key, params.outPath, {
      maxBytes: params.maxBytes,
      ...(params.signal ? { signal: params.signal } : {}),
    });
  }
  const res = await params.destination.getObject(params.key);
  if (res.data.length > params.maxBytes) {
    throw new BackupPipelineError(
      'MAX_RUN_BYTES_EXCEEDED',
      `Fetched object "${params.key}" (${res.data.length} B) exceeds BACKUP_MAX_RUN_BYTES (${params.maxBytes} B).`
    );
  }
  writeFileExclusiveOrAtomic(params.outPath, res.data, 0o600);
  return {
    requestsUsed: res.requestsUsed,
    byteSize: res.data.length,
    sha256: sha256Hex(res.data),
  };
}

export async function runBackupPipeline(options: RunBackupOptions): Promise<RunBackupOutcome> {
  const { config, keyManager, logger } = options;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const compactTs = nowIso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const shortId = crypto.randomBytes(4).toString('hex');
  const runId = `run-${compactTs}-${shortId}`;
  const backupId = `bkp-${compactTs}-${shortId}`;
  const repoMigrationsDir = path.resolve(
    options.repoMigrationsDir ?? path.join(process.cwd(), 'workers/suvra-api/migrations')
  );

  const lock = acquireExclusiveLock({
    stateDir: config.stateDir,
    runId,
    operation: 'backup',
    ...(options.lockTtlMs !== undefined ? { ttlMs: options.lockTtlMs } : {}),
  });

  const runAbort = new AbortController();
  const runTimeoutMs = config.runTimeoutMs ?? 600_000;
  const runTimer = setTimeout(() => {
    runAbort.abort(new BackupPipelineError('RUN_TIMEOUT_EXCEEDED', `Backup run exceeded timeout (${runTimeoutMs} ms).`));
  }, runTimeoutMs);
  runTimer.unref();

  let stagingDir: string | null = null;
  let state: ExtendedBackupOperationalState | null = null;
  let accountant: DurableRequestAccountant | null = null;
  let detachAccounting: (() => void) | undefined;
  const nowProvider = () => options.nowUtcProvider?.() ?? options.nowIso ?? new Date().toISOString();

  const runRecord: BackupRunRecord = {
    runId,
    backupId,
    mode: config.mode,
    storageProvider: config.storageProvider,
    state: 'planned',
    assuranceLevel: 'none',
    startedAt: nowIso,
    updatedAt: nowIso,
    totalCiphertextBytes: 0,
    reusedCiphertextBytes: 0,
    apiRequestsUsed: 0,
    warnings: [],
    referencedVaultKeys: [],
  };

  function transition(nextState: BackupRunRecord['state']) {
    assertValidRunTransition(runRecord.state, nextState);
    runRecord.state = nextState;
    runRecord.updatedAt = new Date().toISOString();
    if (state) {
      upsertRunRecord(state, { ...runRecord });
      saveOperationalState(config.stateDir, state, lock);
    }
  }

  try {
    stagingDir = createPrivateStagingDir('suvra-b09-backup-');
    fs.mkdirSync(path.join(stagingDir, 'enc'), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(stagingDir, 'verify'), { recursive: true, mode: 0o700 });

    state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
    let localVaultBaselineBytes = 0;
    const guards = createExecutionTimeCostGuards({
      config,
      state,
      operation: 'backup',
      ...(options.remoteProviderUsageEvidence
        ? { remoteProviderUsageEvidence: options.remoteProviderUsageEvidence }
        : {}),
      ...(options.resolveUsageAuthKey ? { resolveUsageAuthKey: options.resolveUsageAuthKey } : {}),
      ...(options.expectedUsageEnvironment
        ? { expectedUsageEnvironment: options.expectedUsageEnvironment }
        : {}),
      ...(options.requireProviderEvidence !== undefined
        ? { requireProviderEvidence: options.requireProviderEvidence }
        : {}),
      localVaultBaselineBytes,
    });
    accountant = createDurableRequestAccountant({
      config,
      state,
      activeLock: lock,
      runRecord,
      nowUtcProvider: nowProvider,
      executionTimeGuard: guards.executionTimeGuard,
      storageBudgetGuard: guards.storageBudgetGuard,
    });

    const rawDestination: HookableStorageDestination =
      options.destinationOverride ??
      (config.storageProvider === 'oci'
        ? createOciObjectStorageDestination({
            config,
            logger,
            signal: runAbort.signal,
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          })
        : createLocalVaultDestination(config.localVaultDir));
    const accountedDest = wrapDestinationWithDurableAccounting({
      destination: rawDestination,
      accountant,
    });
    detachAccounting = accountedDest.detach;
    const destination = accountedDest.destination;

    if (lock.recoveredStaleLock) {
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'warning',
        eventType: 'LOCK_RECOVERED',
        runId,
        backupId,
        message: 'Recovered expired stale backup lock prior to starting run.',
      });
    }

    upsertRunRecord(state, { ...runRecord });
    saveOperationalState(config.stateDir, state, lock);

    // Pre-network budget & remote provider authorization gate BEFORE any D1/R2/OCI calls
    const preNetGate = checkPreNetworkBudgetGate({
      config,
      state,
      estimatedInitialDiscoveryRequests: 3,
      ...(options.remoteProviderUsageEvidence
        ? { remoteProviderUsageEvidence: options.remoteProviderUsageEvidence }
        : {}),
      ...(options.resolveUsageAuthKey ? { resolveUsageAuthKey: options.resolveUsageAuthKey } : {}),
      ...(options.expectedUsageEnvironment
        ? { expectedUsageEnvironment: options.expectedUsageEnvironment }
        : {}),
      ...(options.requireProviderEvidence !== undefined
        ? { requireProviderEvidence: options.requireProviderEvidence }
        : {}),
      operation: 'backup',
      nowIso: nowProvider(),
    });
    if (!preNetGate.allowed) {
      transition('skipped_budget');
      runRecord.errorCode = preNetGate.reasonCode ?? 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED';
      runRecord.errorMessage = preNetGate.reasonMessage ?? 'Pre-network gate rejected backup run.';
      upsertRunRecord(state, { ...runRecord });
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'warning',
        eventType: 'BACKUP_SKIPPED_BUDGET',
        runId,
        backupId,
        message: runRecord.errorMessage,
      });
      saveOperationalState(config.stateDir, state, lock);
      const syntheticDecision: PreflightDecision = {
        allowed: false,
        reasonCode: runRecord.errorCode,
        reasonMessage: runRecord.errorMessage,
        storageUsageSource: config.mode === 'remote' || config.storageProvider === 'oci' ? 'remote_unverified' : 'local_vault',
        currentStorageBytes: 0,
        projectedStorageBytes: 0,
        postCaptureReservedBytes: 0,
        maxStorageBytes: config.maxStorageBytes,
        storageUtilizationRatio: 0,
        warning70Triggered: false,
        critical90Triggered: false,
        currentMonthlyRequests: preNetGate.currentMonthlyRequests,
        projectedMonthlyRequests: preNetGate.currentMonthlyRequests + 3,
        postCaptureReservedRequests: 0,
        maxMonthlyRequests: config.maxMonthlyRequests,
        estimatedRunBytes: 0,
        maxRunBytes: config.maxRunBytes,
        estimatedObjectCount: 0,
        maxObjectsPerRun: config.maxObjectsPerRun,
      };
      return { run: runRecord, preflight: syntheticDecision, recoveredStaleLock: lock.recoveredStaleLock };
    }

    const activeKey = keyManager.getActiveKey(config.encryptionKeyId);

    if (state.runs.some((r) => r.backupId === backupId && r.state === 'verified')) {
      throw new BackupPipelineError(
        'IMMUTABLE_BACKUP_ID',
        `Backup ID "${backupId}" is already verified and immutable.`
      );
    }

    // Acquire D1 snapshot
    let d1Snap: D1SnapshotResult;
    if (config.mode === 'local') {
      const sqliteSource = locateLocalD1SqliteFile({
        ...(options.persistToDir ? { persistToDir: options.persistToDir } : {}),
        ...(options.d1SqlitePath ? { sqliteFilePath: options.d1SqlitePath } : {}),
      });
      d1Snap = createConsistentLocalD1Snapshot({
        sourceSqlitePath: sqliteSource,
        stagingDir,
        repoMigrationsDir,
        maxRunBytes: config.maxRunBytes,
      });
    } else {
      d1Snap = await exportRemoteD1Database({
        config,
        stagingDir,
        repoMigrationsDir,
        logger,
        signal: runAbort.signal,
        onRequestAttempt: () => accountant!.reserveAndPersistBeforeDispatch('cloudflare_d1', 1),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.remoteD1ApiBaseUrl ? { apiBaseUrl: options.remoteD1ApiBaseUrl } : {}),
      });
    }

    // Scan R2 source inventory
    let r2Scan: R2InventoryScanResult;
    if (config.mode === 'local') {
      r2Scan = await scanLocalR2Sources({
        ...(options.persistToDir ? { persistToDir: options.persistToDir } : {}),
        ...(options.fixtureR2Dir ? { fixtureR2Dir: options.fixtureR2Dir } : {}),
        mediaAssets: d1Snap.mediaAssets,
        maxObjectsPerRun: config.maxObjectsPerRun,
        maxRunBytes: config.maxRunBytes,
      });
    } else {
      const r2Buckets: Array<{ scope: 'public_cms' | 'private_attachments'; bucketName: string }> = [];
      if (config.r2PublicBucket) {
        r2Buckets.push({ scope: 'public_cms', bucketName: config.r2PublicBucket });
      }
      if (config.r2PrivateBucket) {
        r2Buckets.push({ scope: 'private_attachments', bucketName: config.r2PrivateBucket });
      }
      r2Scan = await scanRemoteS3R2Sources({
        endpoint: config.r2S3Endpoint ?? 'https://0000000000000000.r2.cloudflarestorage.com',
        buckets: r2Buckets,
        accessKeyId: config.r2AccessKeyId ?? '',
        secretAccessKey: config.r2SecretAccessKey ?? '',
        mediaAssets: d1Snap.mediaAssets,
        maxObjectsPerRun: config.maxObjectsPerRun,
        maxRunBytes: config.maxRunBytes,
        allowSimulationLoopback: config.mode === 'simulation',
        stagingDir,
        requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
        signal: runAbort.signal,
        onRequestAttempt: () => accountant!.reserveAndPersistBeforeDispatch('cloudflare_r2', 1),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
    }

    const vaultUsage = await destination.getTotalUsageBytes();
    localVaultBaselineBytes = vaultUsage.totalBytes;

    // Identify dedupe candidate hits and include full integrity-check reads in cost preflight!
    const dedupeCandidates = new Map<string, { fp: string; hit: DedupeEntry }>();
    const candidateManifestBackups = new Set<string>();
    let estimatedNewMediaBytes = 0;
    let worstCaseAllMediaBytes = 0;
    let estimatedNewUploads = 3; // d1 snapshot + inventory + manifest
    let estimatedVerificationReads = 3; // post-upload manifest + d1 + inventory verify reads

    for (const obj of r2Scan.objects) {
      worstCaseAllMediaBytes += obj.byteSize + 256;
      const fp = computeKeyedDedupeFingerprint({
        manifestMacKey: activeKey.manifestMacKey,
        scope: obj.scope,
        plaintextSha256: obj.sha256,
        plaintextBytes: obj.byteSize,
        keyId: activeKey.keyId,
      });
      const hit = state.dedupeIndex[fp];
      if (hit && hit.scope === obj.scope && hit.keyId === activeKey.keyId && hit.plaintextBytes === obj.byteSize) {
        dedupeCandidates.set(`${obj.scope}:${obj.objectKey}`, { fp, hit });
        candidateManifestBackups.add(hit.verifiedBackupId);
        estimatedVerificationReads += 2; // dedupe reuse content check + post-upload verification read
      } else {
        estimatedNewMediaBytes += obj.byteSize + 256;
        estimatedNewUploads += 1;
        estimatedVerificationReads += 1;
      }
    }
    estimatedVerificationReads += candidateManifestBackups.size;

    const preflight = evaluateCostPreflight({
      config,
      state,
      currentVaultBytes: vaultUsage.totalBytes,
      estimate: {
        estimatedNewUploadBytes: d1Snap.snapshotByteSize + estimatedNewMediaBytes + 16_384,
        worstCaseNoDedupeUploadBytes: d1Snap.snapshotByteSize + worstCaseAllMediaBytes + 16_384,
        estimatedObjectCount: r2Scan.objects.length + 3,
        estimatedApiRequests: estimatedNewUploads + estimatedVerificationReads,
      },
      ...(options.remoteProviderUsageEvidence
        ? { remoteProviderUsageEvidence: options.remoteProviderUsageEvidence }
        : {}),
      ...(options.resolveUsageAuthKey ? { resolveUsageAuthKey: options.resolveUsageAuthKey } : {}),
      ...(options.expectedUsageEnvironment
        ? { expectedUsageEnvironment: options.expectedUsageEnvironment }
        : {}),
      ...(options.requireProviderEvidence !== undefined
        ? { requireProviderEvidence: options.requireProviderEvidence }
        : {}),
      operation: 'backup',
      nowIso: nowProvider(),
    });

    if (preflight.critical90Triggered) {
      runRecord.warnings.push('Storage utilization >= 90% critical threshold.');
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'critical',
        eventType: 'STORAGE_CRITICAL_90',
        runId,
        backupId,
        message: 'Projected backup vault usage reached >= 90% critical ceiling threshold.',
        metadata: {
          projectedBytes: preflight.projectedStorageBytes,
          ceilingBytes: preflight.maxStorageBytes,
        },
      });
    } else if (preflight.warning70Triggered) {
      runRecord.warnings.push('Storage utilization >= 70% warning threshold.');
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'warning',
        eventType: 'STORAGE_WARNING_70',
        runId,
        backupId,
        message: 'Projected backup vault usage reached >= 70% warning threshold.',
        metadata: {
          projectedBytes: preflight.projectedStorageBytes,
          ceilingBytes: preflight.maxStorageBytes,
        },
      });
    }

    if (!preflight.allowed) {
      transition('skipped_budget');
      runRecord.errorCode = preflight.reasonCode ?? 'BUDGET_EXCEEDED';
      runRecord.errorMessage = preflight.reasonMessage ?? 'Backup skipped by cost preflight.';
      upsertRunRecord(state, { ...runRecord });
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'warning',
        eventType: 'BACKUP_SKIPPED_BUDGET',
        runId,
        backupId,
        message: runRecord.errorMessage,
      });
      saveOperationalState(config.stateDir, state, lock);
      return { run: runRecord, preflight, recoveredStaleLock: lock.recoveredStaleLock };
    }

    transition('preflight_passed');
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: 'info',
      eventType: 'BACKUP_STARTED',
      runId,
      backupId,
      message: `Started encrypted backup ${backupId} in ${config.mode} mode.`,
    });
    transition('running');

    if (r2Scan.consistencyStatus === 'inconsistent') {
      runRecord.warnings.push(`D1-R2 consistency issues detected: ${r2Scan.consistencyIssues.length}.`);
    }

    transition('snapshot_created');
    if (options.simulateInterruptAfterStage === 'snapshot_created') {
      throw new BackupPipelineError('SIMULATED_INTERRUPTION_AFTER_SNAPSHOT', 'SIMULATED_INTERRUPTION_AFTER_SNAPSHOT');
    }

    // Stream-encrypt D1 snapshot
    const d1OpaqueId = `d1-${crypto.randomUUID()}`;
    const d1VaultKey = `objects/d1/${d1OpaqueId}.enc`;
    const d1EncPath = path.join(stagingDir, 'enc', `${d1OpaqueId}.enc`);
    const d1Encrypted = await encryptFileStreaming({
      inputPath: d1Snap.snapshotSqlitePath,
      outputPath: d1EncPath,
      stagingDir,
      artifactId: d1OpaqueId,
      scope: 'd1',
      key: activeKey,
      compress: true,
      maxInputBytes: config.maxRunBytes,
      signal: runAbort.signal,
    });

    const d1Ref: EncryptedBlobRef = {
      opaqueId: d1OpaqueId,
      vaultKey: d1VaultKey,
      keyId: activeKey.keyId,
      algorithm: 'aes-256-gcm',
      envelopeVersion: d1Encrypted.envelopeVersion,
      compression: d1Encrypted.compression,
      chunkSizeBytes: d1Encrypted.chunkSizeBytes,
      chunkCount: d1Encrypted.chunkCount,
      plaintextBytes: d1Encrypted.plaintextBytes,
      ciphertextBytes: d1Encrypted.ciphertextBytes,
      plaintextSha256: d1Encrypted.plaintextSha256,
      ciphertextSha256: d1Encrypted.ciphertextSha256,
    };

    const pendingUploads: Array<{ key: string; filePath: string }> = [
      { key: d1VaultKey, filePath: d1EncPath },
    ];
    const sensitiveInventoryEntries: SensitiveR2Entry[] = [];
    const verifiedManifestCache = new Map<string, { manifest: BackupManifest; manifestSha256: string }>();

    let dedupeReusedCount = 0;
    let dedupeSavedBytes = 0;
    let totalUploadedCiphertextBytes = d1Encrypted.ciphertextBytes;
    const newDedupeEntries: Array<{
      fp: string;
      scope: 'public_cms' | 'private_attachments';
      ref: EncryptedBlobRef;
    }> = [];

    for (const obj of r2Scan.objects) {
      lock.verifyOwnership();
      if (runAbort.signal.aborted) {
        throw runAbort.signal.reason ?? new BackupPipelineError('RUN_ABORTED', 'Backup run aborted.');
      }

      const candidate = dedupeCandidates.get(`${obj.scope}:${obj.objectKey}`);
      let reusedRef: EncryptedBlobRef | null = null;

      if (candidate) {
        const { fp, hit } = candidate;
        const sourceRun = state.runs.find(
          (r) => r.backupId === hit.verifiedBackupId && r.state === 'verified'
        );

        let reuseValid = Boolean(sourceRun);
        let verifiedPriorManifest = verifiedManifestCache.get(hit.verifiedBackupId);

        if (reuseValid && !verifiedPriorManifest) {
          try {
            const mKey = sourceRun!.manifestVaultKey ?? `manifests/${hit.verifiedBackupId}.manifest.json`;
            const mRes = await destination.getObject(mKey);
            const parsedDoc = JSON.parse(mRes.data.toString('utf8')) as SignedManifestDocument;
            const authManifest = verifyManifestSignature(parsedDoc, (kId) => keyManager.getKeyById(kId));
            const authSha = computeManifestSha256(parsedDoc);
            if (hit.verifiedManifestSha256 && authSha !== hit.verifiedManifestSha256) {
              reuseValid = false;
            } else {
              verifiedPriorManifest = { manifest: authManifest, manifestSha256: authSha };
              verifiedManifestCache.set(hit.verifiedBackupId, verifiedPriorManifest);
            }
          } catch {
            reuseValid = false;
          }
        }

        if (reuseValid && verifiedPriorManifest) {
          const manifestEntry = verifiedPriorManifest.manifest.r2.vaultArtifactIndex.find(
            (idx) =>
              idx.vaultKey === hit.vaultKey &&
              idx.opaqueId === hit.opaqueId &&
              idx.scope === obj.scope &&
              idx.keyId === hit.keyId &&
              idx.ciphertextSha256 === hit.ciphertextSha256 &&
              idx.ciphertextBytes === hit.ciphertextBytes
          );
          if (!manifestEntry) {
            reuseValid = false;
          }
        }

        // Authenticate actual stored blob content (never trust HEAD size alone!)
        if (reuseValid) {
          const checkEncPath = path.join(stagingDir, 'verify', `dedupe-${crypto.randomUUID()}.enc`);
          const checkPlainPath = path.join(stagingDir, 'verify', `dedupe-${crypto.randomUUID()}.plain`);
          try {
            const dl = await fetchBlobToStagingFile({
              destination,
              key: hit.vaultKey,
              outPath: checkEncPath,
              maxBytes: config.maxRunBytes,
              signal: runAbort.signal,
            });
            if (dl.sha256 !== hit.ciphertextSha256 || dl.byteSize !== hit.ciphertextBytes) {
              reuseValid = false;
            } else {
              const dec = await decryptFileStreaming({
                inputPath: checkEncPath,
                outputPath: checkPlainPath,
                expectedArtifactId: hit.opaqueId,
                expectedScope: obj.scope,
                resolveKey: (kId) => keyManager.getKeyById(kId),
                maxOutputBytes: config.maxRunBytes,
                signal: runAbort.signal,
              });
              if (dec.plaintextSha256 !== obj.sha256) {
                reuseValid = false;
              } else {
                reusedRef = {
                  opaqueId: hit.opaqueId,
                  vaultKey: hit.vaultKey,
                  keyId: hit.keyId,
                  algorithm: 'aes-256-gcm',
                  envelopeVersion: dec.envelopeVersion,
                  compression: dec.compression,
                  chunkSizeBytes: 1024 * 1024,
                  chunkCount: dec.chunkCount,
                  plaintextBytes: hit.plaintextBytes,
                  ciphertextBytes: hit.ciphertextBytes,
                  plaintextSha256: obj.sha256,
                  ciphertextSha256: hit.ciphertextSha256,
                  reusedFromBackupId: hit.verifiedBackupId,
                };
              }
            }
          } catch {
            reuseValid = false;
          } finally {
            for (const p of [checkEncPath, checkPlainPath]) {
              const st = lstatIfExists(p);
              if (st && st.isFile() && !st.isSymbolicLink()) {
                try {
                  fs.unlinkSync(p);
                } catch {
                  // Ignore temp cleanup
                }
              }
            }
          }
        }

        if (!reuseValid) {
          delete state.dedupeIndex[fp];
          runRecord.warnings.push(
            `Corrupt or unverified dedupe reference ${hit.opaqueId} invalidated and repaired via new immutable upload.`
          );
          emitSanitizedAlert({
            stateDir: config.stateDir,
            state,
            severity: 'warning',
            eventType: 'BACKUP_VERIFY_FAILED',
            runId,
            backupId,
            message: `Corrupt or untrusted dedupe artifact ${hit.opaqueId} evicted; re-encrypting fresh immutable blob.`,
          });
        }
      }

      if (reusedRef) {
        dedupeReusedCount += 1;
        dedupeSavedBytes += reusedRef.ciphertextBytes;
        sensitiveInventoryEntries.push({
          scope: obj.scope,
          objectKey: obj.objectKey,
          mediaAssetId: obj.mediaAssetId,
          lifecycleStatus: obj.lifecycleStatus,
          byteSize: obj.byteSize,
          plaintextSha256: obj.sha256,
          contentType: obj.contentType,
          encryptedRef: reusedRef,
        });
        continue;
      }

      // Runtime pre-encryption headroom check (protects against invalidated dedupe / repair pushing run over ceiling)
      const destProvider = destination.provider === 'oci' ? 'oci' : 'local_sim';
      if (totalUploadedCiphertextBytes + obj.byteSize > config.maxRunBytes) {
        throw new BackupPipelineError(
          'MAX_RUN_BYTES_EXCEEDED',
          `Projected ciphertext (${totalUploadedCiphertextBytes + obj.byteSize} B) exceeds BACKUP_MAX_RUN_BYTES (${config.maxRunBytes} B).`
        );
      }
      if (
        config.storageProvider === 'local' &&
        vaultUsage.totalBytes + totalUploadedCiphertextBytes + obj.byteSize > config.maxStorageBytes
      ) {
        throw new BackupPipelineError(
          'STORAGE_BUDGET_CEILING_EXCEEDED',
          `Projected vault storage (${vaultUsage.totalBytes + totalUploadedCiphertextBytes + obj.byteSize} B) exceeds ceiling (${config.maxStorageBytes} B).`
        );
      }
      accountant!.assertStorageHeadroom(destProvider, totalUploadedCiphertextBytes + obj.byteSize + 1024);
      accountant!.assertBudgetHeadroom(pendingUploads.length + 3, destProvider);

      // Encrypt from local/staged file cleanly
      const opaqueId = `${obj.scope === 'public_cms' ? 'pub' : 'prv'}-${crypto.randomUUID()}`;
      const vaultKey = `objects/${obj.scope}/${opaqueId}.enc`;
      const encOutPath = path.join(stagingDir, 'enc', `${opaqueId}.enc`);

      let srcFilePath = r2Scan.getObjectFilePath(obj.scope, obj.objectKey);
      let tempRawPath: string | null = null;
      if (!srcFilePath) {
        tempRawPath = path.join(stagingDir, 'enc', `raw-${crypto.randomUUID()}.bin`);
        const rawBytes = await r2Scan.readObjectBytes(obj.scope, obj.objectKey);
        writeFileExclusiveOrAtomic(tempRawPath, rawBytes, 0o600);
        srcFilePath = tempRawPath;
      }

      const encrypted = await encryptFileStreaming({
        inputPath: srcFilePath,
        outputPath: encOutPath,
        stagingDir,
        artifactId: opaqueId,
        scope: obj.scope,
        key: activeKey,
        compress: false,
        maxInputBytes: config.maxRunBytes,
        signal: runAbort.signal,
      });

      if (tempRawPath) {
        try {
          fs.unlinkSync(tempRawPath);
        } catch {
          // Ignore
        }
      }

      const ref: EncryptedBlobRef = {
        opaqueId,
        vaultKey,
        keyId: activeKey.keyId,
        algorithm: 'aes-256-gcm',
        envelopeVersion: encrypted.envelopeVersion,
        compression: encrypted.compression,
        chunkSizeBytes: encrypted.chunkSizeBytes,
        chunkCount: encrypted.chunkCount,
        plaintextBytes: encrypted.plaintextBytes,
        ciphertextBytes: encrypted.ciphertextBytes,
        plaintextSha256: encrypted.plaintextSha256,
        ciphertextSha256: encrypted.ciphertextSha256,
      };
      const fp = computeKeyedDedupeFingerprint({
        manifestMacKey: activeKey.manifestMacKey,
        scope: obj.scope,
        plaintextSha256: obj.sha256,
        plaintextBytes: obj.byteSize,
        keyId: activeKey.keyId,
      });

      totalUploadedCiphertextBytes += encrypted.ciphertextBytes;
      if (totalUploadedCiphertextBytes > config.maxRunBytes) {
        throw new BackupPipelineError(
          'MAX_RUN_BYTES_EXCEEDED',
          `Runtime ciphertext (${totalUploadedCiphertextBytes} B) exceeded BACKUP_MAX_RUN_BYTES (${config.maxRunBytes} B).`
        );
      }

      pendingUploads.push({ key: vaultKey, filePath: encOutPath });
      newDedupeEntries.push({ fp, scope: obj.scope, ref });

      sensitiveInventoryEntries.push({
        scope: obj.scope,
        objectKey: obj.objectKey,
        mediaAssetId: obj.mediaAssetId,
        lifecycleStatus: obj.lifecycleStatus,
        byteSize: obj.byteSize,
        plaintextSha256: obj.sha256,
        contentType: obj.contentType,
        encryptedRef: ref,
      });
    }

    // Encrypt sensitive R2 inventory
    const invOpaqueId = `inv-${crypto.randomUUID()}`;
    const invPayload: EncryptedInventoryPayload = {
      backupId,
      createdAt: nowIso,
      entries: sensitiveInventoryEntries,
    };
    const invEncrypted = encryptArtifact(Buffer.from(JSON.stringify(invPayload), 'utf8'), {
      artifactId: invOpaqueId,
      scope: 'manifest_inventory',
      key: activeKey,
      compress: true,
      maxInputBytes: config.maxRunBytes,
    });
    const invVaultKey = `objects/manifests/${invOpaqueId}.inv.enc`;
    const invEncPath = path.join(stagingDir, 'enc', `${invOpaqueId}.inv.enc`);
    writeFileExclusiveOrAtomic(invEncPath, invEncrypted.envelopeBytes, 0o600);

    const invRef: EncryptedBlobRef = {
      opaqueId: invOpaqueId,
      vaultKey: invVaultKey,
      keyId: activeKey.keyId,
      algorithm: 'aes-256-gcm',
      envelopeVersion: invEncrypted.envelopeVersion,
      compression: invEncrypted.compression,
      chunkSizeBytes: invEncrypted.chunkSizeBytes,
      chunkCount: invEncrypted.chunkCount,
      plaintextBytes: invEncrypted.plaintextBytes,
      ciphertextBytes: invEncrypted.ciphertextBytes,
      plaintextSha256: invEncrypted.plaintextSha256,
      ciphertextSha256: invEncrypted.ciphertextSha256,
    };
    totalUploadedCiphertextBytes += invEncrypted.ciphertextBytes;
    const destProvider = destination.provider === 'oci' ? 'oci' : 'local_sim';
    if (totalUploadedCiphertextBytes > config.maxRunBytes) {
      throw new BackupPipelineError(
        'MAX_RUN_BYTES_EXCEEDED',
        `Runtime ciphertext (${totalUploadedCiphertextBytes} B) exceeded BACKUP_MAX_RUN_BYTES (${config.maxRunBytes} B).`
      );
    }
    if (
      config.storageProvider === 'local' &&
      vaultUsage.totalBytes + totalUploadedCiphertextBytes > config.maxStorageBytes
    ) {
      throw new BackupPipelineError(
        'STORAGE_BUDGET_CEILING_EXCEEDED',
        `Runtime vault storage (${vaultUsage.totalBytes + totalUploadedCiphertextBytes} B) exceeds ceiling (${config.maxStorageBytes} B).`
      );
    }
    const manifestOverheadEstimate = 8_192;
    accountant!.assertStorageHeadroom(destProvider, totalUploadedCiphertextBytes + manifestOverheadEstimate);
    accountant!.assertBudgetHeadroom(pendingUploads.length + 2, destProvider);
    pendingUploads.push({ key: invVaultKey, filePath: invEncPath });

    transition('encrypted');
    if (options.simulateInterruptAfterStage === 'encrypted') {
      throw new BackupPipelineError('SIMULATED_INTERRUPTION_AFTER_ENCRYPTED', 'SIMULATED_INTERRUPTION_AFTER_ENCRYPTED');
    }

    lock.verifyOwnership();

    // Bounded concurrent uploads with per-object pre-upload ciphertext byte accounting & abort-and-drain guarantees
    await runWithBoundedConcurrencyAbortable(
      pendingUploads,
      config.maxConcurrentTransfers,
      runAbort.signal,
      async (item, batchSignal) => {
        const st = lstatIfExists(item.filePath);
        if (st && st.isFile()) {
          accountant!.reserveStorageBytesBeforeUpload(destProvider, st.size);
        }
        return uploadBlobToDestination(destination, item.key, item.filePath, batchSignal);
      }
    );

    const completedAt = new Date().toISOString();
    const manifest: BackupManifest = {
      manifestFormatVersion: '1.0.0',
      backupId,
      runId,
      mode: config.mode,
      storageProvider: config.storageProvider,
      createdAt: nowIso,
      completedAt,
      rpoWindowUtc: {
        startedAt: nowIso,
        completedAt,
      },
      sourceGitCommit: options.sourceGitCommit ?? 'local-workspace',
      d1: {
        databaseLabel: d1Snap.databaseLabel,
        migrationCount: d1Snap.migrationCount,
        migrations: d1Snap.migrations,
        schemaFingerprintSha256: d1Snap.schemaFingerprintSha256,
        expectedTableCount: d1Snap.expectedTableCount,
        actualTableCount: d1Snap.actualTableCount,
        allVerifiedTablesPresent: d1Snap.allVerifiedTablesPresent,
        hasTranscriptTable: d1Snap.hasTranscriptTable,
        tableSummaries: d1Snap.tableSummaries,
        encryptedSnapshot: d1Ref,
      },
      r2: {
        publicCmsCount: sensitiveInventoryEntries.filter((e) => e.scope === 'public_cms').length,
        privateAttachmentsCount: sensitiveInventoryEntries.filter((e) => e.scope === 'private_attachments').length,
        excludedQuarantinedCount: r2Scan.excludedQuarantinedCount,
        excludedDeletedOrRejectedCount: r2Scan.excludedDeletedOrRejectedCount,
        dedupeReusedCount,
        dedupeSavedBytes,
        consistencyStatus: r2Scan.consistencyStatus,
        consistencyIssues: r2Scan.consistencyIssues,
        encryptedInventory: invRef,
        vaultArtifactIndex: sensitiveInventoryEntries.map((entry) => ({
          scope: entry.scope,
          opaqueId: entry.encryptedRef.opaqueId,
          vaultKey: entry.encryptedRef.vaultKey,
          ciphertextSha256: entry.encryptedRef.ciphertextSha256,
          ciphertextBytes: entry.encryptedRef.ciphertextBytes,
          keyId: entry.encryptedRef.keyId,
        })),
      },
      costs: {
        totalUploadedCiphertextBytes,
        totalReusedCiphertextBytes: dedupeSavedBytes,
        estimatedApiRequests: accountant!.getRunRequestsUsed() + 2,
      },
    };

    const signedManifest = signManifestDocument(manifest, activeKey);
    const manifestBuffer = Buffer.from(JSON.stringify(signedManifest, null, 2), 'utf8');
    const manifestVaultKey = `manifests/${backupId}.manifest.json`;
    lock.verifyOwnership();
    accountant!.reserveStorageBytesBeforeUpload(destProvider, manifestBuffer.length);
    await destination.putObject(manifestVaultKey, manifestBuffer);

    runRecord.manifestVaultKey = manifestVaultKey;
    runRecord.totalCiphertextBytes = totalUploadedCiphertextBytes;
    runRecord.reusedCiphertextBytes = dedupeSavedBytes;
    runRecord.referencedVaultKeys = Array.from(
      new Set([
        d1VaultKey,
        invVaultKey,
        ...sensitiveInventoryEntries.map((e) => e.encryptedRef.vaultKey),
      ])
    );

    transition('uploaded');
    if (options.simulateInterruptAfterStage === 'uploaded') {
      throw new BackupPipelineError('SIMULATED_INTERRUPTION_AFTER_UPLOADED', 'SIMULATED_INTERRUPTION_AFTER_UPLOADED');
    }

    runRecord.assuranceLevel = 'uploaded';
    transition('verification_pending');

    // Full post-upload integrity verification BEFORE setting integrity_verified (Manifest + D1 + Encrypted Inventory + ALL R2 media!)
    const fetchedManifest = await destination.getObject(manifestVaultKey);
    const fetchedSignedDoc = JSON.parse(fetchedManifest.data.toString('utf8')) as SignedManifestDocument;
    const verifiedManifest = verifyManifestSignature(fetchedSignedDoc, (kId) => keyManager.getKeyById(kId));
    const verifiedManifestSha256 = computeManifestSha256(fetchedSignedDoc);

    // Verify D1 snapshot from vault via streaming
    const vD1Enc = path.join(stagingDir, 'verify', 'post-d1.enc');
    const vD1Plain = path.join(stagingDir, 'verify', 'post-d1.sqlite');
    const dlD1 = await fetchBlobToStagingFile({
      destination,
      key: verifiedManifest.d1.encryptedSnapshot.vaultKey,
      outPath: vD1Enc,
      maxBytes: config.maxRunBytes,
      signal: runAbort.signal,
    });
    if (dlD1.sha256 !== verifiedManifest.d1.encryptedSnapshot.ciphertextSha256) {
      throw new BackupPipelineError('POST_UPLOAD_D1_HASH_MISMATCH', 'Post-upload D1 ciphertext SHA-256 mismatch.');
    }
    const decD1 = await decryptFileStreaming({
      inputPath: vD1Enc,
      outputPath: vD1Plain,
      expectedArtifactId: verifiedManifest.d1.encryptedSnapshot.opaqueId,
      expectedScope: 'd1',
      resolveKey: (kId) => keyManager.getKeyById(kId),
      maxOutputBytes: config.maxRunBytes,
      signal: runAbort.signal,
    });
    if (decD1.plaintextSha256 !== verifiedManifest.d1.encryptedSnapshot.plaintextSha256) {
      throw new BackupPipelineError('POST_UPLOAD_D1_PLAIN_MISMATCH', 'Post-upload D1 plaintext SHA-256 mismatch.');
    }

    // Verify encrypted R2 inventory
    const fetchedInv = await destination.getObject(verifiedManifest.r2.encryptedInventory.vaultKey);
    if (sha256Hex(fetchedInv.data) !== verifiedManifest.r2.encryptedInventory.ciphertextSha256) {
      throw new BackupPipelineError('POST_UPLOAD_INV_HASH_MISMATCH', 'Post-upload R2 inventory ciphertext SHA-256 mismatch.');
    }
    const decInv = decryptArtifact(fetchedInv.data, {
      expectedArtifactId: verifiedManifest.r2.encryptedInventory.opaqueId,
      expectedScope: 'manifest_inventory',
      resolveKey: (kId) => keyManager.getKeyById(kId),
      maxOutputBytes: config.maxRunBytes,
    });
    const parsedInv = JSON.parse(decInv.plaintext.toString('utf8')) as EncryptedInventoryPayload;
    if (parsedInv.entries.length !== verifiedManifest.r2.vaultArtifactIndex.length) {
      throw new BackupPipelineError('POST_UPLOAD_INV_COUNT_MISMATCH', 'Post-upload R2 inventory count mismatch.');
    }

    // Verify ALL R2 media artifacts (uploaded & reused)
    for (const entry of parsedInv.entries) {
      lock.verifyOwnership();
      const vObjEnc = path.join(stagingDir, 'verify', `media-${crypto.randomUUID()}.enc`);
      const vObjPlain = path.join(stagingDir, 'verify', `media-${crypto.randomUUID()}.bin`);
      try {
        const dl = await fetchBlobToStagingFile({
          destination,
          key: entry.encryptedRef.vaultKey,
          outPath: vObjEnc,
          maxBytes: config.maxRunBytes,
          signal: runAbort.signal,
        });
        if (dl.sha256 !== entry.encryptedRef.ciphertextSha256) {
          throw new BackupPipelineError(
            'POST_UPLOAD_MEDIA_HASH_MISMATCH',
            `Post-upload media ciphertext SHA-256 mismatch for ${entry.encryptedRef.opaqueId}.`
          );
        }
        const decMedia = await decryptFileStreaming({
          inputPath: vObjEnc,
          outputPath: vObjPlain,
          expectedArtifactId: entry.encryptedRef.opaqueId,
          expectedScope: entry.scope,
          resolveKey: (kId) => keyManager.getKeyById(kId),
          maxOutputBytes: config.maxRunBytes,
          signal: runAbort.signal,
        });
        if (decMedia.plaintextSha256 !== entry.plaintextSha256) {
          throw new BackupPipelineError(
            'POST_UPLOAD_MEDIA_PLAIN_MISMATCH',
            `Post-upload media plaintext SHA-256 mismatch for ${entry.encryptedRef.opaqueId}.`
          );
        }
      } finally {
        for (const p of [vObjEnc, vObjPlain]) {
          const st = lstatIfExists(p);
          if (st && st.isFile() && !st.isSymbolicLink()) {
            try {
              fs.unlinkSync(p);
            } catch {
              // Ignore
            }
          }
        }
      }
    }

    if (r2Scan.consistencyStatus === 'inconsistent') {
      runRecord.state = 'incomplete';
      runRecord.assuranceLevel = 'uploaded';
      runRecord.completedAt = completedAt;
      runRecord.errorCode = 'D1_R2_CONSISTENCY_MISMATCH';
      runRecord.errorMessage = 'Backup flagged incomplete due to D1-R2 consistency discrepancy.';
    } else {
      runRecord.assuranceLevel = 'integrity_verified';
      runRecord.completedAt = completedAt;
      runRecord.lastVerifiedAt = completedAt;
      runRecord.verifiedManifestSha256 = verifiedManifestSha256;
      runRecord.evidence = {
        artifactIntegrityVerified: true,
        artifactIntegrityVerifiedAt: completedAt,
        artifactIntegrityManifestSha256: verifiedManifestSha256,
        isolatedRestoreVerified: false,
        securityLockdownApplied: false,
        reconciliationApplied: false,
        applicationRecoveryVerified: false,
        productionReopeningAuthorized: false,
      };
      transition('verified');

      for (const item of newDedupeEntries) {
        state.dedupeIndex[item.fp] = {
          scope: item.scope,
          keyId: item.ref.keyId,
          vaultKey: item.ref.vaultKey,
          opaqueId: item.ref.opaqueId,
          ciphertextSha256: item.ref.ciphertextSha256,
          ciphertextBytes: item.ref.ciphertextBytes,
          plaintextBytes: item.ref.plaintextBytes,
          verifiedBackupId: backupId,
          verifiedManifestSha256,
        };
      }
    }

    upsertRunRecord(state, { ...runRecord });
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: runRecord.state === 'verified' ? 'info' : 'warning',
      eventType: runRecord.state === 'verified' ? 'BACKUP_COMPLETED' : 'BACKUP_FAILED',
      runId,
      backupId,
      message:
        runRecord.state === 'verified'
          ? `Backup ${backupId} verified cleanly (${manifest.d1.actualTableCount} tables, ${r2Scan.objects.length} R2 objects, dedupe saved ${dedupeSavedBytes} B).`
          : `Backup ${backupId} marked incomplete.`,
    });
    saveOperationalState(config.stateDir, state, lock);

    logger.info('BACKUP_RUN_FINISHED', {
      runId,
      backupId,
      state: runRecord.state,
      assuranceLevel: runRecord.assuranceLevel,
      totalCiphertextBytes: runRecord.totalCiphertextBytes,
      reusedCiphertextBytes: runRecord.reusedCiphertextBytes,
    });

    return {
      run: runRecord,
      manifest,
      preflight,
      recoveredStaleLock: lock.recoveredStaleLock,
    };
  } catch (err) {
    if (state) {
      const message = (err as Error).message;
      const isInterrupted =
        message.includes('SIMULATED_INTERRUPTION') ||
        runRecord.state === 'snapshot_created' ||
        runRecord.state === 'encrypted' ||
        runRecord.state === 'uploaded' ||
        runRecord.state === 'verification_pending';
      runRecord.state = isInterrupted ? 'incomplete' : 'failed';
      runRecord.errorCode = (err as { code?: string }).code ?? 'BACKUP_RUN_ERROR';
      runRecord.errorMessage = message;
      runRecord.updatedAt = new Date().toISOString();
      upsertRunRecord(state, { ...runRecord });
      emitSanitizedAlert({
        stateDir: config.stateDir,
        state,
        severity: 'critical',
        eventType: 'BACKUP_FAILED',
        runId,
        backupId,
        message: `Backup ${backupId} terminated with state "${runRecord.state}": ${message}`,
      });
      try {
        saveOperationalState(config.stateDir, state, lock);
      } catch {
        // If lock ownership was lost by another runner, do not overwrite state!
      }
    }
    throw err;
  } finally {
    clearTimeout(runTimer);
    detachAccounting?.();
    if (stagingDir) {
      try {
        zeroAndRemoveDir(stagingDir);
      } catch {
        // Ignore cleanup errors during unwind
      }
    }
    lock.release();
  }
}
