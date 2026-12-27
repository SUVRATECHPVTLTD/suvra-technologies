import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { loadAndValidateBackupConfig } from '../src/config';
import { sha256Hex } from '../src/crypto';
import {
  BackupKeyError,
  createInMemoryAuthorizationAuthority,
  createInMemoryKeyManager,
  generateRandomAes256KeyBase64,
  loadOrCreateAuthorizationKeystore,
  loadOrCreateFileKeyManager,
  writeVerifierOnlyAuthorizationKeystore,
} from '../src/keyManager';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import { createPrivateStagingDir, PathSafetyError, zeroAndRemoveDir } from '../src/pathSafety';
import {
  runPostRestoreSecurityReconciliation,
  SecurityReconciliationError,
  signSecurityReconciliationLedger,
  signTrustedCurrentAdminRoster,
  verifyTrustedCurrentAdminRoster,
} from '../src/reconcile';
import { restoreBackupToIsolatedTarget } from '../src/restore';
import type {
  SecurityReconciliationLedger,
  TrustedAdminRosterEntry,
  TrustedCurrentAdminRosterDocument,
} from '../src/types';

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

function seedOwnerAndEditorDb(rootDir: string) {
  const dbPath = path.join(rootDir, 'source-d1.sqlite');
  const r2Dir = path.join(rootDir, 'source-r2');
  const now = '2026-12-10T01:00:00.000Z';

  applyRepoMigrations(dbPath);
  fs.mkdirSync(path.join(r2Dir, 'public_cms', 'articles'), { recursive: true });
  const pubImg = Buffer.from('SUVRA_R2_SYNTHETIC_ASSET');
  fs.writeFileSync(path.join(r2Dir, 'public_cms', 'articles', 'hero.png'), pubImg);

  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES
         ('adm-owner-1', 'cloudflare_access', 'sub-own1', 'https://suvra.cloudflareaccess.com', 'owner@suvra.example', 'owner', 1, ?, ?),
         ('adm-owner-inactive', 'cloudflare_access', 'sub-own2', 'https://suvra.cloudflareaccess.com', 'inactive@suvra.example', 'owner', 0, ?, ?),
         ('adm-editor-1', 'cloudflare_access', 'sub-ed1', 'https://suvra.cloudflareaccess.com', 'editor@suvra.example', 'editor', 1, ?, ?)`
    ).run(now, now, now, now, now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 0, 'Welcome to Suvra Technologies.', 'Quick Answers active.', ?)`
    ).run(now);
  } finally {
    db.close();
  }

  return { dbPath, r2Dir, now };
}

function makeLedger(overrides: Partial<SecurityReconciliationLedger> = {}): SecurityReconciliationLedger {
  return {
    ledgerFormatVersion: '2.0.0',
    ledgerId: 'ledger-r2-001',
    ledgerRevision: 1,
    issuedAtUtc: '2026-12-10T02:00:00.000Z',
    expiresAtUtc: '2026-12-10T06:00:00.000Z',
    sourceEnvironment: 'local',
    targetEnvironment: 'local',
    targetBackupId: 'bkp-r2-001',
    targetManifestSha256: 'd'.repeat(64),
    deactivatedAdminIds: [],
    deactivatedAdminEmails: [],
    approvedOwnerIdentities: [
      { id: 'adm-owner-1', email: 'owner@suvra.example', role: 'owner', status: 'active' },
    ],
    explicitOwnerReauthorizedAdminIds: ['adm-owner-1'],
    revokedClientAuthorizationIds: [],
    erasedEnquiryIds: [],
    ...overrides,
  };
}

function makeRoster(overrides: Partial<TrustedCurrentAdminRosterDocument> = {}): TrustedCurrentAdminRosterDocument {
  return {
    rosterFormatVersion: '1.0.0',
    rosterId: 'roster-r2-001',
    rosterRevision: 1,
    targetEnvironment: 'local',
    issuedAtUtc: '2026-12-10T02:00:00.000Z',
    expiresAtUtc: '2026-12-10T06:00:00.000Z',
    admins: [
      {
        id: 'adm-owner-1',
        email: 'owner@suvra.example',
        role: 'owner',
        isActive: true,
        revoked: false,
        environment: 'local',
        explicitRecoveryAuthorized: true,
      },
    ],
    ...overrides,
  };
}

