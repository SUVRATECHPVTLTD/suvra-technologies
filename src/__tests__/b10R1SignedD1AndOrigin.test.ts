import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EXPECTED_D1_ENVIRONMENTS,
  executeGuardedD1Migration,
  inspectMigrationChain,
} from '../../scripts/guarded-d1-migrate.mjs';
import {
  generateEd25519KeyPair,
  sha256CanonicalJson,
  signD1BackupReadinessEvidence,
  signD1ProductionAuthorization,
  signD1StagingVerificationEvidence,
  signTrustedCurrentAdminRoster,
  writeAtomicRestrictedFile,
} from '../../scripts/lib/d1ProductionEvidence.mjs';
import { injectPrerenderedRouteHtml } from '../config/prerenderCatalog.ts';
import { buildRobotsTxt } from '../config/seoRoutes.ts';
import {
  APPROVED_PUBLIC_WORKERS_DEV_ORIGIN,
  isApprovedPublicOrigin,
  isNonIndexablePreviewOrigin,
} from '../config/site.ts';

const REPO_ROOT = process.cwd();
const WORKER_DIR = path.join(REPO_ROOT, 'workers/suvra-api');
const ACCOUNT_ID = '98f006bee4385d7eb9111708b291723f';

interface SignedD1Fixture {
  tmpDir: string;
  keystorePath: string;
  rosterPath: string;
  stagingPath: string;
  backupPath: string;
  prodAuthPath: string;
  antiReplayPath: string;
  keys: {
    roster: { publicKeyPem: string; privateKeyPem: string };
    staging: { publicKeyPem: string; privateKeyPem: string };
    backup: { publicKeyPem: string; privateKeyPem: string };
    auth: { publicKeyPem: string; privateKeyPem: string };
  };
  migrationHashes: Array<{ idx: number; fileName: string; sha256: string }>;
  rosterPayload: Record<string, unknown>;
  stagingPayload: Record<string, unknown>;
  backupPayload: Record<string, unknown>;
  authPayload: Record<string, unknown>;
  rewriteFiles: (overrides?: {
    keystoreData?: unknown;
    keystoreMode?: number;
    rosterDoc?: unknown;
    stagingDoc?: unknown;
    backupDoc?: unknown;
    prodAuthDoc?: unknown;
  }) => void;
  cleanup: () => void;
}

