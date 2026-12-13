import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emitSanitizedAlert } from './alerting';
import {
  verifyApplicationRecoveryEvidence,
  verifyReopeningAuthorization,
} from './appRecovery';
import {
  checkPreNetworkBudgetGate,
  createExecutionTimeCostGuards,
  validateRemoteProviderAuthorization,
} from './costPreflight';
import { decryptArtifact, decryptFileStreaming, sha256Hex } from './crypto';
import { inspectSqliteSnapshotDatabase } from './d1Snapshot';
import type { AuthorizationAuthority, KeyManager, ResolvedAuthorizationKey } from './keyManager';
import { acquireExclusiveLock, type AcquiredLock } from './locking';
import type { BackupLogger } from './logger';
import { computeManifestSha256, verifyManifestSignature, type EncryptedInventoryPayload } from './manifest';
import {
  createIsolatedRestoreTargetDir,
  createPrivateStagingDir,
  lstatIfExists,
  resolveStrictlyInsideBase,
  writeFileExclusiveOrAtomic,
  zeroAndRemoveDir,
} from './pathSafety';
import {
  runPostRestoreSecurityReconciliation,
  type PostRestoreReconciliationReport,
} from './reconcile';
import {
  createDurableRequestAccountant,
  loadOperationalState,
  recordConsumedReconciliationLedger,
  saveOperationalState,
  SINGLE_HOST_ANTI_REPLAY_LIMITATION,
  upsertRunRecord,
  wrapDestinationWithDurableAccounting,
  type HookableStorageDestination,
} from './state';
import { createLocalVaultDestination, type BackupStorageDestination } from './storageLocal';
import { createOciObjectStorageDestination } from './storageOci';
import type {
  AssuranceLevel,
  BackupConfig,
  RemoteProviderUsageEvidence,
  RestoreAssuranceEvidence,
  RuntimeEnvironment,
  SignedApplicationRecoveryEvidence,
  SignedManifestDocument,
  SignedRemoteProviderUsageEvidence,
  SignedReopeningAuthorization,
  SignedSecurityReconciliationLedger,
  SignedTrustedCurrentAdminRoster,
  TrustedAdminRosterEntry,
} from './types';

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
  reconciliationLedger?: SignedSecurityReconciliationLedger;
  signedCurrentAdminRoster?: SignedTrustedCurrentAdminRoster;
  authorizationAuthority?: AuthorizationAuthority;
  targetEnvironment?: RuntimeEnvironment;
  expectedSourceEnvironment?: RuntimeEnvironment;
  /** @deprecated Unauthenticated arrays are rejected by reconciliation. */
  trustedCurrentAdminRoster?: TrustedAdminRosterEntry[];
  remoteProviderUsageEvidence?: SignedRemoteProviderUsageEvidence | RemoteProviderUsageEvidence;
  resolveUsageAuthKey?: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment
  ) => ResolvedAuthorizationKey;
  expectedUsageEnvironment?: RuntimeEnvironment;
  requireProviderEvidence?: boolean;
  productionReauth?: boolean;
  applicationRecoveryEvidence?: SignedApplicationRecoveryEvidence;
  reopeningAuthorization?: SignedReopeningAuthorization;
  expectedApplicationIdentity?: string;
  verifyApplicationRecoveryFn?: (ctx: {
    backupId: string;
    manifestSha256: string;
    restoreRunId: string;
    targetEnvironment: RuntimeEnvironment;
    targetDir: string;
    restoredSqlitePath: string;
  }) => Promise<SignedApplicationRecoveryEvidence> | SignedApplicationRecoveryEvidence;
  erasedEnquiryIds?: string[];
  repoRoot?: string;
  repoMigrationsDir?: string;
  destinationOverride?: BackupStorageDestination;
  activeLock?: AcquiredLock;
  nowUtc?: string;
  nowUtcProvider?: () => string;
  simulateCrashAfterLedgerCommitBeforeReceipt?: boolean;
}

export interface RestoreBackupResult {
  backupId: string;
  restoreRunId: string;
  restoreReconciled: boolean;
  manifestSha256: string;
  targetDir: string;
  restoredSqlitePath: string;
  restoredPublicCmsFiles: number;
  restoredPrivateFiles: number;
  isolatedWithdrawnFiles: number;
  schemaFingerprintMatch: boolean;
  tableCountMatch: boolean;
  preReconcileDigestsMatch: boolean;
  dataRestoredIsolated: true;
  productionActivationAllowed: boolean;
  productionReopeningAuthorized: boolean;
  assuranceLevel: AssuranceLevel;
  activationBlockedReason: string | null;
  reconciliationReport: PostRestoreReconciliationReport | null;
  evidence: RestoreAssuranceEvidence;
  verificationReceiptPath: string;
  elapsedMs: number;
}

