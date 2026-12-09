import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import { evaluateCostPreflight, type PreflightDecision } from './costPreflight';
import { decryptArtifact, encryptArtifact, sha256Hex } from './crypto';
import { exportRemoteD1Database } from './d1RemoteExport';
import { createConsistentLocalD1Snapshot, locateLocalD1SqliteFile, type D1SnapshotResult } from './d1Snapshot';
import type { KeyManager } from './keyManager';
import { acquireExclusiveLock } from './locking';
import type { BackupLogger } from './logger';
import { signManifestDocument, verifyManifestSignature, type EncryptedInventoryPayload } from './manifest';
import { createPrivateStagingDir, zeroAndRemoveDir } from './pathSafety';
import { scanLocalR2Sources, scanRemoteS3R2Sources, type R2InventoryScanResult } from './r2Source';
import {
  assertValidRunTransition,
  computeKeyedDedupeFingerprint,
  loadOperationalState,
  recordMonthlyRequests,
  saveOperationalState,
  upsertRunRecord,
} from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type {
  BackupConfig,
  BackupManifest,
  BackupRunRecord,
  EncryptedBlobRef,
  SensitiveR2Entry,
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
  sourceGitCommit?: string;
  lockTtlMs?: number;
  nowIso?: string;
  simulateInterruptAfterStage?: 'snapshot_created' | 'encrypted' | 'uploaded';
}

export interface RunBackupOutcome {
  run: BackupRunRecord;
  manifest?: BackupManifest;
  preflight?: PreflightDecision;
  recoveredStaleLock: boolean;
}