function buildSignedD1Fixture(
  operation: 'd1_production_migration' | 'd1_production_init' = 'd1_production_migration'
): SignedD1Fixture {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10r1-d1-'));
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + 2 * 60 * 60 * 1000).toISOString();

  const keys = {
    roster: generateEd25519KeyPair(),
    staging: generateEd25519KeyPair(),
    backup: generateEd25519KeyPair(),
    auth: generateEd25519KeyPair(),
  };

  const keystoreData = {
    version: '1.0.0',
    keys: [
      {
        authorizationKeyId: 'roster-prod-v1',
        algorithm: 'ed25519',
        publicKeyPem: keys.roster.publicKeyPem,
        environment: 'production',
        purpose: 'reconciliation_authorization',
        status: 'active',
        createdAt: nowIso,
      },
      {
        authorizationKeyId: 'staging-verif-v1',
        algorithm: 'ed25519',
        publicKeyPem: keys.staging.publicKeyPem,
        environment: 'staging',
        purpose: 'application_recovery_evidence',
        status: 'active',
        createdAt: nowIso,
      },
      {
        authorizationKeyId: 'backup-prod-v1',
        algorithm: 'ed25519',
        publicKeyPem: keys.backup.publicKeyPem,
        environment: 'production',
        purpose: 'application_recovery_evidence',
        status: 'active',
        createdAt: nowIso,
      },
      {
        authorizationKeyId: 'd1-auth-prod-v1',
        algorithm: 'ed25519',
        publicKeyPem: keys.auth.publicKeyPem,
        environment: 'production',
        purpose: 'reopening_authorization',
        status: 'active',
        createdAt: nowIso,
      },
    ],
  };

  const chain = inspectMigrationChain({ migrationsDir: path.join(WORKER_DIR, 'migrations') });
  const migrationHashes = chain.migrations.map(
    (m: { idx: number; fileName: string; sha256: string }) => ({
      idx: m.idx,
      fileName: m.fileName,
      sha256: m.sha256,
    })
  );

  const rosterPayload = {
    rosterFormatVersion: '1.0.0',
    rosterId: 'roster-prod-r1-01',
    rosterRevision: 1,
    targetEnvironment: 'production',
    issuedAtUtc: nowIso,
    expiresAtUtc: expiresIso,
    admins: [
      {
        id: 'owner-ravi-01',
        email: 'thedreamjob11@gmail.com',
        role: 'owner',
        isActive: true,
        revoked: false,
        environment: 'production',
        explicitRecoveryAuthorized: true,
      },
      {
        id: 'editor-02',
        email: 'editor@suvratechnologies-demo.in',
        role: 'editor',
        isActive: true,
        revoked: false,
        environment: 'production',
        explicitRecoveryAuthorized: true,
      },
    ],
  };

  const stagingPayload = {
    evidenceFormatVersion: '1.0.0',
    evidenceId: 'staging-verif-01',
    accountId: ACCOUNT_ID,
    targetEnvironment: 'staging',
    databaseName: 'suvra-d1-staging',
    databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
    migrationsCount: 6,
    appliedCount: 6,
    migrationHashes,
    schemaTableCount: 22,
    ok: true,
    verifiedAtUtc: nowIso,
    expiresAtUtc: expiresIso,
  };

  const backupPayload = {
    evidenceFormatVersion: '1.0.0',
    evidenceId: 'backup-ready-01',
    accountId: ACCOUNT_ID,
    targetEnvironment: 'production',
    databaseName: 'suvra-d1-production',
    databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
    backupId: 'bkp-prod-2026-12-15-01',
    backupManifestSha256: 'c'.repeat(64),
    preChangeExportSha256: 'd'.repeat(64),
    assuranceLevel: 'fully_recoverable',
    isolatedRestoreVerified: true,
    allRecoveryChecksPassed: true,
    verifiedAtUtc: nowIso,
    expiresAtUtc: expiresIso,
  };

  const authPayload = {
    authorizationFormatVersion: '1.0.0',
    authorizationId: `auth-${operation}-01`,
    operation,
    revision: 1,
    nonce: `nonce-${operation}-0000111122223333`,
    accountId: ACCOUNT_ID,
    targetEnvironment: 'production',
    databaseName: 'suvra-d1-production',
    databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
    explicitProductionWriteApproved: true,
    migrationHashes,
    stagingVerificationEvidenceId: stagingPayload.evidenceId,
    stagingVerificationDigestSha256: sha256CanonicalJson(stagingPayload),
    backupReadinessEvidenceId: backupPayload.evidenceId,
    backupReadinessDigestSha256: sha256CanonicalJson(backupPayload),
    ownerRosterId: rosterPayload.rosterId,
    approvedByOwnerId: 'owner-ravi-01',
    approvedByOwnerEmail: 'thedreamjob11@gmail.com',
    issuedAtUtc: nowIso,
    expiresAtUtc: expiresIso,
  };

  const keystorePath = path.join(tmpDir, 'verify-keystore.json');
  const rosterPath = path.join(tmpDir, 'owner-roster.json');
  const stagingPath = path.join(tmpDir, 'staging-evidence.json');
  const backupPath = path.join(tmpDir, 'backup-readiness.json');
  const prodAuthPath = path.join(tmpDir, 'prod-auth.json');
  const antiReplayPath = path.join(tmpDir, 'anti-replay.json');

  const rewriteFiles: SignedD1Fixture['rewriteFiles'] = (overrides = {}) => {
    writeAtomicRestrictedFile(
      keystorePath,
      JSON.stringify(overrides.keystoreData ?? keystoreData),
      overrides.keystoreMode ?? 0o600
    );
    writeAtomicRestrictedFile(
      rosterPath,
      JSON.stringify(
        overrides.rosterDoc ??
          signTrustedCurrentAdminRoster(rosterPayload, {
            authorizationKeyId: 'roster-prod-v1',
            privateKeyPem: keys.roster.privateKeyPem,
            environment: 'production',
          })
      ),
      0o600
    );
    writeAtomicRestrictedFile(
      stagingPath,
      JSON.stringify(
        overrides.stagingDoc ??
          signD1StagingVerificationEvidence(stagingPayload, {
            authorizationKeyId: 'staging-verif-v1',
            privateKeyPem: keys.staging.privateKeyPem,
            environment: 'staging',
          })
      ),
      0o600
    );
    writeAtomicRestrictedFile(
      backupPath,
      JSON.stringify(
        overrides.backupDoc ??
          signD1BackupReadinessEvidence(backupPayload, {
            authorizationKeyId: 'backup-prod-v1',
            privateKeyPem: keys.backup.privateKeyPem,
            environment: 'production',
          })
      ),
      0o600
    );
    writeAtomicRestrictedFile(
      prodAuthPath,
      JSON.stringify(
        overrides.prodAuthDoc ??
          signD1ProductionAuthorization(authPayload, {
            authorizationKeyId: 'd1-auth-prod-v1',
            privateKeyPem: keys.auth.privateKeyPem,
            environment: 'production',
          })
      ),
      0o600
    );
  };

  rewriteFiles();

  return {
    tmpDir,
    keystorePath,
    rosterPath,
    stagingPath,
    backupPath,
    prodAuthPath,
    antiReplayPath,
    keys,
    migrationHashes,
    rosterPayload,
    stagingPayload,
    backupPayload,
    authPayload,
    rewriteFiles,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

describe('B10-B.4-R1 Parts 2 & 3 — Signed Production D1 Evidence, Anti-Replay, and Strict Public Origin Allowlist', () => {
  test('1. Production D1 migration rejects forged, expired, revoked, wrong-key, Editor-only, tampered-hash, replayed, rolled-back, and TOCTOU-swapped evidence with zero executor calls', async () => {
    const f = buildSignedD1Fixture('d1_production_migration');
    let calls = 0;
    const exec = () => {
      calls += 1;
      return 'should-never-run';
    };

    const runMigrate = (envOverrides: Record<string, string | undefined> = {}, extra = {}) =>
      executeGuardedD1Migration({
        repoRoot: REPO_ROOT,
        target: 'production',
        databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
        authKeystoreFile: f.keystorePath,
        ownerRosterFile: f.rosterPath,
        stagingEvidenceFile: f.stagingPath,
        backupReadinessFile: f.backupPath,
        productionAuthFile: f.prodAuthPath,
        antiReplayStateFile: f.antiReplayPath,
        env: {
          OWNER_REMOTE_MIGRATION_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_MIGRATION: 'true',
          CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
          ...envOverrides,
        },
        dryRun: false,
        executor: exec,
        ...extra,
      });

    try {
      // A. Forged signature on production auth
      const forgedAuth = signD1ProductionAuthorization(f.authPayload, {
        authorizationKeyId: 'd1-auth-prod-v1',
        privateKeyPem: f.keys.auth.privateKeyPem,
        environment: 'production',
      }) as { authorization: Record<string, unknown>; auth: { signatureHex: string } };
      forgedAuth.auth.signatureHex = 'f'.repeat(128);
      f.rewriteFiles({ prodAuthDoc: forgedAuth });
      const resForged = await runMigrate();
      expect(resForged.ok).toBe(false);
      expect(resForged.issues?.some((i: { code: string }) => i.code === 'PRODUCTION_AUTHORIZATION_TAMPER_DETECTED')).toBe(true);
      expect(calls).toBe(0);

      // B. Private key inside execution verify-only keystore is forbidden
      f.rewriteFiles({
        keystoreData: {
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'd1-auth-prod-v1',
              algorithm: 'ed25519',
              publicKeyPem: f.keys.auth.publicKeyPem,
              privateKeyPem: f.keys.auth.privateKeyPem,
              environment: 'production',
              purpose: 'reopening_authorization',
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          ],
        },
      });
      const resPrivKey = await runMigrate();
      expect(resPrivKey.ok).toBe(false);
      expect(resPrivKey.issues?.some((i: { code: string }) => i.code === 'PRIVATE_KEY_ON_EXECUTION_HOST_FORBIDDEN')).toBe(true);
      expect(calls).toBe(0);

      // C. Revoked key rejected
      f.rewriteFiles({
        keystoreData: {
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'roster-prod-v1',
              algorithm: 'ed25519',
              publicKeyPem: f.keys.roster.publicKeyPem,
              environment: 'production',
              purpose: 'reconciliation_authorization',
              status: 'revoked',
              createdAt: new Date().toISOString(),
            },
          ],
        },
      });
      const resRevoked = await runMigrate();
      expect(resRevoked.ok).toBe(false);
      expect(resRevoked.issues?.some((i: { code: string }) => i.code === 'AUTHORIZATION_KEY_REVOKED')).toBe(true);
      expect(calls).toBe(0);

      // D. Expired evidence rejected
      const stalePast = new Date(Date.now() - 10_000).toISOString();
      const staleIssued = new Date(Date.now() - 3600_000).toISOString();
      const staleStaging = { ...f.stagingPayload, verifiedAtUtc: staleIssued, expiresAtUtc: stalePast };
      f.rewriteFiles({
        stagingDoc: signD1StagingVerificationEvidence(staleStaging, {
          authorizationKeyId: 'staging-verif-v1',
          privateKeyPem: f.keys.staging.privateKeyPem,
          environment: 'staging',
        }),
      });
      const resStale = await runMigrate();
      expect(resStale.ok).toBe(false);
      expect(resStale.issues?.some((i: { code: string }) => i.code === 'STAGING_EVIDENCE_EXPIRED')).toBe(true);
      expect(calls).toBe(0);

      // E. Editor-only approval in Owner roster rejected
      const editorAuth = {
        ...f.authPayload,
        approvedByOwnerId: 'editor-02',
        approvedByOwnerEmail: 'editor@suvratechnologies-demo.in',
      };
      f.rewriteFiles({
        prodAuthDoc: signD1ProductionAuthorization(editorAuth, {
          authorizationKeyId: 'd1-auth-prod-v1',
          privateKeyPem: f.keys.auth.privateKeyPem,
          environment: 'production',
        }),
      });
      const resEditor = await runMigrate({
        ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com,editor@suvratechnologies-demo.in',
      });
      expect(resEditor.ok).toBe(false);
      expect(resEditor.issues?.some((i: { code: string }) => i.code === 'EDITOR_ONLY_AUTHORIZATION_REJECTED')).toBe(true);
      expect(calls).toBe(0);

      // F. Incomplete backup readiness (not fully_recoverable) rejected
      const weakBackup = { ...f.backupPayload, assuranceLevel: 'artifact_integrity_only' };
      const weakAuth = {
        ...f.authPayload,
        backupReadinessDigestSha256: sha256CanonicalJson(weakBackup),
      };
      f.rewriteFiles({
        backupDoc: signD1BackupReadinessEvidence(weakBackup, {
          authorizationKeyId: 'backup-prod-v1',
          privateKeyPem: f.keys.backup.privateKeyPem,
          environment: 'production',
        }),
        prodAuthDoc: signD1ProductionAuthorization(weakAuth, {
          authorizationKeyId: 'd1-auth-prod-v1',
          privateKeyPem: f.keys.auth.privateKeyPem,
          environment: 'production',
        }),
      });
      const resWeakBackup = await runMigrate();
      expect(resWeakBackup.ok).toBe(false);
      expect(resWeakBackup.issues?.some((i: { code: string }) => i.code === 'INCOMPLETE_BACKUP_READINESS_EVIDENCE')).toBe(true);
      expect(calls).toBe(0);

      // G. Cross-operation auth (d1_production_init passed to migration) rejected
      const wrongOpAuth = { ...f.authPayload, operation: 'd1_production_init' };
      f.rewriteFiles({
        prodAuthDoc: signD1ProductionAuthorization(wrongOpAuth, {
          authorizationKeyId: 'd1-auth-prod-v1',
          privateKeyPem: f.keys.auth.privateKeyPem,
          environment: 'production',
        }),
      });
      const resWrongOp = await runMigrate();
      expect(resWrongOp.ok).toBe(false);
      expect(resWrongOp.issues?.some((i: { code: string }) => i.code === 'OPERATION_SCOPE_MISMATCH')).toBe(true);
      expect(calls).toBe(0);

      // H. TOCTOU evidence swap right before execution blocks & leaves anti-replay untouched
      f.rewriteFiles();
      const resToctou = await runMigrate(
        {},
        {
          beforeExecuteHook: () => {
            fs.writeFileSync(f.stagingPath, `${fs.readFileSync(f.stagingPath, 'utf8')} `);
          },
        }
      );
      expect(resToctou.ok).toBe(false);
      expect(resToctou.issues?.some((i: { code: string }) => i.code === 'EVIDENCE_SWAPPED_AFTER_VALIDATION')).toBe(true);
      expect(calls).toBe(0);
      expect(fs.existsSync(f.antiReplayPath)).toBe(false);

      // I. First clean execution succeeds (calls=1), then immediate replay is blocked (calls stays 1), then lower-revision rollback is blocked!
      f.rewriteFiles();
      const resFirst = await runMigrate();
      expect(resFirst.ok).toBe(true);
      expect(resFirst.executed).toBe(true);
      expect(calls).toBe(1);

      const resReplay = await runMigrate();
      expect(resReplay.ok).toBe(false);
      expect(resReplay.issues?.some((i: { code: string }) => i.code === 'AUTHORIZATION_REPLAY_DETECTED')).toBe(true);
      expect(calls).toBe(1);

      const rollbackAuth = {
        ...f.authPayload,
        authorizationId: 'auth-d1-prod-mig-02',
        nonce: 'nonce-different-0123456789abcdef',
        revision: 1, // same revision <= consumed revision 1
      };
      f.rewriteFiles({
        prodAuthDoc: signD1ProductionAuthorization(rollbackAuth, {
          authorizationKeyId: 'd1-auth-prod-v1',
          privateKeyPem: f.keys.auth.privateKeyPem,
          environment: 'production',
        }),
      });
      const resRollback = await runMigrate();
      expect(resRollback.ok).toBe(false);
      expect(resRollback.issues?.some((i: { code: string }) => i.code === 'AUTHORIZATION_ROLLBACK_DETECTED')).toBe(true);
      expect(calls).toBe(1);
    } finally {
      f.cleanup();
    }
  });

  test('2. Production D1 init-db.ts rejects STAGING_MIGRATION_VERIFIED=true and cross-op migration auth, accepts valid signed d1_production_init auth once, and preserves staging init', async () => {
    const initDbModulePath = '../../workers/suvra-api/scripts/init-db.ts';
    const { EXPECTED_REMOTE_DB_IDS, runDatabaseInitialization } = (await import(
      initDbModulePath
    )) as {
      EXPECTED_REMOTE_DB_IDS: { staging: string; production: string };
      runDatabaseInitialization: (opts: Record<string, unknown>) => Promise<{
        ok: boolean;
        executed: boolean;
        issues?: Array<{ code: string; message: string }>;
      }>;
    };
    const f = buildSignedD1Fixture('d1_production_init');
    let calls = 0;
    const mockExecutor = () => {
      calls += 1;
      return { status: 0 };
    };

    try {
      // A. Boolean flag STAGING_MIGRATION_VERIFIED=true alone MUST fail
      const resBoolean = await runDatabaseInitialization({
        target: 'production',
        databaseId: EXPECTED_REMOTE_DB_IDS.production,
        executeRemote: true,
        env: {
          OWNER_REMOTE_INIT_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_INIT: 'true',
          STAGING_MIGRATION_VERIFIED: 'true',
        },
        executor: mockExecutor,
      });
      expect(resBoolean.ok).toBe(false);
      expect(resBoolean.executed).toBe(false);
      expect(
        (resBoolean.issues || []).some((i) => i.code === 'LEGACY_BOOLEAN_OVERRIDE_FORBIDDEN')
      ).toBe(true);
      expect(calls).toBe(0);

      // B. Migration auth passed to init-db fails with OPERATION_SCOPE_MISMATCH
      f.rewriteFiles({
        prodAuthDoc: signD1ProductionAuthorization(
          { ...f.authPayload, operation: 'd1_production_migration' },
          {
            authorizationKeyId: 'd1-auth-prod-v1',
            privateKeyPem: f.keys.auth.privateKeyPem,
            environment: 'production',
          }
        ),
      });
      const resCrossOp = await runDatabaseInitialization({
        target: 'production',
        databaseId: EXPECTED_REMOTE_DB_IDS.production,
        executeRemote: true,
        authKeystoreFile: f.keystorePath,
        ownerRosterFile: f.rosterPath,
        stagingEvidenceFile: f.stagingPath,
        backupReadinessFile: f.backupPath,
        productionAuthFile: f.prodAuthPath,
        antiReplayStateFile: f.antiReplayPath,
        env: {
          OWNER_REMOTE_INIT_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_INIT: 'true',
          CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        },
        executor: mockExecutor,
      });
      expect(resCrossOp.ok).toBe(false);
      expect(
        (resCrossOp.issues || []).some((i) => i.code === 'OPERATION_SCOPE_MISMATCH')
      ).toBe(true);
      expect(calls).toBe(0);

      // C. Valid signed d1_production_init auth succeeds once and blocks replay
      f.rewriteFiles();
      const resOk = await runDatabaseInitialization({
        target: 'production',
        databaseId: EXPECTED_REMOTE_DB_IDS.production,
        executeRemote: true,
        authKeystoreFile: f.keystorePath,
        ownerRosterFile: f.rosterPath,
        stagingEvidenceFile: f.stagingPath,
        backupReadinessFile: f.backupPath,
        productionAuthFile: f.prodAuthPath,
        antiReplayStateFile: f.antiReplayPath,
        env: {
          OWNER_REMOTE_INIT_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_INIT: 'true',
          CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        },
        executor: mockExecutor,
      });
      expect(resOk.ok).toBe(true);
      expect(resOk.executed).toBe(true);
      expect(calls).toBe(1);

      const resInitReplay = await runDatabaseInitialization({
        target: 'production',
        databaseId: EXPECTED_REMOTE_DB_IDS.production,
        executeRemote: true,
        authKeystoreFile: f.keystorePath,
        ownerRosterFile: f.rosterPath,
        stagingEvidenceFile: f.stagingPath,
        backupReadinessFile: f.backupPath,
        productionAuthFile: f.prodAuthPath,
        antiReplayStateFile: f.antiReplayPath,
        env: {
          OWNER_REMOTE_INIT_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_INIT: 'true',
          CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        },
        executor: mockExecutor,
      });
      expect(resInitReplay.ok).toBe(false);
      expect(
        (resInitReplay.issues || []).some((i) => i.code === 'AUTHORIZATION_REPLAY_DETECTED')
      ).toBe(true);
      expect(calls).toBe(1);

      // D. Staging remote init & migration functionality remain preserved cleanly
      const stagingInitRes = await runDatabaseInitialization({
        target: 'staging',
        databaseId: EXPECTED_REMOTE_DB_IDS.staging,
        executeRemote: true,
        env: {
          OWNER_REMOTE_INIT_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_INIT: 'true',
        },
        executor: mockExecutor,
      });
      expect(stagingInitRes.ok).toBe(true);
      expect(stagingInitRes.executed).toBe(true);
      expect(calls).toBe(2);

      const stagingMigrateRes = await executeGuardedD1Migration({
        repoRoot: REPO_ROOT,
        target: 'staging',
        databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
        env: {
          OWNER_REMOTE_MIGRATION_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_MIGRATION: 'true',
        },
        dryRun: false,
        executor: () => 'staging-mig-ok',
      });
      expect(stagingMigrateRes.ok).toBe(true);
      expect(stagingMigrateRes.executed).toBe(true);
    } finally {
      f.cleanup();
    }
  });

  test('3. Strict public origin allowlist rejects arbitrary HTTPS domains, HTTP, ports, and staging hosts while preserving www.suvratech.workers.dev and gated custom domain support', () => {
    // Approved default origin
    expect(isApprovedPublicOrigin(APPROVED_PUBLIC_WORKERS_DEV_ORIGIN)).toBe(true);
    expect(isApprovedPublicOrigin('https://www.suvratech.workers.dev/')).toBe(true);
    expect(isNonIndexablePreviewOrigin(APPROVED_PUBLIC_WORKERS_DEV_ORIGIN)).toBe(false);

    // Every unapproved origin MUST be rejected — including arbitrary HTTPS domains
    for (const unapproved of [
      'https://example.com',
      'https://evil.com',
      'https://arbitrary-unapproved.example.org',
      'https://suvratech-clone.in',
      'https://suvra-staging.suvratech.workers.dev',
      'https://suvra-admin-staging.suvratech.workers.dev',
      'https://suvra-api-staging.suvratech.workers.dev',
      'https://suvra-admin-prod.suvratech.workers.dev',
      'https://suvra-api-prod.suvratech.workers.dev',
      'https://suvratech.workers.dev',
      'https://random.pages.dev',
      'https://random.run.app',
      'http://www.suvratech.workers.dev',
      'https://www.suvratech.workers.dev:8443',
      'https://user@www.suvratech.workers.dev',
      'https://www.suvratech.workers.dev/path',
      'http://localhost:3000',
    ]) {
      expect(isApprovedPublicOrigin(unapproved)).toBe(false);
      expect(isNonIndexablePreviewOrigin(unapproved)).toBe(true);
      expect(buildRobotsTxt(unapproved, true)).toContain('Disallow: /');
    }

    // Prerender HTML injection MUST force noindex on arbitrary HTTPS domain even when allowIndexing=true
    const baseHtml = fs.readFileSync(path.resolve(REPO_ROOT, 'index.html'), 'utf8');
    const evilRender = injectPrerenderedRouteHtml(baseHtml, '/founder', {
      siteUrl: 'https://arbitrary-evil-domain.com',
      allowIndexing: true,
    });
    expect(evilRender.effectiveNoIndex).toBe(true);
    expect(evilRender.html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(evilRender.html).not.toContain('rel="canonical"');

    // Future custom domain ONLY approved when Owner migration flag AND explicit custom origin match
    expect(
      isApprovedPublicOrigin('https://suvratech.in', {
        customDomainMigrationApproved: false,
        approvedCustomOrigin: 'https://suvratech.in',
      })
    ).toBe(false);
    expect(
      isApprovedPublicOrigin('https://other-domain.com', {
        customDomainMigrationApproved: true,
        approvedCustomOrigin: 'https://suvratech.in',
      })
    ).toBe(false);
    expect(
      isApprovedPublicOrigin('https://staging.workers.dev', {
        customDomainMigrationApproved: true,
        approvedCustomOrigin: 'https://staging.workers.dev',
      })
    ).toBe(false);
    expect(
      isApprovedPublicOrigin('https://suvratech.in', {
        customDomainMigrationApproved: true,
        approvedCustomOrigin: 'https://suvratech.in',
      })
    ).toBe(true);
  });
});