async function downloadToFile(params: {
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
    throw new BackupRestoreError(
      'MAX_RUN_BYTES_EXCEEDED',
      `Restored blob "${params.key}" (${res.data.length} B) exceeds BACKUP_MAX_RUN_BYTES (${params.maxBytes} B).`
    );
  }
  writeFileExclusiveOrAtomic(params.outPath, res.data, 0o600);
  return {
    requestsUsed: res.requestsUsed,
    byteSize: res.data.length,
    sha256: sha256Hex(res.data),
  };
}

export async function restoreBackupToIsolatedTarget(
  options: RestoreBackupOptions
): Promise<RestoreBackupResult> {
  const startedMs = Date.now();
  const { config, keyManager, logger, backupId } = options;
  const restoreRunId = `rst-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = options.nowUtc ?? new Date().toISOString();

  if (!options.confirmIsolatedRestore) {
    throw new BackupRestoreError(
      'RESTORE_CONFIRMATION_REQUIRED',
      'Safe restore requires explicit --confirm-isolated-restore confirmation.'
    );
  }

  const protectedPaths = [
    config.localVaultDir,
    config.stateDir,
    ...(config.keystorePath ? [config.keystorePath] : []),
  ];
  const safeTargetDir = createIsolatedRestoreTargetDir(
    options.targetDir,
    options.repoRoot ?? process.cwd(),
    { protectedPaths }
  );

  const ownedLock = options.activeLock
    ? null
    : acquireExclusiveLock({
        stateDir: config.stateDir,
        runId: `restore-${backupId}-${crypto.randomUUID().slice(0, 8)}`,
        operation: 'restore',
      });
  const lock = options.activeLock ?? ownedLock!;

  let stagingDir: string | null = null;
  let detachAccounting: (() => void) | undefined;
  const inProgressMarkerPath = path.join(safeTargetDir, '.restore-in-progress.json');
  const repoMigrationsDir = path.resolve(
    options.repoMigrationsDir ?? path.join(process.cwd(), 'workers/suvra-api/migrations')
  );
  const nowProvider = options.nowUtcProvider ?? (() => nowIso);

  try {
    const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
    const guards = createExecutionTimeCostGuards({
      config,
      state,
      operation: 'restore',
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
    });
    const accountant = createDurableRequestAccountant({
      config,
      state,
      activeLock: lock,
      executionTimeGuard: guards.executionTimeGuard,
      storageBudgetGuard: guards.storageBudgetGuard,
      nowUtcProvider: nowProvider,
    });

    // Pre-network budget & remote provider authorization gate BEFORE any destination I/O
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
      operation: 'restore',
      nowIso: nowProvider(),
    });
    if (!preNetGate.allowed) {
      throw new BackupRestoreError(
        preNetGate.reasonCode ?? 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED',
        preNetGate.reasonMessage ?? 'Restore blocked by pre-network budget/provider gate.'
      );
    }

    writeFileExclusiveOrAtomic(
      inProgressMarkerPath,
      JSON.stringify({ backupId, restoreRunId, startedAtUtc: nowIso, status: 'in_progress' }),
      0o600
    );

    const rawDestination: HookableStorageDestination =
      options.destinationOverride ??
      (config.storageProvider === 'oci'
        ? createOciObjectStorageDestination({ config, logger })
        : createLocalVaultDestination(config.localVaultDir));
    const accountedDest = wrapDestinationWithDurableAccounting({
      destination: rawDestination,
      accountant,
    });
    detachAccounting = accountedDest.detach;
    const destination = accountedDest.destination;

    stagingDir = createPrivateStagingDir('suvra-b09-restore-');

    // Fetch & authenticate manifest
    const manifestKey = `manifests/${backupId}.manifest.json`;
    const mRes = await destination.getObject(manifestKey);
    const signedDoc = JSON.parse(mRes.data.toString('utf8')) as SignedManifestDocument;
    const manifest = verifyManifestSignature(signedDoc, (kId) => keyManager.getKeyById(kId));
    const manifestSha256 = computeManifestSha256(signedDoc);

    const estimatedDownloadRequests = 3 + manifest.r2.vaultArtifactIndex.length;
    const providerAuth = validateRemoteProviderAuthorization({
      config,
      state,
      projectedRunBytes: 0,
      projectedRunRequests: estimatedDownloadRequests,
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
      operation: 'restore',
      nowIso: nowProvider(),
    });
    if (!providerAuth.allowed) {
      throw new BackupRestoreError(
        providerAuth.reasonCode ?? 'REMOTE_AUTHORIZATION_FAILED',
        providerAuth.reasonMessage ?? 'Remote restore authorization check failed.'
      );
    }

    // Fetch & stream-decrypt D1 snapshot
    const d1Ref = manifest.d1.encryptedSnapshot;
    const d1EncPath = path.join(stagingDir, 'd1.enc');
    const dlD1 = await downloadToFile({
      destination,
      key: d1Ref.vaultKey,
      outPath: d1EncPath,
      maxBytes: config.maxRunBytes,
    });
    if (dlD1.sha256 !== d1Ref.ciphertextSha256) {
      throw new BackupRestoreError('D1_CIPHERTEXT_HASH_MISMATCH', 'D1 backup blob ciphertext SHA-256 mismatch.');
    }

    const stagedDbPath = path.join(stagingDir, 'restored-d1.sqlite');
    const decD1 = await decryptFileStreaming({
      inputPath: d1EncPath,
      outputPath: stagedDbPath,
      expectedArtifactId: d1Ref.opaqueId,
      expectedScope: 'd1',
      resolveKey: (kId) => keyManager.getKeyById(kId),
      maxOutputBytes: config.maxRunBytes,
    });
    if (decD1.plaintextSha256 !== d1Ref.plaintextSha256) {
      throw new BackupRestoreError('D1_PLAINTEXT_HASH_MISMATCH', 'D1 backup plaintext SHA-256 mismatch.');
    }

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

    // Prepare isolated target directories & write verified D1 SQLite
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

    // Fetch & verify encrypted R2 inventory + stream-decrypt each R2 media object
    const invRef = manifest.r2.encryptedInventory;
    const invObj = await destination.getObject(invRef.vaultKey);
    if (sha256Hex(invObj.data) !== invRef.ciphertextSha256) {
      throw new BackupRestoreError('INVENTORY_CIPHERTEXT_HASH_MISMATCH', 'R2 inventory ciphertext SHA-256 mismatch.');
    }
    const decInv = decryptArtifact(invObj.data, {
      expectedArtifactId: invRef.opaqueId,
      expectedScope: 'manifest_inventory',
      resolveKey: (kId) => keyManager.getKeyById(kId),
      maxOutputBytes: config.maxRunBytes,
    });
    const invPayload = JSON.parse(decInv.plaintext.toString('utf8')) as EncryptedInventoryPayload;
    if (invPayload.entries.length !== manifest.r2.vaultArtifactIndex.length) {
      throw new BackupRestoreError('INVENTORY_COUNT_MISMATCH', 'Restored inventory length differs from manifest index.');
    }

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

      const blobEncPath = path.join(stagingDir, `r2-${crypto.randomUUID()}.enc`);
      try {
        const dlBlob = await downloadToFile({
          destination,
          key: entry.encryptedRef.vaultKey,
          outPath: blobEncPath,
          maxBytes: config.maxRunBytes,
        });
        if (dlBlob.sha256 !== entry.encryptedRef.ciphertextSha256) {
          throw new BackupRestoreError(
            'R2_CIPHERTEXT_HASH_MISMATCH',
            `R2 ciphertext SHA-256 mismatch for vault artifact ${entry.encryptedRef.opaqueId}.`
          );
        }

        const decBlob = await decryptFileStreaming({
          inputPath: blobEncPath,
          outputPath: destPath,
          expectedArtifactId: entry.encryptedRef.opaqueId,
          expectedScope: entry.scope,
          resolveKey: (kId) => keyManager.getKeyById(kId),
          maxOutputBytes: config.maxRunBytes,
        });
        if (decBlob.plaintextSha256 !== entry.plaintextSha256) {
          throw new BackupRestoreError(
            'R2_PLAINTEXT_HASH_MISMATCH',
            `R2 decrypted SHA-256 mismatch for object key ${entry.objectKey}.`
          );
        }
      } finally {
        const st = lstatIfExists(blobEncPath);
        if (st && st.isFile() && !st.isSymbolicLink()) {
          try {
            fs.unlinkSync(blobEncPath);
          } catch {
            // Ignore temp cleanup
          }
        }
      }
    }

    const restoreReconciled = options.reconcile !== false;
    const defaultEnv: RuntimeEnvironment = config.mode === 'remote' ? 'production' : 'local';
    const targetEnvironment: RuntimeEnvironment = options.targetEnvironment ?? defaultEnv;
    const expectedSourceEnvironment: RuntimeEnvironment =
      options.expectedSourceEnvironment ?? (manifest.mode === 'remote' ? 'production' : 'local');

    // Fail-closed Post-Restore Security Reconciliation
    const reconciliationReport = !restoreReconciled
      ? null
      : runPostRestoreSecurityReconciliation({
          restoredSqlitePath,
          ...(options.reconciliationLedger ? { reconciliationLedger: options.reconciliationLedger } : {}),
          ...(options.signedCurrentAdminRoster
            ? { signedCurrentAdminRoster: options.signedCurrentAdminRoster }
            : {}),
          ...(options.authorizationAuthority
            ? {
                resolveAuthKey: (kId: string, expectedEnv: RuntimeEnvironment) =>
                  options.authorizationAuthority!.verifyAuthorityKey(
                    kId,
                    expectedEnv,
                    'reconciliation_authorization'
                  ),
              }
            : {}),
          expectedSourceEnvironment,
          expectedTargetEnvironment: targetEnvironment,
          expectedBackupId: backupId,
          expectedManifestSha256: manifestSha256,
          ...(state.reconciliationSecurity ? { antiRollbackState: state.reconciliationSecurity } : {}),
          ...(options.trustedCurrentAdminRoster !== undefined
            ? { trustedCurrentAdminRoster: options.trustedCurrentAdminRoster }
            : {}),
          ...(options.productionReauth !== undefined ? { productionReauth: options.productionReauth } : {}),
          ...(options.erasedEnquiryIds ? { erasedEnquiryIds: options.erasedEnquiryIds } : {}),
          nowUtc: nowIso,
        });

    if (
      reconciliationReport?.currentLedgerVerified &&
      reconciliationReport.currentLedgerId &&
      reconciliationReport.ledgerRevision
    ) {
      recordConsumedReconciliationLedger({
        state,
        environment: targetEnvironment,
        ledgerId: reconciliationReport.currentLedgerId,
        ledgerRevision: reconciliationReport.ledgerRevision,
        ...(reconciliationReport.rosterRevision !== undefined
          ? { rosterRevision: reconciliationReport.rosterRevision }
          : {}),
        backupId,
        consumedAtUtc: nowIso,
      });
      // Durably commit ledger consumption BEFORE emitting any authorization receipt or activation-ready output
      saveOperationalState(config.stateDir, state, lock);
      if (options.simulateCrashAfterLedgerCommitBeforeReceipt) {
        throw new BackupRestoreError(
          'SIMULATED_CRASH_AFTER_LEDGER_COMMIT',
          'Simulated process termination after durable ledger consumption commit and before receipt generation.'
        );
      }
    }

    const productionActivationAllowed = reconciliationReport?.productionActivationAllowed ?? false;
    const activationBlockedReason = reconciliationReport
      ? reconciliationReport.activationBlockedReason
      : 'SECURITY_RECONCILIATION_BYPASSED_FORENSIC_MODE';

    // Compute exact verified Owners who survived current roster & ledger checks (needed for separate reopening approval)
    let reconciledApprovedOwners: Array<{ id: string; email: string }> | undefined;
    if (
      productionActivationAllowed &&
      options.reconciliationLedger &&
      options.signedCurrentAdminRoster
    ) {
      const deactivatedIds = new Set(options.reconciliationLedger.ledger.deactivatedAdminIds);
      const deactivatedEmails = new Set(
        options.reconciliationLedger.ledger.deactivatedAdminEmails.map((e) => e.trim().toLowerCase())
      );
      const rosterById = new Map(
        options.signedCurrentAdminRoster.roster.admins.map((a) => [a.id, a])
      );
      reconciledApprovedOwners = options.reconciliationLedger.ledger.approvedOwnerIdentities
        .filter((o) => {
          if (deactivatedIds.has(o.id) || deactivatedEmails.has(o.email.trim().toLowerCase())) {
            return false;
          }
          const r = rosterById.get(o.id);
          return Boolean(
            r &&
              r.role === 'owner' &&
              r.isActive &&
              !r.revoked &&
              r.explicitRecoveryAuthorized &&
              r.environment === targetEnvironment
          );
        })
        .map((o) => ({ id: o.id, email: o.email }));
    }

    // Layer 5: Actual Application-Level Recovery Verification (never assumed from SQLite or reconciliation alone)
    const suppliedSignedAppEvidence = options.verifyApplicationRecoveryFn
      ? await options.verifyApplicationRecoveryFn({
          backupId,
          manifestSha256,
          restoreRunId,
          targetEnvironment,
          targetDir: safeTargetDir,
          restoredSqlitePath,
        })
      : options.applicationRecoveryEvidence;

    let applicationRecoveryVerified = false;
    let applicationRecoveryVerifiedAt: string | undefined;
    let applicationRecoveryEvidenceId: string | undefined;
    if (suppliedSignedAppEvidence) {
      if (!options.authorizationAuthority) {
        throw new BackupRestoreError(
          'MISSING_AUTHORIZATION_AUTHORITY',
          'AuthorizationAuthority is required to verify signed application recovery evidence.'
        );
      }
      const verifiedAppEv = verifyApplicationRecoveryEvidence(
        suppliedSignedAppEvidence,
        (kId, env) =>
          options.authorizationAuthority!.verifyAuthorityKey(
            kId,
            env,
            'application_recovery_evidence'
          ),
        {
          expectedBackupId: backupId,
          expectedManifestSha256: manifestSha256,
          expectedRestoreRunId: restoreRunId,
          expectedTargetEnvironment: targetEnvironment,
          ...(options.expectedApplicationIdentity
            ? { expectedApplicationIdentity: options.expectedApplicationIdentity }
            : {}),
          nowUtc: nowProvider(),
        }
      );
      applicationRecoveryVerified = true;
      applicationRecoveryVerifiedAt = verifiedAppEv.verifiedAtUtc;
      applicationRecoveryEvidenceId = verifiedAppEv.evidenceId;
    }

    // Layer 6: Independent Production Reopening Authorization (separate explicit signed gate after technical recovery)
    let productionReopeningAuthorized = false;
    let reopeningAuthorizationId: string | undefined;
    let reopeningAuthorizedAt: string | undefined;
    if (options.reopeningAuthorization) {
      if (!restoreReconciled || !reconciliationReport?.currentLedgerVerified || !reconciliationReport.currentLedgerId) {
        throw new BackupRestoreError(
          'REOPENING_BLOCKED_WITHOUT_RECONCILIATION',
          'Production reopening requires verified post-restore security reconciliation first.'
        );
      }
      if (!productionActivationAllowed) {
        throw new BackupRestoreError(
          'REOPENING_BLOCKED_WITHOUT_OWNER_REAUTH',
          `Production reopening blocked: ${activationBlockedReason ?? 'reconciliation not approved'}.`
        );
      }
      if (!applicationRecoveryVerified || !applicationRecoveryEvidenceId) {
        throw new BackupRestoreError(
          'REOPENING_BLOCKED_WITHOUT_APP_RECOVERY',
          'Production reopening requires verified application recovery evidence first.'
        );
      }
      if (!options.authorizationAuthority) {
        throw new BackupRestoreError(
          'MISSING_AUTHORIZATION_AUTHORITY',
          'AuthorizationAuthority is required to verify signed reopening authorization.'
        );
      }
      const verifiedReopen = verifyReopeningAuthorization(
        options.reopeningAuthorization,
        (kId, env) =>
          options.authorizationAuthority!.verifyAuthorityKey(kId, env, 'reopening_authorization'),
        {
          expectedBackupId: backupId,
          expectedManifestSha256: manifestSha256,
          expectedRestoreRunId: restoreRunId,
          expectedApplicationRecoveryEvidenceId: applicationRecoveryEvidenceId,
          expectedReconciliationLedgerId: reconciliationReport.currentLedgerId,
          expectedTargetEnvironment: targetEnvironment,
          approvedOwners: reconciledApprovedOwners ?? [],
          nowUtc: nowProvider(),
        }
      );
      productionReopeningAuthorized = true;
      reopeningAuthorizationId = verifiedReopen.authorizationId;
      reopeningAuthorizedAt = nowProvider();
    }

    const run = state.runs.find((r) => r.backupId === backupId);
    const verifiedSameManifest =
      Boolean(run) &&
      run!.state === 'verified' &&
      Boolean(run!.lastVerifiedAt) &&
      run!.verifiedManifestSha256 === manifestSha256;

    const securityLockdownApplied = restoreReconciled;
    const reconciliationApplied = Boolean(reconciliationReport?.currentLedgerVerified);

    const evidence: RestoreAssuranceEvidence = {
      artifactIntegrityVerified: verifiedSameManifest,
      ...(run?.lastVerifiedAt ? { artifactIntegrityVerifiedAt: run.lastVerifiedAt } : {}),
      ...(run?.verifiedManifestSha256 ? { artifactIntegrityManifestSha256: run.verifiedManifestSha256 } : {}),
      isolatedRestoreVerified: true,
      isolatedRestoreVerifiedAt: nowIso,
      isolatedRestoreManifestSha256: manifestSha256,
      isolatedRestoreRunId: restoreRunId,
      securityLockdownApplied,
      reconciliationApplied,
      ...(reconciliationReport?.currentLedgerId
        ? { reconciliationLedgerId: reconciliationReport.currentLedgerId }
        : {}),
      ...(reconciledApprovedOwners ? { reconciledApprovedOwners } : {}),
      applicationRecoveryVerified,
      ...(applicationRecoveryVerifiedAt ? { applicationRecoveryVerifiedAt } : {}),
      ...(applicationRecoveryEvidenceId ? { applicationRecoveryEvidenceId } : {}),
      productionReopeningAuthorized,
      ...(reopeningAuthorizationId ? { reopeningAuthorizationId } : {}),
      ...(reopeningAuthorizedAt ? { reopeningAuthorizedAt } : {}),
    };

    const assuranceLevel: AssuranceLevel =
      restoreReconciled &&
      verifiedSameManifest &&
      evidence.isolatedRestoreVerified &&
      evidence.securityLockdownApplied &&
      evidence.reconciliationApplied &&
      evidence.applicationRecoveryVerified
        ? 'fully_recoverable'
        : 'restore_tested';

    const elapsedMs = Date.now() - startedMs;

    if (run) {
      run.lastRestoreTestedAt = nowIso;
      run.restoreTestedManifestSha256 = manifestSha256;
      run.restoreRunId = restoreRunId;
      run.restoreReconciled = restoreReconciled;
      run.restoreProductionActivationAllowed = productionActivationAllowed;
      run.productionReopeningAuthorized = productionReopeningAuthorized;
      run.evidence = evidence;
      // Forensic, lockdown-only, or unverified-application restores MUST NEVER receive fully_recoverable
      run.assuranceLevel = assuranceLevel;
      run.updatedAt = nowIso;
      upsertRunRecord(state, { ...run });
    }
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: 'info',
      eventType: 'BACKUP_RESTORE_DRILL_PASSED',
      backupId,
      message: `Isolated restore completed for ${backupId} (reconciled=${restoreReconciled}, ledgerApplied=${reconciliationApplied}, appVerified=${applicationRecoveryVerified}, reopeningAuthorized=${productionReopeningAuthorized}, assurance=${assuranceLevel}, reason=${activationBlockedReason ?? 'approved'}).`,
      metadata: {
        elapsedMs,
        restoreReconciled,
        securityLockdownApplied,
        reconciliationApplied,
        applicationRecoveryVerified,
        productionActivationAllowed,
        productionReopeningAuthorized,
        restoredPublicCmsFiles,
        restoredPrivateFiles,
        isolatedWithdrawnFiles,
      },
    });
    // Persist full operational & anti-replay state BEFORE writing final verification receipt
    saveOperationalState(config.stateDir, state, lock);

    // Remove in-progress marker & emit final verification receipt AFTER durable state commit
    if (lstatIfExists(inProgressMarkerPath)) {
      fs.unlinkSync(inProgressMarkerPath);
    }

    const verificationReceiptPath = path.join(safeTargetDir, 'restore-verification.json');
    const receipt = {
      backupId,
      restoreRunId,
      restoreReconciled,
      manifestSha256,
      restoredAtUtc: nowIso,
      elapsedMs,
      antiReplayAuthorityScope: 'single_host_local',
      antiReplayLimitation: SINGLE_HOST_ANTI_REPLAY_LIMITATION,
      schemaFingerprintMatch,
      tableCountMatch,
      preReconcileDigestsMatch,
      dataRestoredIsolated: true,
      assuranceLevel,
      productionActivationAllowed,
      productionReopeningAuthorized,
      activationBlockedReason,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
      evidence,
      reconciliationReport,
    };
    writeFileExclusiveOrAtomic(verificationReceiptPath, JSON.stringify(receipt, null, 2), 0o600);

    logger.info('BACKUP_RESTORE_COMPLETED', {
      backupId,
      restoreRunId,
      restoreReconciled,
      assuranceLevel,
      elapsedMs,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
      productionActivationAllowed,
      productionReopeningAuthorized,
    });

    return {
      backupId,
      restoreRunId,
      restoreReconciled,
      manifestSha256,
      targetDir: safeTargetDir,
      restoredSqlitePath,
      restoredPublicCmsFiles,
      restoredPrivateFiles,
      isolatedWithdrawnFiles,
      schemaFingerprintMatch,
      tableCountMatch,
      preReconcileDigestsMatch,
      dataRestoredIsolated: true,
      productionActivationAllowed,
      productionReopeningAuthorized,
      assuranceLevel,
      activationBlockedReason,
      reconciliationReport,
      evidence,
      verificationReceiptPath,
      elapsedMs,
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

export function recordApplicationRecoveryVerification(params: {
  config: BackupConfig;
  authorizationAuthority: AuthorizationAuthority;
  backupId: string;
  restoreRunId: string;
  targetEnvironment: RuntimeEnvironment;
  signedApplicationRecoveryEvidence: SignedApplicationRecoveryEvidence;
  expectedApplicationIdentity?: string;
  nowUtc?: string;
  activeLock?: AcquiredLock;
}): {
  backupId: string;
  restoreRunId: string;
  assuranceLevel: AssuranceLevel;
  evidence: RestoreAssuranceEvidence;
} {
  const { config, backupId, restoreRunId, targetEnvironment } = params;
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const ownedLock = params.activeLock
    ? null
    : acquireExclusiveLock({
        stateDir: config.stateDir,
        runId: `verify-app-${backupId}-${crypto.randomUUID().slice(0, 8)}`,
        operation: 'restore',
      });
  const lock = params.activeLock ?? ownedLock!;

  try {
    const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
    const run = state.runs.find((r) => r.backupId === backupId);
    if (!run || !run.evidence || !run.evidence.isolatedRestoreVerified || !run.restoreTestedManifestSha256) {
      throw new BackupRestoreError(
        'RESTORE_EVIDENCE_MISSING',
        `Backup "${backupId}" has no recorded isolated restore evidence to attach application verification to.`
      );
    }
    if (run.restoreRunId !== restoreRunId) {
      throw new BackupRestoreError(
        'APP_RECOVERY_RESTORE_RUN_MISMATCH',
        `Restore run mismatch: latest isolated restore is "${run.restoreRunId ?? 'none'}", got "${restoreRunId}".`
      );
    }

    const verifiedAppEv = verifyApplicationRecoveryEvidence(
      params.signedApplicationRecoveryEvidence,
      (kId, env) =>
        params.authorizationAuthority.verifyAuthorityKey(kId, env, 'application_recovery_evidence'),
      {
        expectedBackupId: backupId,
        expectedManifestSha256: run.restoreTestedManifestSha256,
        expectedRestoreRunId: restoreRunId,
        expectedTargetEnvironment: targetEnvironment,
        ...(params.expectedApplicationIdentity
          ? { expectedApplicationIdentity: params.expectedApplicationIdentity }
          : {}),
        nowUtc,
      }
    );

    const nextEvidence: RestoreAssuranceEvidence = {
      ...run.evidence,
      applicationRecoveryVerified: true,
      applicationRecoveryVerifiedAt: verifiedAppEv.verifiedAtUtc,
      applicationRecoveryEvidenceId: verifiedAppEv.evidenceId,
    };

    const canBeFullyRecoverable =
      run.state === 'verified' &&
      run.restoreReconciled === true &&
      run.verifiedManifestSha256 === run.restoreTestedManifestSha256 &&
      nextEvidence.artifactIntegrityVerified &&
      nextEvidence.isolatedRestoreVerified &&
      nextEvidence.securityLockdownApplied &&
      nextEvidence.reconciliationApplied &&
      nextEvidence.applicationRecoveryVerified;

    run.evidence = nextEvidence;
    run.assuranceLevel = canBeFullyRecoverable ? 'fully_recoverable' : 'restore_tested';
    run.updatedAt = nowUtc;
    upsertRunRecord(state, { ...run });
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: 'info',
      eventType: 'BACKUP_RESTORE_DRILL_PASSED',
      backupId,
      message: `Application recovery verified for ${backupId} (restoreRunId=${restoreRunId}, evidenceId=${verifiedAppEv.evidenceId}, assurance=${run.assuranceLevel}).`,
    });
    saveOperationalState(config.stateDir, state, lock);

    return {
      backupId,
      restoreRunId,
      assuranceLevel: run.assuranceLevel,
      evidence: nextEvidence,
    };
  } finally {
    if (ownedLock) {
      ownedLock.release();
    }
  }
}

export function authorizeProductionReopening(params: {
  config: BackupConfig;
  authorizationAuthority: AuthorizationAuthority;
  backupId: string;
  restoreRunId: string;
  targetEnvironment: RuntimeEnvironment;
  signedReopeningAuthorization: SignedReopeningAuthorization;
  approvedOwnersOverride?: Array<{ id: string; email: string }>;
  nowUtc?: string;
  activeLock?: AcquiredLock;
}): {
  backupId: string;
  restoreRunId: string;
  productionReopeningAuthorized: boolean;
  reopeningAuthorizationId: string;
  assuranceLevel: AssuranceLevel;
  evidence: RestoreAssuranceEvidence;
} {
  const { config, backupId, restoreRunId, targetEnvironment } = params;
  const nowUtc = params.nowUtc ?? new Date().toISOString();
  const ownedLock = params.activeLock
    ? null
    : acquireExclusiveLock({
        stateDir: config.stateDir,
        runId: `reopen-${backupId}-${crypto.randomUUID().slice(0, 8)}`,
        operation: 'restore',
      });
  const lock = params.activeLock ?? ownedLock!;

  try {
    const state = loadOperationalState(config.stateDir, { failOnCorrupt: true });
    const run = state.runs.find((r) => r.backupId === backupId);
    if (!run || !run.evidence || !run.restoreTestedManifestSha256) {
      throw new BackupRestoreError(
        'RESTORE_EVIDENCE_MISSING',
        `Backup "${backupId}" has no recorded restore evidence.`
      );
    }
    if (run.restoreRunId !== restoreRunId) {
      throw new BackupRestoreError(
        'REOPENING_RESTORE_RUN_MISMATCH',
        `Restore run mismatch: recorded restoreRunId is "${run.restoreRunId ?? 'none'}", got "${restoreRunId}".`
      );
    }
    if (
      !run.restoreReconciled ||
      !run.evidence.reconciliationApplied ||
      !run.evidence.reconciliationLedgerId ||
      !run.restoreProductionActivationAllowed
    ) {
      throw new BackupRestoreError(
        'REOPENING_BLOCKED_WITHOUT_RECONCILIATION',
        'Production reopening requires prior reconciled restore with approved active Owner reauthorization.'
      );
    }
    if (!run.evidence.applicationRecoveryVerified || !run.evidence.applicationRecoveryEvidenceId) {
      throw new BackupRestoreError(
        'REOPENING_BLOCKED_WITHOUT_APP_RECOVERY',
        'Production reopening requires verified application recovery evidence before authorization.'
      );
    }

    const approvedOwners =
      params.approvedOwnersOverride ?? run.evidence.reconciledApprovedOwners ?? [];
    const verifiedReopen = verifyReopeningAuthorization(
      params.signedReopeningAuthorization,
      (kId, env) =>
        params.authorizationAuthority.verifyAuthorityKey(kId, env, 'reopening_authorization'),
      {
        expectedBackupId: backupId,
        expectedManifestSha256: run.restoreTestedManifestSha256,
        expectedRestoreRunId: restoreRunId,
        expectedApplicationRecoveryEvidenceId: run.evidence.applicationRecoveryEvidenceId,
        expectedReconciliationLedgerId: run.evidence.reconciliationLedgerId,
        expectedTargetEnvironment: targetEnvironment,
        approvedOwners,
        nowUtc,
      }
    );

    const nextEvidence: RestoreAssuranceEvidence = {
      ...run.evidence,
      productionReopeningAuthorized: true,
      reopeningAuthorizationId: verifiedReopen.authorizationId,
      reopeningAuthorizedAt: nowUtc,
    };
    run.evidence = nextEvidence;
    run.productionReopeningAuthorized = true;
    run.updatedAt = nowUtc;
    upsertRunRecord(state, { ...run });
    emitSanitizedAlert({
      stateDir: config.stateDir,
      state,
      severity: 'info',
      eventType: 'BACKUP_RESTORE_DRILL_PASSED',
      backupId,
      message: `Separate production reopening authorization accepted for ${backupId} (authorizationId=${verifiedReopen.authorizationId}, restoreRunId=${restoreRunId}).`,
    });
    saveOperationalState(config.stateDir, state, lock);

    return {
      backupId,
      restoreRunId,
      productionReopeningAuthorized: true,
      reopeningAuthorizationId: verifiedReopen.authorizationId,
      assuranceLevel: run.assuranceLevel,
      evidence: nextEvidence,
    };
  } finally {
    if (ownedLock) {
      ownedLock.release();
    }
  }
}
