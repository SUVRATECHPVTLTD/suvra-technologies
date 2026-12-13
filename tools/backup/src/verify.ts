import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import {
  checkPreNetworkBudgetGate,
  createExecutionTimeCostGuards,
  validateRemoteProviderAuthorization,
} from './costPreflight';
import { decryptArtifact, decryptFileStreaming, sha256Hex } from './crypto';
import { inspectSqliteSnapshotDatabase } from './d1Snapshot';
import type { KeyManager, ResolvedAuthorizationKey } from './keyManager';
import { acquireExclusiveLock, type AcquiredLock } from './locking';
import type { BackupLogger } from './logger';
import { computeManifestSha256, verifyManifestSignature, type EncryptedInventoryPayload } from './manifest';
import { createPrivateStagingDir, lstatIfExists, writeFileExclusiveOrAtomic, zeroAndRemoveDir } from './pathSafety';
import {
  createDurableRequestAccountant,
  loadOperationalState,
  OperationalStateError,
  saveOperationalState,
  upsertRunRecord,
  wrapDestinationWithDurableAccounting,
  type HookableStorageDestination,
} from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type {
  AssuranceLevel,
  BackupConfig,
  BackupManifest,
  RemoteProviderUsageEvidence,
  RuntimeEnvironment,
  SignedManifestDocument,
  SignedRemoteProviderUsageEvidence,
} from './types';

export class BackupVerifyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupVerifyError';
    this.code = code;
  }
}

export interface VerifyBackupResult {
  backupId: string;
  verified: boolean;
  deep: boolean;
  assuranceLevel: AssuranceLevel;
  manifestSha256?: string;
  checkedObjects: number;
  failures: string[];
  manifest?: BackupManifest;
}

async function downloadToTempFile(params: {
  destination: BackupStorageDestination;
  key: string;
  outPath: string;
  maxBytes: number;
}): Promise<{ requestsUsed: number; byteSize: number; sha256: string }> {
  if (params.destination.getObjectToFile) {
    return params.destination.getObjectToFile(params.key, params.outPath, {
      maxBytes: params.maxBytes,
    });
  }
  const res = await params.destination.getObject(params.key);
  if (res.data.length > params.maxBytes) {
    throw new Error(`Object "${params.key}" (${res.data.length} B) exceeds BACKUP_MAX_RUN_BYTES (${params.maxBytes} B).`);
  }
  writeFileExclusiveOrAtomic(params.outPath, res.data, 0o600);
  return {
    requestsUsed: res.requestsUsed,
    byteSize: res.data.length,
    sha256: sha256Hex(res.data),
  };
}

