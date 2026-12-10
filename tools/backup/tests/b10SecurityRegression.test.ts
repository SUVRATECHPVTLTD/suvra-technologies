import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { loadAndValidateBackupConfig } from '../src/config';
import {
  checkPreNetworkBudgetGate,
  evaluateCostPreflight,
  validateRemoteProviderAuthorization,
} from '../src/costPreflight';
import { sha256Hex } from '../src/crypto';
import {
  assertAuthKeystoreSeparateCustody,
  BackupKeyError,
  createInMemoryAuthorizationAuthority,
  createInMemoryKeyManager,
  loadOrCreateAuthorizationKeystore,
} from '../src/keyManager';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import { createPrivateStagingDir, PathSafetyError, zeroAndRemoveDir } from '../src/pathSafety';
import {
  MAX_RECONCILIATION_LIST_ITEMS,
  runPostRestoreSecurityReconciliation,
  SecurityReconciliationError,
  signSecurityReconciliationLedger,
  validateLedgerSchema,
  verifySecurityReconciliationLedger,
} from '../src/reconcile';
import { BackupRestoreError, restoreBackupToIsolatedTarget } from '../src/restore';
import { executeRetentionPrune, RetentionAuthError } from '../src/retention';
import { loadOperationalState, saveOperationalState } from '../src/state';
import { createLocalVaultDestination } from '../src/storageLocal';
import type {
  BackupConfig,
  RemoteProviderUsageEvidence,
  SecurityReconciliationLedger,
} from '../src/types';
import { BackupVerifyError, verifyBackupArtifactSet } from '../src/verify';

function applyRepoMigrations(sqlitePath: string) {
  const migrationsDir = path.resolve(process.cwd(), 'workers/suvra-api/migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort((a, b) => a.localeCompare(b));
  const db = new DatabaseSync(sqlitePath);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(
      `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);`
    );
    for (const file of files) {
      db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
    }
  } finally {
    db.close();
  }
}

function seedSnapshotAndR2(rootDir: string) {
  const dbPath = path.join(rootDir, 'source-d1.sqlite');
  const r2Dir = path.join(rootDir, 'source-r2');
  const now = '2026-12-09T01:00:00.000Z';

  applyRepoMigrations(dbPath);
  fs.mkdirSync(path.join(r2Dir, 'public_cms', 'articles'), { recursive: true });
  fs.mkdirSync(path.join(r2Dir, 'private_attachments', 'evidence'), { recursive: true });

  const pubImg = Buffer.from('SUVRA_B10_PUBLIC_ASSET_001');
  fs.writeFileSync(path.join(r2Dir, 'public_cms', 'articles', 'cover.png'), pubImg);

  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES
         ('adm-owner-active', 'cloudflare_access', 'sub-own1', 'https://suvra.cloudflareaccess.com', 'owner@suvra.example', 'owner', 1, ?, ?),
         ('adm-owner-inactive', 'cloudflare_access', 'sub-own2', 'https://suvra.cloudflareaccess.com', 'inactive-owner@suvra.example', 'owner', 0, ?, ?),
         ('adm-editor-only', 'cloudflare_access', 'sub-ed1', 'https://suvra.cloudflareaccess.com', 'editor@suvra.example', 'editor', 1, ?, ?)`
    ).run(now, now, now, now, now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 0, 'Welcome to Suvra Technologies.', 'Quick Answers active.', ?)`
    ).run(now);

    db.prepare(
      `INSERT INTO media_assets (
        id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized,
        declared_mime_type, sniffed_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status,
        screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at
      ) VALUES
        ('ma-b10-001', 'public_cms', 'cms_article_cover', 'standard', 'articles/cover.png', NULL, 'cover.png', 'image/png', 'image/png', 'png', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?)`
    ).run(pubImg.length, sha256Hex(pubImg), now, now, now);
  } finally {
    db.close();
  }

  return { dbPath, r2Dir, now };
}