async function runWithBoundedConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => worker());
  await Promise.all(workers);
  return results;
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

  const destination: BackupStorageDestination =
    options.destinationOverride ??
    (config.storageProvider === 'oci'
      ? createOciObjectStorageDestination({
          config,
          logger,
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        })
      : createLocalVaultDestination(config.localVaultDir));

  const lock = acquireExclusiveLock({
    stateDir: config.stateDir,
    runId,
    operation: 'backup',
    ...(options.lockTtlMs !== undefined ? { ttlMs: options.lockTtlMs } : {}),
  });

  const stagingDir = createPrivateStagingDir('suvra-b09-backup-');
  const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });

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
    upsertRunRecord(state, { ...runRecord });
    saveOperationalState(config.stateDir, state);
  }

  try {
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
    saveOperationalState(config.stateDir, state);

    const activeKey = keyManager.getActiveKey(config.encryptionKeyId);

    // Check if backupId already verified (idempotency guard against overwriting verified recovery points)
    if (state.runs.some((r) => r.backupId === backupId && r.state === 'verified')) {
      throw new Error(`Backup ID "${backupId}" is already verified and immutable.`);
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
      });
    } else {
      d1Snap = await exportRemoteD1Database({
        config,
        stagingDir,
        repoMigrationsDir,
        logger,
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
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
    }

    runRecord.apiRequestsUsed += r2Scan.apiRequestsUsed;

    // Vault usage query + dedupe calculation before preflight
    const vaultUsage = await destination.getTotalUsageBytes();
    runRecord.apiRequestsUsed += vaultUsage.requestsUsed;

    // Identify dedupe hits safely via keyed HMAC + vault HEAD check
    const dedupeReuses = new Map<string, EncryptedBlobRef>();
    let estimatedNewMediaBytes = 0;
    let estimatedNewUploads = 2; // d1 snapshot + manifest + encrypted inventory

    for (const obj of r2Scan.objects) {
      const fp = computeKeyedDedupeFingerprint({
        manifestMacKey: activeKey.manifestMacKey,
        scope: obj.scope,
        plaintextSha256: obj.sha256,
        plaintextBytes: obj.byteSize,
        keyId: activeKey.keyId,
      });
      const hit = state.dedupeIndex[fp];
      if (hit && hit.scope === obj.scope && hit.keyId === activeKey.keyId) {
        const head = await destination.headObject(hit.vaultKey);
        runRecord.apiRequestsUsed += head.requestsUsed;
        if (head.exists && head.byteSize === hit.ciphertextBytes) {
          dedupeReuses.set(`${obj.scope}:${obj.objectKey}`, {
            opaqueId: hit.opaqueId,
            vaultKey: hit.vaultKey,
            keyId: hit.keyId,
            algorithm: 'aes-256-gcm',
            envelopeVersion: obj.byteSize > 1024 * 1024 ? 'v1-chunked' : 'v1',
            compression: 'none',
            chunkSizeBytes: 1024 * 1024,
            chunkCount: Math.max(1, Math.ceil(obj.byteSize / (1024 * 1024))),
            plaintextBytes: hit.plaintextBytes,
            ciphertextBytes: hit.ciphertextBytes,
            plaintextSha256: obj.sha256,
            ciphertextSha256: hit.ciphertextSha256,
            reusedFromBackupId: hit.verifiedBackupId,
          });
          continue;
        }
      }
      estimatedNewMediaBytes += obj.byteSize + 128;
      estimatedNewUploads += 1;
    }

    const preflight = evaluateCostPreflight({
      config,
      state,
      currentVaultBytes: vaultUsage.totalBytes,
      estimate: {
        estimatedNewUploadBytes: d1Snap.snapshotBytes.length + estimatedNewMediaBytes + 8192,
        estimatedObjectCount: r2Scan.objects.length + 3,
        estimatedApiRequests: runRecord.apiRequestsUsed + estimatedNewUploads + 4,
      },
      nowIso,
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
      saveOperationalState(config.stateDir, state);
      logger.warn('BACKUP_SKIPPED_BUDGET', {
        runId,
        reasonCode: runRecord.errorCode,
      });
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
      runRecord.warnings.push(
        `D1-R2 consistency issues detected: ${r2Scan.consistencyIssues.length}.`
      );
    }

    transition('snapshot_created');
    if (options.simulateInterruptAfterStage === 'snapshot_created') {
      throw new Error('SIMULATED_INTERRUPTION_AFTER_SNAPSHOT');
    }

    // Encrypt D1 snapshot (gzip + AES-256-GCM)
    const d1OpaqueId = `d1-${crypto.randomUUID()}`;
    const d1Encrypted = encryptArtifact(d1Snap.snapshotBytes, {
      artifactId: d1OpaqueId,
      scope: 'd1',
      key: activeKey,
      compress: true,
    });
    const d1VaultKey = `objects/d1/${d1OpaqueId}.enc`;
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

    const pendingUploads: Array<{ key: string; bytes: Buffer; dedupeFp?: string; meta?: { scope: 'public_cms' | 'private_attachments'; ref: EncryptedBlobRef } }> = [
      { key: d1VaultKey, bytes: d1Encrypted.envelopeBytes },
    ];

    const sensitiveInventoryEntries: SensitiveR2Entry[] = [];
    let dedupeReusedCount = 0;
    let dedupeSavedBytes = 0;
    let totalUploadedCiphertextBytes = d1Encrypted.ciphertextBytes;
    const newDedupeEntries: Array<{
      fp: string;
      scope: 'public_cms' | 'private_attachments';
      ref: EncryptedBlobRef;
    }> = [];

    for (const obj of r2Scan.objects) {
      const existingReuse = dedupeReuses.get(`${obj.scope}:${obj.objectKey}`);
      if (existingReuse) {
        dedupeReusedCount += 1;
        dedupeSavedBytes += existingReuse.ciphertextBytes;
        sensitiveInventoryEntries.push({
          scope: obj.scope,
          objectKey: obj.objectKey,
          mediaAssetId: obj.mediaAssetId,
          lifecycleStatus: obj.lifecycleStatus,
          byteSize: obj.byteSize,
          plaintextSha256: obj.sha256,
          contentType: obj.contentType,
          encryptedRef: existingReuse,
        });
        continue;
      }

      const rawBytes = await r2Scan.readObjectBytes(obj.scope, obj.objectKey);
      const opaqueId = `${obj.scope === 'public_cms' ? 'pub' : 'prv'}-${crypto.randomUUID()}`;
      const encrypted = encryptArtifact(rawBytes, {
        artifactId: opaqueId,
        scope: obj.scope,
        key: activeKey,
        compress: false,
      });
      const vaultKey = `objects/${obj.scope}/${opaqueId}.enc`;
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
      pendingUploads.push({ key: vaultKey, bytes: encrypted.envelopeBytes });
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

    // Encrypt sensitive R2 metadata/filenames separately so plaintext manifests never expose private attachment names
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
    });
    const invVaultKey = `objects/manifests/${invOpaqueId}.inv.enc`;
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
    pendingUploads.push({ key: invVaultKey, bytes: invEncrypted.envelopeBytes });

    transition('encrypted');
    if (options.simulateInterruptAfterStage === 'encrypted') {
      throw new Error('SIMULATED_INTERRUPTION_AFTER_ENCRYPTED');
    }

    // Bounded concurrent upload of encrypted blobs
    const uploadResults = await runWithBoundedConcurrency(
      pendingUploads,
      config.maxConcurrentTransfers,
      async (item) => destination.putObject(item.key, item.bytes)
    );
    for (const r of uploadResults) {
      runRecord.apiRequestsUsed += r.requestsUsed;
    }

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
        estimatedApiRequests: runRecord.apiRequestsUsed + 2,
      },
    };

    const signedManifest = signManifestDocument(manifest, activeKey);
    const manifestVaultKey = `manifests/${backupId}.manifest.json`;
    const manifestPut = await destination.putObject(
      manifestVaultKey,
      Buffer.from(JSON.stringify(signedManifest, null, 2), 'utf8')
    );
    runRecord.apiRequestsUsed += manifestPut.requestsUsed;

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
      throw new Error('SIMULATED_INTERRUPTION_AFTER_UPLOADED');
    }

    runRecord.assuranceLevel = 'uploaded';
    transition('verification_pending');

    // Immediate post-upload authenticity + presence + decryption check
    const fetchedManifest = await destination.getObject(manifestVaultKey);
    runRecord.apiRequestsUsed += fetchedManifest.requestsUsed;
    const verifiedManifest = verifyManifestSignature(
      JSON.parse(fetchedManifest.data.toString('utf8')),
      (kId) => keyManager.getKeyById(kId)
    );

    const fetchedD1 = await destination.getObject(verifiedManifest.d1.encryptedSnapshot.vaultKey);
    runRecord.apiRequestsUsed += fetchedD1.requestsUsed;
    if (sha256Hex(fetchedD1.data) !== verifiedManifest.d1.encryptedSnapshot.ciphertextSha256) {
      throw new Error('Post-upload D1 ciphertext SHA-256 verification failed.');
    }
    const decD1 = decryptArtifact(fetchedD1.data, {
      expectedArtifactId: verifiedManifest.d1.encryptedSnapshot.opaqueId,
      expectedScope: 'd1',
      resolveKey: (kId) => keyManager.getKeyById(kId),
    });
    if (decD1.plaintextSha256 !== verifiedManifest.d1.encryptedSnapshot.plaintextSha256) {
      throw new Error('Post-upload D1 plaintext SHA-256 verification failed.');
    }

    if (r2Scan.consistencyStatus === 'inconsistent') {
      runRecord.state = 'incomplete';
      runRecord.completedAt = completedAt;
      runRecord.errorCode = 'D1_R2_CONSISTENCY_MISMATCH';
      runRecord.errorMessage = 'Backup flagged incomplete due to D1-R2 consistency discrepancy.';
    } else {
      runRecord.assuranceLevel = 'integrity_verified';
      runRecord.completedAt = completedAt;
      runRecord.lastVerifiedAt = completedAt;
      transition('verified');

      // Register newly uploaded blobs into verified dedupe index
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
        };
      }
    }

    recordMonthlyRequests(state, runRecord.apiRequestsUsed, nowIso);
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
    saveOperationalState(config.stateDir, state);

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
    const message = (err as Error).message;
    const isInterrupted =
      message.includes('SIMULATED_INTERRUPTION') ||
      runRecord.state === 'snapshot_created' ||
      runRecord.state === 'encrypted' ||
      runRecord.state === 'uploaded';
    runRecord.state = isInterrupted ? 'incomplete' : 'failed';
    runRecord.errorCode = (err as { code?: string }).code ?? 'BACKUP_RUN_ERROR';
    runRecord.errorMessage = message;
    runRecord.updatedAt = new Date().toISOString();
    recordMonthlyRequests(state, runRecord.apiRequestsUsed, nowIso);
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
    saveOperationalState(config.stateDir, state);
    throw err;
  } finally {
    zeroAndRemoveDir(stagingDir);
    lock.release();
  }
}