export async function verifyBackupArtifactSet(params: {
  config: BackupConfig;
  keyManager: KeyManager;
  logger: BackupLogger;
  backupId: string;
  deep?: boolean;
  repoMigrationsDir?: string;
  destinationOverride?: BackupStorageDestination;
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
}): Promise<VerifyBackupResult> {
  const { config, keyManager, backupId } = params;
  const deep = params.deep ?? true;
  const failures: string[] = [];
  let checkedObjects = 0;
  let manifestSha256: string | undefined;
  const nowIso = params.nowUtc ?? new Date().toISOString();
  const nowProvider = params.nowUtcProvider ?? (() => nowIso);

  const ownedLock = params.activeLock
    ? null
    : acquireExclusiveLock({
        stateDir: config.stateDir,
        runId: `verify-${backupId}-${crypto.randomUUID().slice(0, 8)}`,
        operation: 'verify',
      });
  const lock = params.activeLock ?? ownedLock!;

  let stagingDir: string | null = null;
  let detachAccounting: (() => void) | undefined;
  const repoMigrationsDir = path.resolve(
    params.repoMigrationsDir ?? path.join(process.cwd(), 'workers/suvra-api/migrations')
  );

  try {
    const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
    const guards = createExecutionTimeCostGuards({
      config,
      state,
      operation: 'verify',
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
      config,
      state,
      activeLock: lock,
      executionTimeGuard: guards.executionTimeGuard,
      storageBudgetGuard: guards.storageBudgetGuard,
      nowUtcProvider: nowProvider,
    });

    const preNetGate = checkPreNetworkBudgetGate({
      config,
      state,
      estimatedInitialDiscoveryRequests: deep ? 4 : 2,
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
      operation: 'verify',
      nowIso: nowProvider(),
    });
    if (!preNetGate.allowed) {
      throw new BackupVerifyError(
        preNetGate.reasonCode ?? 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED',
        preNetGate.reasonMessage ?? 'Verification blocked by pre-network budget/provider gate.'
      );
    }

    const rawDestination: HookableStorageDestination =
      params.destinationOverride ??
      (config.storageProvider === 'oci'
        ? createOciObjectStorageDestination({ config, logger: params.logger })
        : createLocalVaultDestination(config.localVaultDir));
    const accountedDest = wrapDestinationWithDurableAccounting({
      destination: rawDestination,
      accountant,
    });
    detachAccounting = accountedDest.detach;
    const destination = accountedDest.destination;

    stagingDir = createPrivateStagingDir('suvra-b09-verify-');

    const manifestKey = `manifests/${backupId}.manifest.json`;
    const mRes = await destination.getObject(manifestKey);

    let signedDoc: SignedManifestDocument | undefined;
    let manifest: BackupManifest | undefined;

    try {
      signedDoc = JSON.parse(mRes.data.toString('utf8')) as SignedManifestDocument;
      manifest = verifyManifestSignature(signedDoc, (kId) => keyManager.getKeyById(kId));
      manifestSha256 = computeManifestSha256(signedDoc);
      if (manifest.r2.consistencyStatus !== 'consistent') {
        failures.push(`Manifest recorded D1-R2 consistency status "${manifest.r2.consistencyStatus}".`);
      }
    } catch (err) {
      failures.push((err as Error).message);
    }

    if (manifest) {
      const estimatedCheckRequests = 2 + manifest.r2.vaultArtifactIndex.length;
      const providerAuth = validateRemoteProviderAuthorization({
        config,
        state,
        projectedRunBytes: 0,
        projectedRunRequests: estimatedCheckRequests,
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
        operation: 'verify',
        nowIso: nowProvider(),
      });
      if (!providerAuth.allowed) {
        throw new BackupVerifyError(
          providerAuth.reasonCode ?? 'REMOTE_AUTHORIZATION_FAILED',
          providerAuth.reasonMessage ?? 'Remote verification authorization check failed.'
        );
      }

      // 1. Verify D1 snapshot
      try {
        const d1Ref = manifest.d1.encryptedSnapshot;
        if (deep) {
          const d1EncPath = path.join(stagingDir, 'verify-d1.enc');
          const d1PlainPath = path.join(stagingDir, 'verify-d1.sqlite');
          const dlD1 = await downloadToTempFile({
            destination,
            key: d1Ref.vaultKey,
            outPath: d1EncPath,
            maxBytes: config.maxRunBytes,
          });
          checkedObjects += 1;

          if (dlD1.sha256 !== d1Ref.ciphertextSha256) {
            failures.push('D1 ciphertext SHA-256 mismatch.');
          } else {
            const decD1 = await decryptFileStreaming({
              inputPath: d1EncPath,
              outputPath: d1PlainPath,
              expectedArtifactId: d1Ref.opaqueId,
              expectedScope: 'd1',
              resolveKey: (kId) => keyManager.getKeyById(kId),
              maxOutputBytes: config.maxRunBytes,
            });
            if (decD1.plaintextSha256 !== d1Ref.plaintextSha256) {
              failures.push('D1 decrypted plaintext SHA-256 mismatch.');
            } else {
              const inspected = inspectSqliteSnapshotDatabase(d1PlainPath, repoMigrationsDir);
              if (!inspected.allVerifiedTablesPresent) {
                failures.push('Restored SQLite missing required tables.');
              }
              if (inspected.schemaFingerprintSha256 !== manifest.d1.schemaFingerprintSha256) {
                failures.push('Restored SQLite schema fingerprint mismatch.');
              }
              if (inspected.hasTranscriptTable) {
                failures.push('Restored SQLite violates zero-transcript requirement.');
              }
            }
          }
        } else {
          const headD1 = await destination.headObject(d1Ref.vaultKey);
          checkedObjects += 1;
          if (!headD1.exists || headD1.byteSize !== d1Ref.ciphertextBytes) {
            failures.push(`D1 vault artifact missing or byte-size mismatch: ${d1Ref.opaqueId}.`);
          }
        }
      } catch (err) {
        if (err instanceof OperationalStateError) {
          throw err;
        }
        failures.push(`D1 verification error: ${(err as Error).message}`);
      }

      // 2. Verify encrypted R2 inventory & every media artifact
      try {
        const invRef = manifest.r2.encryptedInventory;
        if (deep) {
          const invObj = await destination.getObject(invRef.vaultKey);
          checkedObjects += 1;

          if (sha256Hex(invObj.data) !== invRef.ciphertextSha256) {
            failures.push('R2 inventory ciphertext SHA-256 mismatch.');
          } else {
            const decInv = decryptArtifact(invObj.data, {
              expectedArtifactId: invRef.opaqueId,
              expectedScope: 'manifest_inventory',
              resolveKey: (kId) => keyManager.getKeyById(kId),
              maxOutputBytes: config.maxRunBytes,
            });
            if (decInv.plaintextSha256 !== invRef.plaintextSha256) {
              failures.push('R2 inventory decrypted plaintext SHA-256 mismatch.');
            }
            const invPayload = JSON.parse(decInv.plaintext.toString('utf8')) as EncryptedInventoryPayload;
            if (invPayload.entries.length !== manifest.r2.vaultArtifactIndex.length) {
              failures.push('R2 inventory entry count does not match manifest vaultArtifactIndex.');
            }

            for (const entry of invPayload.entries) {
              const encPath = path.join(stagingDir, `media-${crypto.randomUUID()}.enc`);
              const plainPath = path.join(stagingDir, `media-${crypto.randomUUID()}.bin`);
              try {
                const dlObj = await downloadToTempFile({
                  destination,
                  key: entry.encryptedRef.vaultKey,
                  outPath: encPath,
                  maxBytes: config.maxRunBytes,
                });
                checkedObjects += 1;

                if (dlObj.sha256 !== entry.encryptedRef.ciphertextSha256) {
                  failures.push(`Ciphertext SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`);
                  continue;
                }
                const decObj = await decryptFileStreaming({
                  inputPath: encPath,
                  outputPath: plainPath,
                  expectedArtifactId: entry.encryptedRef.opaqueId,
                  expectedScope: entry.scope,
                  resolveKey: (kId) => keyManager.getKeyById(kId),
                  maxOutputBytes: config.maxRunBytes,
                });
                if (decObj.plaintextSha256 !== entry.plaintextSha256) {
                  failures.push(`Decrypted SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`);
                }
              } catch (err) {
                if (err instanceof OperationalStateError) {
                  throw err;
                }
                failures.push(`Artifact ${entry.encryptedRef.opaqueId} error: ${(err as Error).message}`);
              } finally {
                for (const p of [encPath, plainPath]) {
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
          }
        } else {
          // Shallow check: headObject only on inventory + vaultArtifactIndex (never promotes to integrity_verified)
          const invHead = await destination.headObject(invRef.vaultKey);
          checkedObjects += 1;
          if (!invHead.exists || invHead.byteSize !== invRef.ciphertextBytes) {
            failures.push(`R2 inventory artifact missing or size mismatch: ${invRef.opaqueId}.`);
          }
          for (const idxEntry of manifest.r2.vaultArtifactIndex) {
            const head = await destination.headObject(idxEntry.vaultKey);
            checkedObjects += 1;
            if (!head.exists || head.byteSize !== idxEntry.ciphertextBytes) {
              failures.push(`Vault artifact missing or size mismatch: ${idxEntry.opaqueId}.`);
            }
          }
        }
      } catch (err) {
        if (err instanceof OperationalStateError) {
          throw err;
        }
        failures.push(`Inventory verification error: ${(err as Error).message}`);
      }
    }

    const verified = failures.length === 0;
    const run = state.runs.find((r) => r.backupId === backupId);

    const prevEvidence = run?.evidence;
    const restoreMatched =
      Boolean(run?.lastRestoreTestedAt) &&
      Boolean(run?.restoreTestedManifestSha256) &&
      run?.restoreTestedManifestSha256 === manifestSha256 &&
      Boolean(run?.restoreRunId) &&
      prevEvidence?.isolatedRestoreVerified === true &&
      prevEvidence?.isolatedRestoreManifestSha256 === manifestSha256 &&
      prevEvidence?.isolatedRestoreRunId === run?.restoreRunId;

    const preservedSecurityLockdown =
      restoreMatched && Boolean(prevEvidence?.securityLockdownApplied) && run?.restoreReconciled === true;
    const preservedReconciliation =
      preservedSecurityLockdown && Boolean(prevEvidence?.reconciliationApplied);
    const preservedAppRecovery =
      preservedReconciliation &&
      Boolean(prevEvidence?.applicationRecoveryVerified) &&
      Boolean(prevEvidence?.applicationRecoveryEvidenceId);
    const preservedReopening =
      preservedAppRecovery &&
      Boolean(prevEvidence?.productionReopeningAuthorized) &&
      Boolean(prevEvidence?.reopeningAuthorizationId);

    let nextAssurance: AssuranceLevel;
    if (!verified) {
      nextAssurance = 'none';
    } else if (!deep) {
      nextAssurance = 'shallow_checked';
    } else if (preservedAppRecovery && preservedReconciliation && preservedSecurityLockdown) {
      nextAssurance = 'fully_recoverable';
    } else if (restoreMatched) {
      // Preserve legitimate forensic/isolated/lockdown restore evidence without fabricating app recovery or upgrading to fully_recoverable
      nextAssurance = 'restore_tested';
    } else {
      nextAssurance = 'integrity_verified';
    }

    if (run) {
      if (verified) {
        if (deep) {
          run.lastVerifiedAt = nowIso;
          if (manifestSha256) {
            run.verifiedManifestSha256 = manifestSha256;
          }
          run.productionReopeningAuthorized = preservedReopening;
          run.evidence = {
            artifactIntegrityVerified: true,
            artifactIntegrityVerifiedAt: nowIso,
            ...(manifestSha256 ? { artifactIntegrityManifestSha256: manifestSha256 } : {}),
            isolatedRestoreVerified: restoreMatched,
            ...(restoreMatched && prevEvidence?.isolatedRestoreVerifiedAt
              ? { isolatedRestoreVerifiedAt: prevEvidence.isolatedRestoreVerifiedAt }
              : {}),
            ...(restoreMatched && prevEvidence?.isolatedRestoreManifestSha256
              ? { isolatedRestoreManifestSha256: prevEvidence.isolatedRestoreManifestSha256 }
              : {}),
            ...(restoreMatched && prevEvidence?.isolatedRestoreRunId
              ? { isolatedRestoreRunId: prevEvidence.isolatedRestoreRunId }
              : {}),
            securityLockdownApplied: preservedSecurityLockdown,
            reconciliationApplied: preservedReconciliation,
            ...(preservedReconciliation && prevEvidence?.reconciliationLedgerId
              ? { reconciliationLedgerId: prevEvidence.reconciliationLedgerId }
              : {}),
            ...(preservedReconciliation && prevEvidence?.reconciledApprovedOwners
              ? { reconciledApprovedOwners: prevEvidence.reconciledApprovedOwners }
              : {}),
            applicationRecoveryVerified: preservedAppRecovery,
            ...(preservedAppRecovery && prevEvidence?.applicationRecoveryVerifiedAt
              ? { applicationRecoveryVerifiedAt: prevEvidence.applicationRecoveryVerifiedAt }
              : {}),
            ...(preservedAppRecovery && prevEvidence?.applicationRecoveryEvidenceId
              ? { applicationRecoveryEvidenceId: prevEvidence.applicationRecoveryEvidenceId }
              : {}),
            productionReopeningAuthorized: preservedReopening,
            ...(preservedReopening && prevEvidence?.reopeningAuthorizationId
              ? { reopeningAuthorizationId: prevEvidence.reopeningAuthorizationId }
              : {}),
            ...(preservedReopening && prevEvidence?.reopeningAuthorizedAt
              ? { reopeningAuthorizedAt: prevEvidence.reopeningAuthorizedAt }
              : {}),
          };
          run.assuranceLevel = nextAssurance;
          if (run.state !== 'verified') {
            run.state = 'verified';
          }
          delete run.errorCode;
          delete run.errorMessage;
        } else {
          // Shallow verification NEVER marks an incomplete/failed backup as verified and NEVER sets integrity_verified
          if (run.state === 'uploaded' || run.state === 'verification_pending') {
            run.assuranceLevel = 'shallow_checked';
          }
        }
      } else {
        // Invalidate ALL stale verification/recoverability/restore evidence on ANY failure
        delete run.lastVerifiedAt;
        delete run.verifiedManifestSha256;
        delete run.lastRestoreTestedAt;
        delete run.restoreTestedManifestSha256;
        delete run.restoreRunId;
        run.restoreReconciled = false;
        run.restoreProductionActivationAllowed = false;
        run.productionReopeningAuthorized = false;
        run.evidence = {
          artifactIntegrityVerified: false,
          isolatedRestoreVerified: false,
          securityLockdownApplied: false,
          reconciliationApplied: false,
          applicationRecoveryVerified: false,
          productionReopeningAuthorized: false,
        };
        run.assuranceLevel = 'none';
        run.state = 'failed';
        run.errorCode = 'VERIFICATION_FAILED';
        run.errorMessage = failures[0] ?? 'Backup verification failed.';
      }
      run.updatedAt = nowIso;
      upsertRunRecord(state, { ...run });
    }

    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: verified ? 'info' : 'critical',
      eventType: verified ? 'BACKUP_VERIFY_PASSED' : 'BACKUP_VERIFY_FAILED',
      backupId,
      message: verified
        ? `Backup ${backupId} passed ${deep ? 'deep' : 'shallow'} check (${checkedObjects} objects, assurance=${nextAssurance}).`
        : `Backup ${backupId} failed verification: ${failures[0]}`,
    });
    saveOperationalState(config.stateDir, state, lock);

    return {
      backupId,
      verified,
      deep,
      assuranceLevel: nextAssurance,
      ...(manifestSha256 ? { manifestSha256 } : {}),
      checkedObjects,
      failures,
      ...(manifest ? { manifest } : {}),
    };
  } finally {
    detachAccounting?.();
    if (stagingDir) {
      try {
        zeroAndRemoveDir(stagingDir);
      } catch {
        // Ignore cleanup errors
      }
    }
    if (ownedLock) {
      ownedLock.release();
    }
  }
}