describe('B10-R2.2 Mandatory Current Owner Authorization (All 10 Scenarios + CLI)', () => {
  test('Covers all 10 required current Owner authorization scenarios plus explicitRecoveryAuthorized & forensic isolation', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-auth-');
    try {
      const { dbPath, r2Dir } = seedOwnerAndEditorDb(tmp);
      const authSigner = createInMemoryAuthorizationAuthority(undefined, 'local', {
        defaultAlgorithm: 'ed25519',
      });
      const signingKey = authSigner.getActiveSigningKey('local');
      const verifierAuth = createInMemoryAuthorizationAuthority(
        authSigner.exportVerifierKeyRecords(),
        'local',
        { mode: 'verify-only' }
      );
      const nowUtc = '2026-12-10T03:00:00.000Z';
      const backupId = 'bkp-r2-001';
      const manifestSha = 'd'.repeat(64);
      const validLedger = signSecurityReconciliationLedger(makeLedger(), signingKey);

      const copyDb = (name: string) => {
        const dest = path.join(tmp, `${name}.sqlite`);
        fs.copyFileSync(dbPath, dest);
        return dest;
      };

      // 1. Missing current roster -> fails closed, all admins deactivated
      const missingRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('missing-roster'),
        reconciliationLedger: validLedger,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(missingRes.productionActivationAllowed, false);
      assert.equal(missingRes.activationBlockedReason, 'TRUSTED_CURRENT_ROSTER_REQUIRED');
      assert.equal(missingRes.activeAdminsPreserved, 0);

      // 2. Unauthenticated plain array roster or unsigned object -> throws UNAUTHENTICATED_CURRENT_ROSTER_REJECTED
      assert.throws(
        () =>
          runPostRestoreSecurityReconciliation({
            restoredSqlitePath: copyDb('plain-array'),
            reconciliationLedger: validLedger,
            resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
            expectedSourceEnvironment: 'local',
            expectedTargetEnvironment: 'local',
            expectedBackupId: backupId,
            expectedManifestSha256: manifestSha,
            trustedCurrentAdminRoster: makeRoster().admins as TrustedAdminRosterEntry[],
            productionReauth: true,
            nowUtc,
          }),
        (e: Error) =>
          e instanceof SecurityReconciliationError && e.code === 'UNAUTHENTICATED_CURRENT_ROSTER_REJECTED'
      );

      // Tampered signed roster rejected
      const validRosterSigned = signTrustedCurrentAdminRoster(makeRoster(), signingKey);
      const tamperedRoster = JSON.parse(JSON.stringify(validRosterSigned)) as typeof validRosterSigned;
      tamperedRoster.roster.admins[0]!.email = 'attacker@evil.invalid';
      assert.throws(
        () =>
          verifyTrustedCurrentAdminRoster(
            tamperedRoster,
            (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
            { expectedTargetEnvironment: 'local', nowUtc }
          ),
        (e: Error) => e instanceof SecurityReconciliationError && e.code === 'ROSTER_TAMPER_DETECTED'
      );

      // 3. Expired current roster -> rejected CURRENT_ROSTER_EXPIRED
      const expiredRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          issuedAtUtc: '2026-12-09T01:00:00.000Z',
          expiresAtUtc: '2026-12-09T05:00:00.000Z',
        }),
        signingKey
      );
      assert.throws(
        () =>
          runPostRestoreSecurityReconciliation({
            restoredSqlitePath: copyDb('expired-roster'),
            reconciliationLedger: validLedger,
            signedCurrentAdminRoster: expiredRoster,
            resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
            expectedSourceEnvironment: 'local',
            expectedTargetEnvironment: 'local',
            expectedBackupId: backupId,
            expectedManifestSha256: manifestSha,
            productionReauth: true,
            nowUtc,
          }),
        (e: Error) => e instanceof SecurityReconciliationError && e.code === 'CURRENT_ROSTER_EXPIRED'
      );

      // 4. Editor-only roster -> rejected EDITOR_ONLY_RECOVERY_REJECTED
      const editorRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-editor-1',
              email: 'editor@suvra.example',
              role: 'editor',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        signingKey
      );
      const editorRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('editor-roster'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: editorRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(editorRes.productionActivationAllowed, false);
      assert.equal(editorRes.activeAdminsPreserved, 0);

      // 5. Revoked Owner -> rejected OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER
      const revokedRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: true,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        signingKey
      );
      const revokedRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('revoked-owner'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: revokedRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(revokedRes.productionActivationAllowed, false);
      assert.equal(revokedRes.activationBlockedReason, 'OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER');

      // 6. Inactive Owner (in current roster AND inactive in snapshot DB)
      const inactiveCurrentRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: false,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        signingKey
      );
      const inactiveCurrentRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('inactive-current'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: inactiveCurrentRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(inactiveCurrentRes.productionActivationAllowed, false);
      assert.equal(inactiveCurrentRes.activationBlockedReason, 'OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER');

      // 7. Historical role mismatch (snapshot DB says owner, current roster demoted to editor)
      const roleMismatchRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.example',
              role: 'editor',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        signingKey
      );
      const roleMismatchRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('role-mismatch'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: roleMismatchRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(roleMismatchRes.productionActivationAllowed, false);
      assert.equal(roleMismatchRes.activationBlockedReason, 'HISTORICAL_ROLE_MISMATCH');

      // 8. Wrong identity email in current roster
      const wrongEmailRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-owner-1',
              email: 'wrong-owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        signingKey
      );
      const wrongEmailRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('wrong-email'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: wrongEmailRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(wrongEmailRes.productionActivationAllowed, false);
      assert.equal(wrongEmailRes.activationBlockedReason, 'OWNER_IDENTITY_EMAIL_MISMATCH');

      // 9. Wrong environment (staging roster rejected in local target restore)
      const stagingAuth = createInMemoryAuthorizationAuthority(undefined, 'staging');
      const wrongEnvRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          targetEnvironment: 'staging',
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'staging',
              explicitRecoveryAuthorized: true,
            },
          ],
        }),
        stagingAuth.getActiveSigningKey('staging')
      );
      assert.throws(
        () =>
          runPostRestoreSecurityReconciliation({
            restoredSqlitePath: copyDb('wrong-env'),
            reconciliationLedger: validLedger,
            signedCurrentAdminRoster: wrongEnvRoster,
            resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
            expectedSourceEnvironment: 'local',
            expectedTargetEnvironment: 'local',
            expectedBackupId: backupId,
            expectedManifestSha256: manifestSha,
            productionReauth: true,
            nowUtc,
          }),
        (e: Error) => e instanceof SecurityReconciliationError && e.code === 'ROSTER_TARGET_ENVIRONMENT_MISMATCH'
      );

      // Missing explicitRecoveryAuthorized=true in current roster -> blocked
      const noExplicitAuthRoster = signTrustedCurrentAdminRoster(
        makeRoster({
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: false,
            },
          ],
        }),
        signingKey
      );
      const noExplicitRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: copyDb('no-explicit'),
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: noExplicitAuthRoster,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(noExplicitRes.productionActivationAllowed, false);
      assert.equal(noExplicitRes.activationBlockedReason, 'EXPLICIT_RECOVERY_AUTHORIZATION_REQUIRED');

      // 10. Valid explicitly approved active Owner -> succeeds with verifier-only key!
      const validDb = copyDb('valid-owner');
      const validRes = runPostRestoreSecurityReconciliation({
        restoredSqlitePath: validDb,
        reconciliationLedger: validLedger,
        signedCurrentAdminRoster: validRosterSigned,
        resolveAuthKey: (kId, env) => verifierAuth.verifyAuthorityKey(kId, env),
        expectedSourceEnvironment: 'local',
        expectedTargetEnvironment: 'local',
        expectedBackupId: backupId,
        expectedManifestSha256: manifestSha,
        productionReauth: true,
        nowUtc,
      });
      assert.equal(validRes.productionActivationAllowed, true);
      assert.equal(validRes.activationBlockedReason, null);
      assert.equal(validRes.explicitlyReauthorizedOwnersCount, 1);
      assert.equal(validRes.activeAdminsPreserved, 1);

      // Verify CLI fails closed when --reconciliation-ledger provided without --trusted-current-roster & rejects unsigned roster
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const bkPath = path.join(tmp, 'keys', 'backup.ks.json');
      const authSignerPath = path.join(tmp, 'auth-signer', 'auth.ks.json');
      const authVerifierPath = path.join(tmp, 'auth-verifier', 'auth-pub.ks.json');
      const km = loadOrCreateFileKeyManager(bkPath, { createIfMissing: true, vaultDirForCustodyCheck: vaultDir });
      const cfg = loadAndValidateBackupConfig({
        BACKUP_MODE: 'local',
        BACKUP_STORAGE_PROVIDER: 'local',
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
        BACKUP_KEYSTORE_PATH: bkPath,
      });
      const bkp = await runBackupPipeline({
        config: cfg,
        keyManager: km,
        logger: createSanitizedLogger({ quiet: true }),
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2Dir,
      });
      const cliAuth = loadOrCreateAuthorizationKeystore(authSignerPath, {
        createIfMissing: true,
        environment: 'local',
        vaultDirForCustodyCheck: vaultDir,
        backupKeystorePathForCustodyCheck: bkPath,
      });
      writeVerifierOnlyAuthorizationKeystore(authVerifierPath, cliAuth, {
        vaultDirForCustodyCheck: vaultDir,
        backupKeystorePathForCustodyCheck: bkPath,
      });
      const issued = new Date(Date.now() - 1000).toISOString();
      const expires = new Date(Date.now() + 3600_000).toISOString();
      const cliLedgerPath = path.join(tmp, 'cli-ledger.json');
      const cliRosterPath = path.join(tmp, 'cli-roster.json');
      const cliUnsignedRosterPath = path.join(tmp, 'cli-unsigned-roster.json');
      fs.writeFileSync(
        cliLedgerPath,
        JSON.stringify(
          signSecurityReconciliationLedger(
            makeLedger({
              targetBackupId: bkp.run.backupId,
              targetManifestSha256: bkp.run.verifiedManifestSha256!,
              issuedAtUtc: issued,
              expiresAtUtc: expires,
            }),
            cliAuth.getActiveSigningKey('local')
          )
        ),
        { mode: 0o600 }
      );
      fs.writeFileSync(
        cliRosterPath,
        JSON.stringify(
          signTrustedCurrentAdminRoster(
            makeRoster({ issuedAtUtc: issued, expiresAtUtc: expires }),
            cliAuth.getActiveSigningKey('local')
          )
        ),
        { mode: 0o600 }
      );
      fs.writeFileSync(cliUnsignedRosterPath, JSON.stringify(makeRoster().admins), { mode: 0o600 });

      // Missing --trusted-current-roster blocks activation in CLI
      const cliNoRosterOut = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'tools/backup/src/cli.ts',
          'restore',
          '--backup-id',
          bkp.run.backupId,
          '--target',
          path.join(tmp, 'cli-no-roster'),
          '--confirm-isolated-restore',
          '--reconciliation-ledger',
          cliLedgerPath,
          '--auth-key-file',
          authVerifierPath,
          '--production-reauth',
          '--vault',
          vaultDir,
          '--state-dir',
          stateDir,
          '--key-file',
          bkPath,
          '--json',
        ],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const parsedNoRoster = JSON.parse(cliNoRosterOut) as {
        productionActivationAllowed: boolean;
        activationBlockedReason: string;
      };
      assert.equal(parsedNoRoster.productionActivationAllowed, false);
      assert.equal(parsedNoRoster.activationBlockedReason, 'TRUSTED_CURRENT_ROSTER_REQUIRED');

      // Unsigned array JSON passed to --trusted-current-roster fails CLI with UNAUTHENTICATED_CURRENT_ROSTER_REJECTED
      assert.throws(() => {
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            'tools/backup/src/cli.ts',
            'restore',
            '--backup-id',
            bkp.run.backupId,
            '--target',
            path.join(tmp, 'cli-unsigned-roster'),
            '--confirm-isolated-restore',
            '--reconciliation-ledger',
            cliLedgerPath,
            '--trusted-current-roster',
            cliUnsignedRosterPath,
            '--auth-key-file',
            authVerifierPath,
            '--production-reauth',
            '--vault',
            vaultDir,
            '--state-dir',
            stateDir,
            '--key-file',
            bkPath,
            '--json',
          ],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe' }
        );
      });

      // Valid CLI restore with signed ledger (rev 2 after rev 1 was consumed) + signed roster + verifier-only pubkey file succeeds!
      const cliLedgerOkPath = path.join(tmp, 'cli-ledger-ok.json');
      fs.writeFileSync(
        cliLedgerOkPath,
        JSON.stringify(
          signSecurityReconciliationLedger(
            makeLedger({
              ledgerId: 'ledger-r2-002',
              ledgerRevision: 2,
              targetBackupId: bkp.run.backupId,
              targetManifestSha256: bkp.run.verifiedManifestSha256!,
              issuedAtUtc: issued,
              expiresAtUtc: expires,
            }),
            cliAuth.getActiveSigningKey('local')
          )
        ),
        { mode: 0o600 }
      );
      const cliOkOut = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'tools/backup/src/cli.ts',
          'restore',
          '--backup-id',
          bkp.run.backupId,
          '--target',
          path.join(tmp, 'cli-ok'),
          '--confirm-isolated-restore',
          '--reconciliation-ledger',
          cliLedgerOkPath,
          '--trusted-current-roster',
          cliRosterPath,
          '--auth-key-file',
          authVerifierPath,
          '--production-reauth',
          '--vault',
          vaultDir,
          '--state-dir',
          stateDir,
          '--key-file',
          bkPath,
          '--json',
        ],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const parsedOk = JSON.parse(cliOkOut) as { productionActivationAllowed: boolean };
      assert.equal(parsedOk.productionActivationAllowed, true);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});