function makeBaseLedger(overrides: Partial<SecurityReconciliationLedger> = {}): SecurityReconciliationLedger {
  return {
    ledgerFormatVersion: '2.0.0',
    ledgerId: 'ledger-b10-rev-1',
    ledgerRevision: 1,
    issuedAtUtc: '2026-12-09T02:00:00.000Z',
    expiresAtUtc: '2026-12-09T06:00:00.000Z',
    sourceEnvironment: 'local',
    targetEnvironment: 'local',
    targetBackupId: 'bkp-sample-001',
    targetManifestSha256: 'a'.repeat(64),
    deactivatedAdminIds: [],
    deactivatedAdminEmails: [],
    approvedOwnerIdentities: [
      { id: 'adm-owner-active', email: 'owner@suvra.example', role: 'owner', status: 'active' },
    ],
    explicitOwnerReauthorizedAdminIds: ['adm-owner-active'],
    revokedClientAuthorizationIds: [],
    erasedEnquiryIds: [],
    ...overrides,
  };
}

describe('B10.1 Final Security Release Gates (Sections 13–17)', () => {
  test('[Sec 13] Rejects expired, future-dated, wrong-env, wrong-manifest, malformed, oversized, replayed, and rolled-back reconciliation ledgers', () => {
    const auth = createInMemoryAuthorizationAuthority();
    const key = auth.getActiveSigningKey('local');
    const nowUtc = '2026-12-09T03:00:00.000Z';

    const validLedger = makeBaseLedger();
    const validSigned = signSecurityReconciliationLedger(validLedger, key);

    // 1. Expired ledger
    const expiredSigned = signSecurityReconciliationLedger(
      makeBaseLedger({
        issuedAtUtc: '2026-12-08T01:00:00.000Z',
        expiresAtUtc: '2026-12-08T05:00:00.000Z',
      }),
      key
    );
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(expiredSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_EXPIRED'
    );

    // 2. Future-dated beyond 60s skew
    const futureSigned = signSecurityReconciliationLedger(
      makeBaseLedger({
        issuedAtUtc: '2026-12-09T03:05:00.000Z',
        expiresAtUtc: '2026-12-09T07:05:00.000Z',
      }),
      key
    );
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(futureSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_FUTURE_DATED'
    );

    // 3. TTL exceeded (> 24h)
    const longTtlSigned = signSecurityReconciliationLedger(
      makeBaseLedger({
        issuedAtUtc: '2026-12-08T00:00:00.000Z',
        expiresAtUtc: '2026-12-10T12:00:00.000Z',
      }),
      key
    );
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(longTtlSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_VALIDITY_WINDOW_TOO_LONG'
    );

    // 4. Wrong source / target environment / manifest SHA / backupId
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(validSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'staging',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_SOURCE_ENVIRONMENT_MISMATCH'
    );

    assert.throws(
      () =>
        verifySecurityReconciliationLedger(validSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'production',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_TARGET_ENVIRONMENT_MISMATCH'
    );

    assert.throws(
      () =>
        verifySecurityReconciliationLedger(validSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: 'b'.repeat(64),
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_MANIFEST_MISMATCH'
    );

    // 5. Malformed item & oversized list rejection
    assert.throws(
      () => validateLedgerSchema(makeBaseLedger({ deactivatedAdminIds: ['bad\u0000id'] })),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'INVALID_LEDGER_ITEM_FORMAT'
    );
    assert.throws(
      () =>
        signSecurityReconciliationLedger(
          makeBaseLedger({ deactivatedAdminIds: ['bad\u0007id'] }),
          key
        ),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'INVALID_LEDGER_ITEM_FORMAT'
    );

    const tooManyIds = Array.from({ length: MAX_RECONCILIATION_LIST_ITEMS + 1 }, (_, i) => `id-${i}`);
    assert.throws(
      () =>
        signSecurityReconciliationLedger(makeBaseLedger({ erasedEnquiryIds: tooManyIds }), key),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_SIZE_LIMIT_EXCEEDED'
    );

    // 6. Replay and revision rollback protection
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(validSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          antiRollbackState: {
            highestAcceptedRevisionByEnv: { local: 0 },
            consumedProductionLedgerIds: {
              [validLedger.ledgerId]: {
                consumedAtUtc: '2026-12-09T02:30:00.000Z',
                backupId: validLedger.targetBackupId,
                environment: 'local',
                revision: 1,
              },
            },
          },
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_REPLAY_DETECTED'
    );

    const olderRevisionSigned = signSecurityReconciliationLedger(
      makeBaseLedger({ ledgerId: 'ledger-rev-2', ledgerRevision: 2 }),
      key
    );
    assert.throws(
      () =>
        verifySecurityReconciliationLedger(olderRevisionSigned, (id, env) => auth.verifyAuthorityKey(id, env), {
          expectedSourceEnvironment: 'local',
          expectedTargetEnvironment: 'local',
          expectedBackupId: validLedger.targetBackupId,
          expectedManifestSha256: validLedger.targetManifestSha256,
          antiRollbackState: {
            highestAcceptedRevisionByEnv: { local: 5 },
            consumedProductionLedgerIds: {},
          },
          nowUtc,
        }),
      (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_ROLLBACK_DETECTED'
    );
  });

  test('[Sec 14 & 15] Rejects Editor-only recovery, inactive/revoked owners, historical role mismatches, and backup-key misuse', () => {
    const tmp = createPrivateStagingDir('suvra-b10-sec14-');
    try {
      const { dbPath } = seedSnapshotAndR2(tmp);
      const auth = createInMemoryAuthorizationAuthority();
      const backupKm = createInMemoryKeyManager();
      const nowUtc = '2026-12-09T03:00:00.000Z';
      const manifestSha = 'c'.repeat(64);
      const backupId = 'bkp-b10-001';

      // Sec 15: Separate custody enforcement
      assert.throws(
        () =>
          assertAuthKeystoreSeparateCustody(path.join(tmp, 'vault', 'auth.json'), {
            vaultDir: path.join(tmp, 'vault'),
          }),
        PathSafetyError
      );
      assert.throws(
        () =>
          assertAuthKeystoreSeparateCustody(path.join(tmp, 'backup.ks.json'), {
            backupKeystorePath: path.join(tmp, 'backup.ks.json'),
          }),
        PathSafetyError
      );

      // Ordinary backup encryption key CANNOT verify reconciliation ledgers
      const validSigned = signSecurityReconciliationLedger(
        makeBaseLedger({ targetBackupId: backupId, targetManifestSha256: manifestSha }),
        auth.getActiveSigningKey('local')
      );
      const backupKey = backupKm.getActiveKey();
      assert.throws(
        () =>
          signSecurityReconciliationLedger(
            makeBaseLedger({ targetBackupId: backupId, targetManifestSha256: manifestSha }),
            {
              authorizationKeyId: backupKey.keyId,
              hmacKey: backupKey.manifestMacKey,
              environment: 'local',
              purpose: 'backup_encryption' as unknown as 'reconciliation_authorization',
              status: 'active',
              createdAt: nowUtc,
            }
          ),
        (e: Error) => e instanceof SecurityReconciliationError && e.code === 'INVALID_AUTHORIZATION_KEY'
      );

      // File-backed authorization key rotation & revocation check
      const authPath = path.join(tmp, 'keys', 'auth.keystore.json');
      const fileAuth = loadOrCreateAuthorizationKeystore(authPath, {
        createIfMissing: true,
        environment: 'local',
        vaultDirForCustodyCheck: path.join(tmp, 'vault'),
        backupKeystorePathForCustodyCheck: path.join(tmp, 'keys', 'backup.keystore.json'),
      });
      const firstId = fileAuth.listKeyMetadata()[0]!.authorizationKeyId;
      const rotated = fileAuth.rotateKey('suvra-auth-local-v2', 'local');
      assert.equal(rotated.authorizationKeyId, 'suvra-auth-local-v2');
      fileAuth.revokeKey(firstId, 'Test rotation cleanup');
      assert.throws(
        () => fileAuth.verifyAuthorityKey(firstId, 'local'),
        (e: Error) => e instanceof BackupKeyError && e.code === 'AUTH_KEY_REVOKED'
      );

      // Sec 14a: Editor-only recovery attempt MUST be blocked & lock down ALL admins
      const editorDb = path.join(tmp, 'ed-db.sqlite');
      fs.copyFileSync(dbPath, editorDb);
      const editorSigned = signSecurityReconciliationLedger(
        makeBaseLedger({
          targetBackupId: backupId,
          targetManifestSha256: manifestSha,
          approvedOwnerIdentities: [
            { id: 'adm-editor-only', email: 'editor@suvra.example', role: 'owner', status: 'active' },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-editor-only'],
        }),
        auth.getActiveSigningKey('local')
      );
      const editorReport = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: editorDb,
        reconciliationLedger: editorSigned,
        resolveAuthKey: (id, env) => auth.verifyAuthorityKey(id, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(editorReport.productionActivationAllowed, false);
      assert.equal(editorReport.activationBlockedReason, 'EDITOR_ONLY_RECOVERY_REJECTED');
      assert.equal(editorReport.activeAdminsPreserved, 0);

      // Sec 14b: Inactive owner rejected
      const inactiveDb = path.join(tmp, 'inactive-db.sqlite');
      fs.copyFileSync(dbPath, inactiveDb);
      const inactiveOwnerLedger = signSecurityReconciliationLedger(
        makeBaseLedger({
          targetBackupId: backupId,
          targetManifestSha256: manifestSha,
          approvedOwnerIdentities: [
            {
              id: 'adm-owner-inactive',
              email: 'inactive-owner@suvra.example',
              role: 'owner',
              status: 'active',
            },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-owner-inactive'],
        }),
        auth.getActiveSigningKey('local')
      );
      const inactiveReport = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: inactiveDb,
        reconciliationLedger: inactiveOwnerLedger,
        resolveAuthKey: (id, env) => auth.verifyAuthorityKey(id, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(inactiveReport.productionActivationAllowed, false);
      assert.equal(inactiveReport.activationBlockedReason, 'INACTIVE_OWNER_CANNOT_AUTHORIZE_RECOVERY');
      assert.equal(inactiveReport.activeAdminsPreserved, 0);

      // Sec 14c: Historical role mismatch (snapshot says owner, trustedCurrentAdminRoster says demoted editor) rejected
      const mismatchDb = path.join(tmp, 'mismatch-db.sqlite');
      fs.copyFileSync(dbPath, mismatchDb);
      const mismatchReport = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: mismatchDb,
        reconciliationLedger: validSigned,
        resolveAuthKey: (id, env) => auth.verifyAuthorityKey(id, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        trustedCurrentAdminRoster: [
          {
            id: 'adm-owner-active',
            email: 'owner@suvra.example',
            role: 'editor',
            isActive: true,
            revoked: false,
            environment: 'local',
          },
        ],
        productionReauth: true,
        nowUtc,
      });
      assert.equal(mismatchReport.productionActivationAllowed, false);
      assert.equal(mismatchReport.activationBlockedReason, 'HISTORICAL_ROLE_MISMATCH');
      assert.equal(mismatchReport.activeAdminsPreserved, 0);

      // Sec 14d: Revoked owner in trustedCurrentAdminRoster rejected
      const revokedDb = path.join(tmp, 'revoked-db.sqlite');
      fs.copyFileSync(dbPath, revokedDb);
      const revokedReport = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: revokedDb,
        reconciliationLedger: validSigned,
        resolveAuthKey: (id, env) => auth.verifyAuthorityKey(id, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        trustedCurrentAdminRoster: [
          {
            id: 'adm-owner-active',
            email: 'owner@suvra.example',
            role: 'owner',
            isActive: true,
            revoked: true,
            environment: 'local',
          },
        ],
        productionReauth: true,
        nowUtc,
      });
      assert.equal(revokedReport.productionActivationAllowed, false);
      assert.equal(revokedReport.activationBlockedReason, 'OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER');

      // Sec 14e: Post-snapshot deactivation takes precedence over reauthorization
      const deactDb = path.join(tmp, 'deact-db.sqlite');
      fs.copyFileSync(dbPath, deactDb);
      const deactSigned = signSecurityReconciliationLedger(
        makeBaseLedger({
          targetBackupId: backupId,
          targetManifestSha256: manifestSha,
          deactivatedAdminIds: ['adm-owner-active'],
          approvedOwnerIdentities: [
            { id: 'adm-owner-active', email: 'owner@suvra.example', role: 'owner', status: 'active' },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-owner-active'],
        }),
        auth.getActiveSigningKey('local')
      );
      const deactReport = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: deactDb,
        reconciliationLedger: deactSigned,
        resolveAuthKey: (id, env) => auth.verifyAuthorityKey(id, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(deactReport.productionActivationAllowed, false);
      assert.equal(deactReport.postSnapshotDeactivatedAdminsApplied, 1);
      assert.equal(deactReport.activeAdminsPreserved, 0);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[Sec 16] Forensic --no-reconcile restore never upgrades to fully_recoverable after later deep verify & persists evidence records', async () => {
    const tmp = createPrivateStagingDir('suvra-b10-sec16-');
    try {
      const { dbPath, r2Dir } = seedSnapshotAndR2(tmp);
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const km = createInMemoryKeyManager();
      const logger = createSanitizedLogger({ quiet: true });
      const config = loadAndValidateBackupConfig({
        BACKUP_MODE: 'local',
        BACKUP_STORAGE_PROVIDER: 'local',
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
      });

      const bkp = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2Dir,
        nowIso: '2026-12-09T04:00:00.000Z',
      });
      assert.equal(bkp.run.assuranceLevel, 'integrity_verified');

      // Forensic restore (reconcile: false)
      const forensicTarget = path.join(tmp, 'restore-forensic');
      const forensicRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: forensicTarget,
        confirmIsolatedRestore: true,
        reconcile: false,
        nowUtc: '2026-12-09T04:05:00.000Z',
      });
      assert.equal(forensicRes.restoreReconciled, false);
      assert.equal(forensicRes.productionActivationAllowed, false);
      assert.equal(forensicRes.evidence.reconciliationApplied, false);
      assert.equal(forensicRes.evidence.isolatedRestoreVerified, true);

      // Follow-up deep verification MUST NOT fabricate reconciliation or promote to fully_recoverable!
      const verifyAfterForensic = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        deep: true,
        nowUtc: '2026-12-09T04:10:00.000Z',
      });
      assert.equal(verifyAfterForensic.verified, true);
      assert.equal(verifyAfterForensic.assuranceLevel, 'integrity_verified');

      const stAfter = loadOperationalState(stateDir);
      const runAfter = stAfter.runs.find((r) => r.backupId === bkp.run.backupId)!;
      assert.equal(runAfter.assuranceLevel, 'integrity_verified');
      assert.equal(runAfter.restoreReconciled, false);
      assert.equal(runAfter.evidence?.reconciliationApplied, false);

      // Now execute a real reconciled restore (with valid auth ledger) -> deep verify confirms fully_recoverable
      const auth = createInMemoryAuthorizationAuthority();
      const signedLedger = signSecurityReconciliationLedger(
        makeBaseLedger({
          targetBackupId: bkp.run.backupId,
          targetManifestSha256: bkp.run.verifiedManifestSha256!,
          issuedAtUtc: '2026-12-09T04:12:00.000Z',
          expiresAtUtc: '2026-12-09T08:12:00.000Z',
        }),
        auth.getActiveSigningKey('local')
      );
      const reconciledRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: path.join(tmp, 'restore-reconciled'),
        confirmIsolatedRestore: true,
        reconcile: true,
        reconciliationLedger: signedLedger,
        authorizationAuthority: auth,
        productionReauth: true,
        nowUtc: '2026-12-09T04:15:00.000Z',
      });
      assert.equal(reconciledRes.restoreReconciled, true);
      assert.equal(reconciledRes.productionActivationAllowed, true);
      assert.equal(reconciledRes.evidence.reconciliationApplied, true);

      const verifyAfterReconcile = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        deep: true,
        nowUtc: '2026-12-09T04:20:00.000Z',
      });
      assert.equal(verifyAfterReconcile.verified, true);
      assert.equal(verifyAfterReconcile.assuranceLevel, 'fully_recoverable');

      // Replaying the same ledger immediately after fails closed!
      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config,
            keyManager: km,
            logger,
            backupId: bkp.run.backupId,
            targetDir: path.join(tmp, 'restore-replay'),
            confirmIsolatedRestore: true,
            reconcile: true,
            reconciliationLedger: signedLedger,
            authorizationAuthority: auth,
            productionReauth: true,
            nowUtc: '2026-12-09T04:25:00.000Z',
          }),
        (e: Error) => e instanceof SecurityReconciliationError && e.code === 'LEDGER_REPLAY_DETECTED'
      );
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[Sec 17] Enforces remote provider usage evidence, destination identity, capacity ceilings, and runtime dedupe-miss headroom across all operations', async () => {
    const tmp = createPrivateStagingDir('suvra-b10-sec17-');
    try {
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const cfg: BackupConfig = loadAndValidateBackupConfig({
        BACKUP_MODE: 'simulation',
        BACKUP_STORAGE_PROVIDER: 'oci',
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
        BACKUP_OCI_BUCKET: 'suvra-prod-backup-bucket',
        BACKUP_MAX_STORAGE_BYTES: '1000000',
        BACKUP_MAX_MONTHLY_REQUESTS: '5000',
      });
      const state = loadOperationalState(stateDir);
      const nowIso = '2026-12-09T05:00:00.000Z';

      const validEvidence: RemoteProviderUsageEvidence = {
        evidenceFormatVersion: '1.0.0',
        provider: 'oci',
        accountId: 'ocid1.tenancy.synthetic',
        destinationIdentity: 'suvra-prod-backup-bucket',
        alwaysFreeEligibleVerified: true,
        explicitRemoteActivationApproved: true,
        capturedAtUtc: '2026-12-09T04:50:00.000Z',
        expiresAtUtc: '2026-12-09T08:50:00.000Z',
        accountWideStorageBytesUsed: 100_000,
        accountWideMonthlyRequestsUsed: 100,
        accountStorageAllowanceBytes: 1_000_000,
        accountMonthlyRequestAllowance: 5_000,
      };

      // 1. Missing / expired / unverified / wrong destination rejected
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_MISSING'
      );

      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: {
            ...validEvidence,
            expiresAtUtc: '2026-12-09T04:55:00.000Z',
          },
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_EXPIRED'
      );

      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: {
            ...validEvidence,
            alwaysFreeEligibleVerified: false,
          },
          nowIso,
        }).reasonCode,
        'PROVIDER_ELIGIBILITY_UNVERIFIED'
      );

      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: {
            ...validEvidence,
            destinationIdentity: 'wrong-bucket',
          },
          nowIso,
        }).reasonCode,
        'DESTINATION_IDENTITY_MISMATCH'
      );

      // 2. Account-wide pre-existing consumption + conservative 1.25x headroom exceeds allowance
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          projectedRunBytes: 750_000, // 100_000 + ceil(750_000 * 1.25) = 1_037_500 > 1_000_000
          projectedRunRequests: 10,
          remoteProviderUsageEvidence: validEvidence,
          nowIso,
        }).reasonCode,
        'ACCOUNT_WIDE_STORAGE_CEILING_EXCEEDED'
      );

      // 3. Valid remote evidence passes checkPreNetworkBudgetGate & evaluateCostPreflight
      const okPre = checkPreNetworkBudgetGate({
        config: cfg,
        state,
        requireProviderEvidence: true,
        remoteProviderUsageEvidence: validEvidence,
        nowIso,
      });
      assert.equal(okPre.allowed, true);

      const okCost = evaluateCostPreflight({
        config: cfg,
        state,
        currentVaultBytes: 10_000,
        estimate: {
          estimatedNewUploadBytes: 50_000,
          worstCaseNoDedupeUploadBytes: 50_000,
          estimatedObjectCount: 5,
          estimatedApiRequests: 12,
        },
        requireProviderEvidence: true,
        remoteProviderUsageEvidence: validEvidence,
        nowIso,
      });
      assert.equal(okCost.allowed, true);

      // 4. Verify / Restore / Retention fail closed before network when provider evidence missing or expired
      const km = createInMemoryKeyManager();
      const logger = createSanitizedLogger({ quiet: true });
      await assert.rejects(
        () =>
          verifyBackupArtifactSet({
            config: cfg,
            keyManager: km,
            logger,
            backupId: 'bkp-missing-evidence',
            requireProviderEvidence: true,
            nowUtc: nowIso,
          }),
        (e: Error) => e instanceof BackupVerifyError && e.code === 'REMOTE_PROVIDER_EVIDENCE_MISSING'
      );

      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config: cfg,
            keyManager: km,
            logger,
            backupId: 'bkp-missing-evidence',
            targetDir: path.join(tmp, 'restore-blocked'),
            confirmIsolatedRestore: true,
            requireProviderEvidence: true,
            nowUtc: nowIso,
          }),
        (e: Error) => e instanceof BackupRestoreError && e.code === 'REMOTE_PROVIDER_EVIDENCE_MISSING'
      );

      await assert.rejects(
        () =>
          executeRetentionPrune({
            config: cfg,
            state,
            destination: createLocalVaultDestination(vaultDir),
            keyManager: km,
            dryRun: true,
            requireProviderEvidence: true,
            nowUtc: nowIso,
          }),
        (e: Error) => e instanceof RetentionAuthError && e.code === 'REMOTE_PROVIDER_EVIDENCE_MISSING'
      );

      // Save state cleanly so unused helper check stays exercised
      saveOperationalState(stateDir, state);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});
