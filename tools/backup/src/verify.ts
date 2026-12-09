import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import { decryptArtifact, sha256Hex } from './crypto';
import { inspectSqliteSnapshotDatabase } from './d1Snapshot';
import type { KeyManager } from './keyManager';
import { verifyManifestSignature, type EncryptedInventoryPayload } from './manifest';
import { createPrivateStagingDir, zeroAndRemoveDir } from './pathSafety';
import { loadOperationalState, recordMonthlyRequests, saveOperationalState, upsertRunRecord } from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type { BackupLogger } from './logger';
import type { AssuranceLevel, BackupConfig, BackupManifest, SignedManifestDocument } from './types';

export interface VerifyBackupResult {
  backupId: string;
  verified: boolean;
  deep: boolean;
  assuranceLevel: AssuranceLevel;
  checkedObjects: number;
  failures: string[];
  manifest?: BackupManifest;
}

export async function verifyBackupArtifactSet(params: {
  config: BackupConfig;
  keyManager: KeyManager;
  logger: BackupLogger;
  backupId: string;
  deep?: boolean;
  repoMigrationsDir?: string;
  destinationOverride?: BackupStorageDestination;
}): Promise<VerifyBackupResult> {
  const { config, keyManager, backupId } = params;
  const deep = params.deep ?? true;
  const failures: string[] = [];
  let checkedObjects = 0;
  let requestsUsed = 0;

  const destination: BackupStorageDestination =
    params.destinationOverride ??
    (config.storageProvider === 'oci'
      ? createOciObjectStorageDestination({ config, logger: params.logger })
      : createLocalVaultDestination(config.localVaultDir));

  const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
  const stagingDir = createPrivateStagingDir('suvra-b09-verify-');
  const repoMigrationsDir = path.resolve(
    params.repoMigrationsDir ?? path.join(process.cwd(), 'workers/suvra-api/migrations')
  );

  try {
    const manifestKey = `manifests/${backupId}.manifest.json`;
    const mRes = await destination.getObject(manifestKey);
    requestsUsed += mRes.requestsUsed;

    let signedDoc: SignedManifestDocument;
    try {
      signedDoc = JSON.parse(mRes.data.toString('utf8')) as SignedManifestDocument;
    } catch {
      failures.push('Manifest JSON could not be parsed.');
      return { backupId, verified: false, deep, assuranceLevel: 'none', checkedObjects, failures };
    }

    let manifest: BackupManifest;
    try {
      manifest = verifyManifestSignature(signedDoc, (kId) => keyManager.getKeyById(kId));
    } catch (err) {
      failures.push((err as Error).message);
      return { backupId, verified: false, deep, assuranceLevel: 'none', checkedObjects, failures };
    }

    // Verify D1 encrypted snapshot
    try {
      const d1Ref = manifest.d1.encryptedSnapshot;
      const d1Obj = await destination.getObject(d1Ref.vaultKey);
      requestsUsed += d1Obj.requestsUsed;
      checkedObjects += 1;

      if (sha256Hex(d1Obj.data) !== d1Ref.ciphertextSha256) {
        failures.push('D1 ciphertext SHA-256 mismatch.');
      } else {
        const decD1 = decryptArtifact(d1Obj.data, {
          expectedArtifactId: d1Ref.opaqueId,
          expectedScope: 'd1',
          resolveKey: (kId) => keyManager.getKeyById(kId),
        });
        if (decD1.plaintextSha256 !== d1Ref.plaintextSha256) {
          failures.push('D1 decrypted plaintext SHA-256 mismatch.');
        } else if (deep) {
          const tmpDbPath = path.join(stagingDir, 'verify-d1.sqlite');
          fs.writeFileSync(tmpDbPath, decD1.plaintext, { mode: 0o600 });
          const inspected = inspectSqliteSnapshotDatabase(tmpDbPath, repoMigrationsDir);
          if (!inspected.allVerifiedTablesPresent) {
            failures.push('Restored SQLite missing required tables.');
          }
          if (inspected.schemaFingerprintSha256 !== manifest.d1.schemaFingerprintSha256) {
            failures.push('Restored SQLite schema fingerprint mismatch.');
          }
        }
      }
    } catch (err) {
      failures.push(`D1 verification error: ${(err as Error).message}`);
    }

    // Verify encrypted R2 inventory + all referenced encrypted objects
    try {
      const invRef = manifest.r2.encryptedInventory;
      const invObj = await destination.getObject(invRef.vaultKey);
      requestsUsed += invObj.requestsUsed;
      checkedObjects += 1;

      if (sha256Hex(invObj.data) !== invRef.ciphertextSha256) {
        failures.push('R2 inventory ciphertext SHA-256 mismatch.');
      } else {
        const decInv = decryptArtifact(invObj.data, {
          expectedArtifactId: invRef.opaqueId,
          expectedScope: 'manifest_inventory',
          resolveKey: (kId) => keyManager.getKeyById(kId),
        });
        const invPayload = JSON.parse(decInv.plaintext.toString('utf8')) as EncryptedInventoryPayload;

        for (const entry of invPayload.entries) {
          try {
            if (deep) {
              const obj = await destination.getObject(entry.encryptedRef.vaultKey);
              requestsUsed += obj.requestsUsed;
              checkedObjects += 1;
              if (sha256Hex(obj.data) !== entry.encryptedRef.ciphertextSha256) {
                failures.push(`Ciphertext SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`);
                continue;
              }
              const decObj = decryptArtifact(obj.data, {
                expectedArtifactId: entry.encryptedRef.opaqueId,
                expectedScope: entry.scope,
                resolveKey: (kId) => keyManager.getKeyById(kId),
              });
              if (decObj.plaintextSha256 !== entry.plaintextSha256) {
                failures.push(`Decrypted SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`);
              }
            } else {
              const head = await destination.headObject(entry.encryptedRef.vaultKey);
              requestsUsed += head.requestsUsed;
              checkedObjects += 1;
              if (!head.exists || head.byteSize !== entry.encryptedRef.ciphertextBytes) {
                failures.push(`Vault artifact missing or size mismatch: ${entry.encryptedRef.opaqueId}.`);
              }
            }
          } catch (err) {
            failures.push(`Artifact ${entry.encryptedRef.opaqueId} error: ${(err as Error).message}`);
          }
        }
      }
    } catch (err) {
      failures.push(`Inventory verification error: ${(err as Error).message}`);
    }

    const verified = failures.length === 0;
    const nowIso = new Date().toISOString();
    const run = state.runs.find((r) => r.backupId === backupId);

    let nextAssurance: AssuranceLevel = verified ? 'integrity_verified' : 'none';
    if (verified && run?.lastRestoreTestedAt) {
      nextAssurance = 'fully_recoverable';
    }

    if (run) {
      if (verified) {
        run.lastVerifiedAt = nowIso;
        run.assuranceLevel = nextAssurance;
        if (run.state !== 'verified') {
          run.state = 'verified';
        }
      } else {
        run.errorCode = 'VERIFICATION_FAILED';
        run.errorMessage = failures[0] ?? 'Backup verification failed.';
      }
      run.updatedAt = nowIso;
      upsertRunRecord(state, { ...run });
    }

    recordMonthlyRequests(state, requestsUsed, nowIso);
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: verified ? 'info' : 'critical',
      eventType: verified ? 'BACKUP_VERIFY_PASSED' : 'BACKUP_VERIFY_FAILED',
      backupId,
      message: verified
        ? `Backup ${backupId} passed integrity verification (${checkedObjects} encrypted artifacts).`
        : `Backup ${backupId} failed verification: ${failures[0]}`,
    });
    saveOperationalState(config.stateDir, state);

    return {
      backupId,
      verified,
      deep,
      assuranceLevel: nextAssurance,
      checkedObjects,
      failures,
      manifest,
    };
  } finally {
    zeroAndRemoveDir(stagingDir);
  }
}
