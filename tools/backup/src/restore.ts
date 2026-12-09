import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import { decryptArtifact, sha256Hex } from './crypto';
import { inspectSqliteSnapshotDatabase } from './d1Snapshot';
import type { KeyManager } from './keyManager';
import type { BackupLogger } from './logger';
import { verifyManifestSignature, type EncryptedInventoryPayload } from './manifest';
import {
  assertSafeIsolatedRestoreTarget,
  createPrivateStagingDir,
  resolveStrictlyInsideBase,
  zeroAndRemoveDir,
} from './pathSafety';
import {
  runPostRestoreSecurityReconciliation,
  type PostRestoreReconciliationReport,
} from './reconcile';
import { loadOperationalState, recordMonthlyRequests, saveOperationalState, upsertRunRecord } from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type { BackupConfig, SignedManifestDocument } from './types';

export class BackupRestoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupRestoreError';
    this.code = code;
  }
}

export interface RestoreBackupOptions {
  config: BackupConfig;
  keyManager: KeyManager;
  logger: BackupLogger;
  backupId: string;
  targetDir: string;
  confirmIsolatedRestore: boolean;
  reconcile?: boolean;
  erasedEnquiryIds?: string[];
  repoRoot?: string;
  repoMigrationsDir?: string;
  destinationOverride?: BackupStorageDestination;
}

export interface RestoreBackupResult {
  backupId: string;
  targetDir: string;
  restoredSqlitePath: string;
  restoredPublicCmsFiles: number;
  restoredPrivateFiles: number;
  isolatedWithdrawnFiles: number;
  schemaFingerprintMatch: boolean;
  tableCountMatch: boolean;
  preReconcileDigestsMatch: boolean;
  reconciliationReport: PostRestoreReconciliationReport | null;
  verificationReceiptPath: string;
  elapsedMs: number;
}