describe('B10-R2.3 Authorization Key Material & Custody Separation', () => {
  test('Rejects reused backup encryption master key & derived manifest MAC key even at completely different file paths', () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-custody-');
    try {
      const bkPath = path.join(tmp, 'dir-a', 'backup.keystore.json');
      const km = loadOrCreateFileKeyManager(bkPath, { createIfMissing: true });
      const activeBackupKey = km.getActiveKey();

      // Same raw backup encryption key copied into a different path & filename MUST fail!
      const copiedRawAuthPath = path.join(tmp, 'dir-b-completely-different', 'copied-master-auth.keystore.json');
      fs.mkdirSync(path.dirname(copiedRawAuthPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        copiedRawAuthPath,
        JSON.stringify({
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'reused-master-key',
              algorithm: 'hmac-sha256',
              keyBase64: activeBackupKey.encryptionKey.toString('base64'),
              environment: 'local',
              purpose: 'reconciliation_authorization',
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          ],
        }),
        { mode: 0o600 }
      );
      assert.throws(
        () =>
          loadOrCreateAuthorizationKeystore(copiedRawAuthPath, {
            createIfMissing: false,
            environment: 'local',
            backupKeystorePathForCustodyCheck: bkPath,
          }),
        (e: Error) => e instanceof BackupKeyError && e.code === 'KEY_MATERIAL_REUSE_REJECTED'
      );

      // Derived manifestMacKey copied into another path MUST also fail!
      const copiedDerivedAuthPath = path.join(tmp, 'dir-c-different', 'derived-mac-auth.keystore.json');
      fs.mkdirSync(path.dirname(copiedDerivedAuthPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        copiedDerivedAuthPath,
        JSON.stringify({
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'reused-derived-mac-key',
              algorithm: 'hmac-sha256',
              keyBase64: activeBackupKey.manifestMacKey.toString('base64'),
              environment: 'local',
              purpose: 'reconciliation_authorization',
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          ],
        }),
        { mode: 0o600 }
      );
      assert.throws(
        () =>
          loadOrCreateAuthorizationKeystore(copiedDerivedAuthPath, {
            createIfMissing: false,
            environment: 'local',
            backupKeyManagerForCustodyCheck: km,
          }),
        (e: Error) => e instanceof BackupKeyError && e.code === 'KEY_MATERIAL_REUSE_REJECTED'
      );

      // Separate Ed25519 verifier-only boundary cannot sign ledgers/rosters, while verifying offline signer output
      const signerPath = path.join(tmp, 'signer', 'signer.ks.json');
      const verifierPath = path.join(tmp, 'verifier', 'verifier.ks.json');
      const signerAuth = loadOrCreateAuthorizationKeystore(signerPath, {
        createIfMissing: true,
        environment: 'local',
        backupKeystorePathForCustodyCheck: bkPath,
      });
      writeVerifierOnlyAuthorizationKeystore(verifierPath, signerAuth, {
        backupKeystorePathForCustodyCheck: bkPath,
      });
      const verifierAuth = loadOrCreateAuthorizationKeystore(verifierPath, {
        createIfMissing: false,
        mode: 'verify-only',
        environment: 'local',
        backupKeystorePathForCustodyCheck: bkPath,
      });
      assert.throws(
        () => verifierAuth.getActiveSigningKey('local'),
        (e: Error) => e instanceof BackupKeyError && e.code === 'SIGNING_CAPABILITY_UNAVAILABLE'
      );
      const rawVerifierDisk = fs.readFileSync(verifierPath, 'utf8');
      assert.equal(rawVerifierDisk.includes('privateKeyPem'), false);
      assert.equal(rawVerifierDisk.includes('PRIVATE KEY'), false);

      // Insecure permissions (0o644) rejected
      const permPath = path.join(tmp, 'perm', 'world-read.ks.json');
      fs.mkdirSync(path.dirname(permPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        permPath,
        JSON.stringify({
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'k-perm',
              algorithm: 'hmac-sha256',
              keyBase64: generateRandomAes256KeyBase64(),
              environment: 'local',
              purpose: 'reconciliation_authorization',
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          ],
        }),
        { mode: 0o644 }
      );
      fs.chmodSync(permPath, 0o644);
      assert.throws(
        () => loadOrCreateAuthorizationKeystore(permPath, { createIfMissing: false, environment: 'local' }),
        (e: Error) => e instanceof BackupKeyError && e.code === 'INSECURE_KEYSTORE_PERMISSIONS'
      );

      // Hard-linked keystore rejected & symlink rejected
      const hardlinkTarget = path.join(tmp, 'hardlink-verifier.ks.json');
      fs.linkSync(verifierPath, hardlinkTarget);
      assert.throws(
        () => loadOrCreateAuthorizationKeystore(hardlinkTarget, { createIfMissing: false, environment: 'local' }),
        (e: Error) => e instanceof PathSafetyError && e.code === 'HARDLINK_REJECTED'
      );
      fs.unlinkSync(hardlinkTarget);

      const symlinkPath = path.join(tmp, 'sym-verifier.ks.json');
      fs.symlinkSync(verifierPath, symlinkPath);
      assert.throws(
        () => loadOrCreateAuthorizationKeystore(symlinkPath, { createIfMissing: false, environment: 'local' }),
        (e: Error) => e instanceof PathSafetyError && e.code === 'SYMLINK_REJECTED'
      );

      // Production auto-generation is strictly forbidden
      assert.throws(
        () =>
          loadOrCreateAuthorizationKeystore(path.join(tmp, 'prod-autogen', 'prod-auth.ks.json'), {
            createIfMissing: true,
            environment: 'production',
          }),
        (e: Error) => e instanceof BackupKeyError && e.code === 'PRODUCTION_KEY_AUTOGENERATION_FORBIDDEN'
      );

      // Rotation & revocation work cleanly while keeping secrets out of metadata
      const rotKey = signerAuth.rotateKey('suvra-auth-local-v2', 'local');
      assert.equal(rotKey.authorizationKeyId, 'suvra-auth-local-v2');
      signerAuth.revokeKey('suvra-auth-local-v2', 'Rotated offline');
      assert.throws(
        () => signerAuth.verifyAuthorityKey('suvra-auth-local-v2', 'local'),
        (e: Error) => e instanceof BackupKeyError && e.code === 'AUTH_KEY_REVOKED'
      );
      const metaStr = JSON.stringify(signerAuth.listKeyMetadata());
      assert.equal(metaStr.includes('PRIVATE KEY'), false);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});