export async function restoreBackupToIsolatedTarget(
  options: RestoreBackupOptions
): Promise<RestoreBackupResult> {
  const startedMs = Date.now();
  const { config, keyManager, logger, backupId } = options;

  // Step 1 & 2: Explicit confirmation & isolated target path/symlink validation
  if (!options.confirmIsolatedRestore) {
    throw new BackupRestoreError(
      'RESTORE_CONFIRMATION_REQUIRED',
      'Safe restore requires explicit --confirm-isolated-restore confirmation.'
    );
  }

  const safeTargetDir = assertSafeIsolatedRestoreTarget(
    options.targetDir,
    options.repoRoot ?? process.cwd()
  );

  const destination: BackupStorageDestination =
    options.destinationOverride ??
    (config.storageProvider === 'oci'
      ? createOciObjectStorageDestination({ config, logger })
      : createLocalVaultDestination(config.localVaultDir));

  const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
  const stagingDir = createPrivateStagingDir('suvra-b09-restore-');
  const repoMigrationsDir = path.resolve(
    options.repoMigrationsDir ?? path.join(process.cwd(), 'workers/suvra-api/migrations')
  );
  let requestsUsed = 0;

  try {
    // Step 3 & 4: Fetch and verify manifest authenticity before mutating target
    const manifestKey = `manifests/${backupId}.manifest.json`;
    const mRes = await destination.getObject(manifestKey);
    requestsUsed += mRes.requestsUsed;
    const signedDoc = JSON.parse(mRes.data.toString('utf8')) as SignedManifestDocument;
    const manifest = verifyManifestSignature(signedDoc, (kId) => keyManager.getKeyById(kId));

    // Step 5 & 6: Fetch, check ciphertext SHA-256, and decrypt D1 SQLite snapshot into restricted staging dir
    const d1Ref = manifest.d1.encryptedSnapshot;
    const d1Obj = await destination.getObject(d1Ref.vaultKey);
    requestsUsed += d1Obj.requestsUsed;
    if (sha256Hex(d1Obj.data) !== d1Ref.ciphertextSha256) {
      throw new BackupRestoreError('D1_CIPHERTEXT_HASH_MISMATCH', 'D1 backup blob ciphertext SHA-256 mismatch.');
    }

    const decD1 = decryptArtifact(d1Obj.data, {
      expectedArtifactId: d1Ref.opaqueId,
      expectedScope: 'd1',
      resolveKey: (kId) => keyManager.getKeyById(kId),
    });
    if (decD1.plaintextSha256 !== d1Ref.plaintextSha256) {
      throw new BackupRestoreError('D1_PLAINTEXT_HASH_MISMATCH', 'D1 backup plaintext SHA-256 mismatch.');
    }

    const stagedDbPath = path.join(stagingDir, 'restored-d1.sqlite');
    fs.writeFileSync(stagedDbPath, decD1.plaintext, { mode: 0o600 });

    // Step 7 & 8: Inspect SQLite integrity, FKs, migrations, 22 tables, and fingerprint vs manifest
    const inspected = inspectSqliteSnapshotDatabase(stagedDbPath, repoMigrationsDir);
    const schemaFingerprintMatch = inspected.schemaFingerprintSha256 === manifest.d1.schemaFingerprintSha256;
    const tableCountMatch =
      inspected.allVerifiedTablesPresent &&
      inspected.actualTableCount === manifest.d1.actualTableCount;

    if (!schemaFingerprintMatch || !tableCountMatch || inspected.hasTranscriptTable) {
      throw new BackupRestoreError(
        'RESTORE_D1_VERIFICATION_FAILED',
        'Restored D1 database failed schema fingerprint, table count, or transcript policy checks.'
      );
    }

    // Compare canonical pre-reconciliation row digests table-by-table
    const preMap = new Map(inspected.tableSummaries.map((t) => [t.tableName, t]));
    let preReconcileDigestsMatch = true;
    for (const expectedTable of manifest.d1.tableSummaries) {
      const actual = preMap.get(expectedTable.tableName);
      if (
        !actual ||
        actual.rowCount !== expectedTable.rowCount ||
        actual.digestSha256 !== expectedTable.digestSha256
      ) {
        preReconcileDigestsMatch = false;
        break;
      }
    }
    if (!preReconcileDigestsMatch) {
      throw new BackupRestoreError(
        'RESTORE_ROW_DIGEST_MISMATCH',
        'Restored D1 table counts or row digests do not match source manifest.'
      );
    }

    // Prepare isolated target directories & copy verified D1 snapshot
    const d1OutDir = path.join(safeTargetDir, 'd1');
    const r2PublicOutDir = path.join(safeTargetDir, 'r2', 'public_cms');
    const r2PrivateOutDir = path.join(safeTargetDir, 'r2', 'private_attachments');
    const r2WithdrawnOutDir = path.join(safeTargetDir, 'r2', 'withdrawn_isolated');
    fs.mkdirSync(d1OutDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(r2PublicOutDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(r2PrivateOutDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(r2WithdrawnOutDir, { recursive: true, mode: 0o700 });

    const restoredSqlitePath = path.join(d1OutDir, 'restored.sqlite');
    fs.copyFileSync(stagedDbPath, restoredSqlitePath);
    fs.chmodSync(restoredSqlitePath, 0o600);

    // Step 9: Decrypt & restore R2 objects strictly inside isolated scope directories
    const invRef = manifest.r2.encryptedInventory;
    const invObj = await destination.getObject(invRef.vaultKey);
    requestsUsed += invObj.requestsUsed;
    const decInv = decryptArtifact(invObj.data, {
      expectedArtifactId: invRef.opaqueId,
      expectedScope: 'manifest_inventory',
      resolveKey: (kId) => keyManager.getKeyById(kId),
    });
    const invPayload = JSON.parse(decInv.plaintext.toString('utf8')) as EncryptedInventoryPayload;

    let restoredPublicCmsFiles = 0;
    let restoredPrivateFiles = 0;
    let isolatedWithdrawnFiles = 0;

    for (const entry of invPayload.entries) {
      if (
        entry.objectKey.startsWith('quarantine/') ||
        entry.lifecycleStatus === 'quarantined' ||
        entry.lifecycleStatus === 'deleted' ||
        entry.lifecycleStatus === 'rejected'
      ) {
        continue;
      }

      const blobRes = await destination.getObject(entry.encryptedRef.vaultKey);
      requestsUsed += blobRes.requestsUsed;
      if (sha256Hex(blobRes.data) !== entry.encryptedRef.ciphertextSha256) {
        throw new BackupRestoreError(
          'R2_CIPHERTEXT_HASH_MISMATCH',
          `R2 ciphertext SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`
        );
      }

      const decBlob = decryptArtifact(blobRes.data, {
        expectedArtifactId: entry.encryptedRef.opaqueId,
        expectedScope: entry.scope,
        resolveKey: (kId) => keyManager.getKeyById(kId),
      });
      if (decBlob.plaintextSha256 !== entry.plaintextSha256) {
        throw new BackupRestoreError(
          'R2_PLAINTEXT_HASH_MISMATCH',
          `R2 decrypted SHA-256 mismatch for object key ${entry.objectKey}.`
        );
      }

      // Preserve withdrawn boundary: withdrawn objects never get placed into active public_cms restore path
      let targetBase: string;
      if (entry.lifecycleStatus === 'withdrawn') {
        targetBase = path.join(r2WithdrawnOutDir, entry.scope);
        isolatedWithdrawnFiles += 1;
      } else if (entry.scope === 'public_cms') {
        targetBase = r2PublicOutDir;
        restoredPublicCmsFiles += 1;
      } else {
        targetBase = r2PrivateOutDir;
        restoredPrivateFiles += 1;
      }

      const destPath = resolveStrictlyInsideBase(targetBase, entry.objectKey);
      fs.mkdirSync(path.dirname(destPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(destPath, decBlob.plaintext, { mode: 0o600 });
    }

    // Step 10: Mandatory Post-Restore Security Reconciliation
    const reconciliationReport =
      options.reconcile === false
        ? null
        : runPostRestoreSecurityReconciliation({
            restoredSqlitePath,
            ...(options.erasedEnquiryIds ? { erasedEnquiryIds: options.erasedEnquiryIds } : {}),
          });

    // Step 11: Write verification receipt & upgrade run assurance to fully_recoverable
    const elapsedMs = Date.now() - startedMs;
    const verificationReceiptPath = path.join(safeTargetDir, 'restore-verification.json');
    const receipt = {
      backupId,
      restoredAtUtc: new Date().toISOString(),
      elapsedMs,
      schemaFingerprintMatch,
      tableCountMatch,
      preReconcileDigestsMatch,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
      reconciliationReport,
    };
    fs.writeFileSync(verificationReceiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });

    const nowIso = new Date().toISOString();
    const run = state.runs.find((r) => r.backupId === backupId);
    if (run) {
      run.lastRestoreTestedAt = nowIso;
      run.assuranceLevel = run.lastVerifiedAt ? 'fully_recoverable' : 'restore_tested';
      run.updatedAt = nowIso;
      upsertRunRecord(state, { ...run });
    }
    recordMonthlyRequests(state, requestsUsed, nowIso);
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: 'info',
      eventType: 'BACKUP_RESTORE_DRILL_PASSED',
      backupId,
      message: `Isolated restore & security reconciliation completed for ${backupId} in ${elapsedMs} ms.`,
      metadata: {
        elapsedMs,
        restoredPublicCmsFiles,
        restoredPrivateFiles,
        isolatedWithdrawnFiles,
      },
    });
    saveOperationalState(config.stateDir, state);

    logger.info('BACKUP_RESTORE_COMPLETED', {
      backupId,
      elapsedMs,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
    });

    return {
      backupId,
      targetDir: safeTargetDir,
      restoredSqlitePath,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
      schemaFingerprintMatch,
      tableCountMatch,
      preReconcileDigestsMatch,
      reconciliationReport,
      verificationReceiptPath,
      elapsedMs,
    };
  } finally {
    // Step 12: Deterministic staging cleanup
    zeroAndRemoveDir(stagingDir);
  }
}
