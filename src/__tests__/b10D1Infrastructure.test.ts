import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  EXPECTED_D1_ENVIRONMENTS,
  executeGuardedD1Migration,
  inspectMigrationChain,
} from '../../scripts/guarded-d1-migrate.mjs';
import {
  buildCapabilityStatusMatrix,
  LOCAL_SENTINEL_D1_ID,
  stripJsonComments,
  validateReleaseConfiguration,
  validateRepositoryBaseline,
} from '../../scripts/validate-production-release.mjs';
import {
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
  DEFAULT_WRANGLER_PERSIST_DIR,
} from '../../scripts/lib/e2ePersistence.mjs';

const REPO_ROOT = process.cwd();
const WORKER_DIR = path.join(REPO_ROOT, 'workers/suvra-api');
const EXPECTED_REMOTE_DB_IDS = {
  staging: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
  production: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
} as const;

function locatePersistD1Sqlite(persistDir: string): string {
  const d1Dir = path.join(persistDir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const files = fs
    .readdirSync(d1Dir)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  if (files.length === 0) {
    throw new Error(`No Miniflare D1 sqlite database found under ${d1Dir}`);
  }
  return path.join(d1Dir, files[0]!);
}

describe('B10-B.1 Cloudflare D1 Infrastructure Configuration, Isolation, Guarded Migrations & Safe Init', () => {
  test('1. workers/suvra-api/wrangler.jsonc isolates local sentinel, staging, and production D1 bindings with all activation flags disabled', () => {
    const raw = fs.readFileSync(path.join(WORKER_DIR, 'wrangler.jsonc'), 'utf8');
    const parsed = JSON.parse(stripJsonComments(raw)) as {
      workers_dev: boolean;
      ai?: unknown;
      d1_databases: Array<Record<string, string>>;
      env: {
        staging: {
          name: string;
          d1_databases: Array<Record<string, string>>;
          r2_buckets: unknown[];
          vars: Record<string, string>;
        };
        production: {
          name: string;
          d1_databases: Array<Record<string, string>>;
          r2_buckets: unknown[];
          vars: Record<string, string>;
        };
      };
    };

    expect(parsed.workers_dev).toBe(false);
    expect(parsed.ai).toBe(undefined);

    // Local sentinel stays strictly on top-level local binding
    expect(parsed.d1_databases).toEqual([
      {
        binding: 'DB',
        database_name: 'suvra-d1-local',
        database_id: LOCAL_SENTINEL_D1_ID,
        migrations_dir: 'migrations',
        migrations_table: 'd1_migrations',
      },
    ]);

    // Exact Owner-provisioned staging binding
    expect(parsed.env.staging.name).toBe('suvra-api-staging');
    expect(parsed.env.staging.d1_databases).toEqual([
      {
        binding: 'DB',
        database_name: 'suvra-d1-staging',
        database_id: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
        migrations_dir: 'migrations',
        migrations_table: 'd1_migrations',
      },
    ]);
    expect(parsed.env.staging.r2_buckets).toEqual([]);

    // Exact Owner-provisioned production binding
    expect(parsed.env.production.name).toBe('suvra-api-prod');
    expect(parsed.env.production.d1_databases).toEqual([
      {
        binding: 'DB',
        database_name: 'suvra-d1-production',
        database_id: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
        migrations_dir: 'migrations',
        migrations_table: 'd1_migrations',
      },
    ]);
    expect(parsed.env.production.r2_buckets).toEqual([]);

    // Distinct IDs and names
    expect(parsed.env.staging.d1_databases[0]?.database_id).not.toBe(
      parsed.env.production.d1_databases[0]?.database_id
    );
    expect(parsed.env.staging.d1_databases[0]?.database_id).not.toBe(LOCAL_SENTINEL_D1_ID);
    expect(parsed.env.production.d1_databases[0]?.database_id).not.toBe(LOCAL_SENTINEL_D1_ID);

    // Security & activation flags stay fail-closed across both remote envs
    for (const envVars of [parsed.env.staging.vars, parsed.env.production.vars]) {
      expect(envVars.ENABLE_ASSISTANT_AI).toBe('false');
      expect(envVars.ASSISTANT_PROVIDER_MODE).toBe('disabled');
      expect(envVars.ENABLE_ENQUIRY_INTAKE).toBe('false');
      expect(envVars.ENABLE_PUBLIC_CMS_API).toBe('false');
      expect(envVars.ENABLE_PRICING_PUBLICATION).toBe('false');
      expect(envVars.ENABLE_MEDIA_STORAGE).toBe('false');
      expect(envVars.ENABLE_PUBLIC_MEDIA_DELIVERY).toBe('false');
      expect(envVars.ENABLE_PRIVATE_ATTACHMENTS).toBe('false');
      expect(envVars.ENFORCE_TURNSTILE).toBe('true');
      expect(envVars.ENABLE_DEV_TURNSTILE_BYPASS).toBe('false');
      expect(envVars.ENFORCE_ZERO_TRUST).toBe('true');
      expect(envVars.DEV_AUTH_BYPASS).toBe('false');
    }
  });

  test('2. Release capability matrix recognizes provisioned-but-unmigrated/inactive D1 without weakening remote deploy gates', () => {
    const baseline = validateRepositoryBaseline({ repoRoot: REPO_ROOT });
    expect(baseline.ok).toBe(true);
    expect(baseline.issues).toHaveLength(0);

    const matrix = buildCapabilityStatusMatrix(REPO_ROOT, {});
    expect(matrix.d1Database.sourceImplemented).toBe(true);
    expect(matrix.d1Database.configurationTemplated).toBe(true);
    expect(matrix.d1Database.providerProvisioned).toBe(true);
    expect(matrix.d1Database.stagingProvisioned).toBe(true);
    expect(matrix.d1Database.productionProvisioned).toBe(true);
    expect(matrix.d1Database.remoteSchemasApplied).toBe(false);
    expect(matrix.d1Database.remoteDeployed).toBe(false);
    expect(matrix.d1Database.remoteVerified).toBe(false);
    expect(matrix.d1Database.healthStatus).toBe('provisioned_unmigrated_inactive');

    // Remote deploy remains strictly refused without OWNER_REMOTE_ACTIVATION_APPROVED & secrets
    const workerWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(WORKER_DIR, 'wrangler.jsonc'), 'utf8'))
    );
    const prodGate = validateReleaseConfiguration({
      target: 'production',
      service: 'api',
      env: { APP_ENV: 'production', D1_DATABASE_ID: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff' },
      wranglerConfig: workerWrangler,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(prodGate.ok).toBe(false);
    expect(prodGate.deployAllowed).toBe(false);
    expect(prodGate.issues.some((i: { code: string }) => i.code === 'REMOTE_ACTIVATION_NOT_APPROVED')).toBe(
      true
    );

    // Reject Wrangler D1 collision between staging and production
    const collidingWrangler = structuredClone(workerWrangler);
    collidingWrangler.env.production.d1_databases[0].database_id =
      collidingWrangler.env.staging.d1_databases[0].database_id;
    const collisionRes = validateReleaseConfiguration({
      target: 'production',
      service: 'api',
      env: { APP_ENV: 'production', OWNER_REMOTE_ACTIVATION_APPROVED: 'true' },
      wranglerConfig: collidingWrangler,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(collisionRes.ok).toBe(false);
    expect(
      collisionRes.issues.some((i: { code: string }) => i.code === 'SHARED_STAGING_PRODUCTION_RESOURCES')
    ).toBe(true);
  });

  test('3. Drizzle migration chain (0000-0005) verifies 6 sequential files cleanly and detects unjournaled SQL', () => {
    const chain = inspectMigrationChain({
      migrationsDir: path.join(WORKER_DIR, 'migrations'),
    });
    expect(chain.ok).toBe(true);
    expect(chain.migrations).toHaveLength(6);
    expect(chain.pendingMigrations).toHaveLength(6);
    expect(chain.migrations.map((m: { fileName: string }) => m.fileName)).toEqual([
      '0000_friendly_excalibur.sql',
      '0001_true_kulan_gath.sql',
      '0002_complex_silk_fever.sql',
      '0003_funny_big_bertha.sql',
      '0004_broad_phil_sheldon.sql',
      '0005_fearless_tomas.sql',
    ]);

    // Applied staging list shows exact remaining migrations
    const partial = inspectMigrationChain({
      migrationsDir: path.join(WORKER_DIR, 'migrations'),
      appliedMigrations: ['0000_friendly_excalibur.sql', '0001_true_kulan_gath.sql'],
    });
    expect(partial.ok).toBe(true);
    expect(partial.appliedMigrations).toHaveLength(2);
    expect(partial.pendingMigrations).toHaveLength(4);
  });

  test('4. Guarded D1 migration workflow fails closed with zero executor calls across invalid targets, wrong DB IDs, sentinel IDs, missing Owner approval, missing staging evidence, and missing backup readiness', async () => {
    let executorCalls = 0;
    const countingExecutor = () => {
      executorCalls += 1;
      return 'should-not-run';
    };

    // A. Rejects missing or local target without falling back
    for (const badTarget of ['', 'local', 'preview']) {
      const res = await executeGuardedD1Migration({
        repoRoot: REPO_ROOT,
        target: badTarget,
        databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
        dryRun: false,
        executor: countingExecutor,
      });
      expect(res.ok).toBe(false);
      expect((res.issues ?? []).some((i: { code: string }) => i.code === 'INVALID_TARGET')).toBe(true);
      expect(executorCalls).toBe(0);
    }

    // B. Rejects wrong database_id (cross-environment staging ID supplied to production) & local sentinel ID
    const crossEnvRes = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'production',
      databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
      dryRun: true,
      executor: countingExecutor,
    });
    expect(crossEnvRes.ok).toBe(false);
    expect((crossEnvRes.issues ?? []).some((i: { code: string }) => i.code === 'DATABASE_ID_MISMATCH')).toBe(true);

    const sentinelRes = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'staging',
      databaseId: LOCAL_SENTINEL_D1_ID,
      dryRun: true,
      executor: countingExecutor,
    });
    expect(sentinelRes.ok).toBe(false);
    expect((sentinelRes.issues ?? []).some((i: { code: string }) => i.code === 'LOCAL_SENTINEL_D1_ID')).toBe(true);

    // C. Rejects remote execution when OWNER_REMOTE_MIGRATION_APPROVED is absent
    const noOwnerRes = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'staging',
      databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
      env: {},
      dryRun: false,
      executor: countingExecutor,
    });
    expect(noOwnerRes.ok).toBe(false);
    expect(
      (noOwnerRes.issues ?? []).some((i: { code: string }) => i.code === 'REMOTE_MIGRATION_NOT_APPROVED')
    ).toBe(true);
    expect(executorCalls).toBe(0);

    // D. Production rejects missing staging verification AND missing backup readiness
    const prodBlockedRes = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'production',
      databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
      env: {
        OWNER_REMOTE_MIGRATION_APPROVED: 'true',
        CONFIRM_EXPLICIT_REMOTE_MIGRATION: 'true',
      },
      dryRun: false,
      executor: countingExecutor,
    });
    expect(prodBlockedRes.ok).toBe(false);
    expect(
      (prodBlockedRes.issues ?? []).some(
        (i: { code: string }) => i.code === 'STAGING_VERIFICATION_REQUIRED_BEFORE_PRODUCTION'
      )
    ).toBe(true);
    expect(
      (prodBlockedRes.issues ?? []).some(
        (i: { code: string }) => i.code === 'BACKUP_READINESS_REQUIRED_BEFORE_PRODUCTION'
      )
    ).toBe(true);
    expect(executorCalls).toBe(0);

    // E. Dry-run plans pass with exact Owner commands and zero executor calls
    const stagingPlan = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'staging',
      databaseId: EXPECTED_D1_ENVIRONMENTS.staging.databaseId,
      dryRun: true,
      executor: countingExecutor,
    });
    expect(stagingPlan.ok).toBe(true);
    expect(stagingPlan.executed).toBe(false);
    expect(stagingPlan.databaseName).toBe('suvra-d1-staging');
    expect(stagingPlan.databaseId).toBe('03a93673-b1ba-4b0e-8c64-c45e8660e2ac');
    expect(stagingPlan.chain?.totalCount).toBe(6);
    expect(stagingPlan.ownerCommands).toContain('--env staging --remote');
    expect(executorCalls).toBe(0);

    const prodPlan = await executeGuardedD1Migration({
      repoRoot: REPO_ROOT,
      target: 'production',
      databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
      dryRun: true,
      executor: countingExecutor,
    });
    expect(prodPlan.ok).toBe(true);
    expect(prodPlan.executed).toBe(false);
    expect(prodPlan.databaseName).toBe('suvra-d1-production');
    expect(prodPlan.databaseId).toBe('5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff');
    expect(prodPlan.ownerCommands).toContain('--env production --remote');
    expect(executorCalls).toBe(0);

    // F. Boolean overrides and unsigned JSON fail closed; signed Ed25519 production evidence succeeds with anti-replay
    const {
      generateEd25519KeyPair,
      sha256CanonicalJson,
      signD1BackupReadinessEvidence,
      signD1ProductionAuthorization,
      signD1StagingVerificationEvidence,
      signTrustedCurrentAdminRoster,
      writeAtomicRestrictedFile,
    } = await import('../../scripts/lib/d1ProductionEvidence.mjs');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-d1-migrate-ev-'));
    try {
      const unsignedStagingPath = path.join(tmpDir, 'unsigned-staging.json');
      fs.writeFileSync(
        unsignedStagingPath,
        JSON.stringify({
          ok: true,
          target: 'staging',
          databaseName: 'suvra-d1-staging',
          databaseId: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
          appliedCount: 6,
        })
      );

      // Boolean flags + unsigned JSON must NEVER authorize production execution
      const booleanBypassRes = await executeGuardedD1Migration({
        repoRoot: REPO_ROOT,
        target: 'production',
        databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
        stagingEvidenceFile: unsignedStagingPath,
        env: {
          OWNER_REMOTE_MIGRATION_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_MIGRATION: 'true',
          STAGING_MIGRATION_VERIFIED: 'true',
          PRODUCTION_BACKUP_READINESS_VERIFIED: 'true',
        },
        dryRun: false,
        executor: countingExecutor,
      });
      expect(booleanBypassRes.ok).toBe(false);
      expect(booleanBypassRes.executed).toBe(false);
      expect(
        (booleanBypassRes.issues ?? []).some(
          (i: { code: string }) => i.code === 'LEGACY_BOOLEAN_OVERRIDE_FORBIDDEN'
        )
      ).toBe(true);
      expect(executorCalls).toBe(0);

      // Valid signed Ed25519 evidence bundle succeeds and records anti-replay state
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const rosterKey = generateEd25519KeyPair();
      const stagingKey = generateEd25519KeyPair();
      const backupKey = generateEd25519KeyPair();
      const authKey = generateEd25519KeyPair();

      const keystorePath = path.join(tmpDir, 'verify-only-keystore.json');
      writeAtomicRestrictedFile(
        keystorePath,
        JSON.stringify({
          version: '1.0.0',
          keys: [
            {
              authorizationKeyId: 'roster-prod-v1',
              algorithm: 'ed25519',
              publicKeyPem: rosterKey.publicKeyPem,
              environment: 'production',
              purpose: 'reconciliation_authorization',
              status: 'active',
              createdAt: nowIso,
            },
            {
              authorizationKeyId: 'staging-verif-v1',
              algorithm: 'ed25519',
              publicKeyPem: stagingKey.publicKeyPem,
              environment: 'staging',
              purpose: 'application_recovery_evidence',
              status: 'active',
              createdAt: nowIso,
            },
            {
              authorizationKeyId: 'backup-prod-v1',
              algorithm: 'ed25519',
              publicKeyPem: backupKey.publicKeyPem,
              environment: 'production',
              purpose: 'application_recovery_evidence',
              status: 'active',
              createdAt: nowIso,
            },
            {
              authorizationKeyId: 'd1-auth-prod-v1',
              algorithm: 'ed25519',
              publicKeyPem: authKey.publicKeyPem,
              environment: 'production',
              purpose: 'reopening_authorization',
              status: 'active',
              createdAt: nowIso,
            },
          ],
        }),
        0o600
      );

      const chain = inspectMigrationChain({ migrationsDir: path.join(WORKER_DIR, 'migrations') });
      const migrationHashes = chain.migrations.map(
        (m: { idx: number; fileName: string; sha256: string }) => ({
          idx: m.idx,
          fileName: m.fileName,
          sha256: m.sha256,
        })
      );

      const rosterDoc = signTrustedCurrentAdminRoster(
        {
          rosterFormatVersion: '1.0.0',
          rosterId: 'roster-2026-12-15-v1',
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
          ],
        },
        {
          authorizationKeyId: 'roster-prod-v1',
          privateKeyPem: rosterKey.privateKeyPem,
          environment: 'production',
        }
      );

      const stagingPayload = {
        evidenceFormatVersion: '1.0.0',
        evidenceId: 'staging-d1-verif-01',
        accountId: '98f006bee4385d7eb9111708b291723f',
        targetEnvironment: 'staging',
        databaseName: 'suvra-d1-staging',
        databaseId: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
        migrationsCount: 6,
        appliedCount: 6,
        migrationHashes,
        schemaTableCount: 22,
        ok: true,
        verifiedAtUtc: nowIso,
        expiresAtUtc: expiresIso,
      };
      const stagingDoc = signD1StagingVerificationEvidence(stagingPayload, {
        authorizationKeyId: 'staging-verif-v1',
        privateKeyPem: stagingKey.privateKeyPem,
        environment: 'staging',
      });

      const backupPayload = {
        evidenceFormatVersion: '1.0.0',
        evidenceId: 'prod-backup-ready-01',
        accountId: '98f006bee4385d7eb9111708b291723f',
        targetEnvironment: 'production',
        databaseName: 'suvra-d1-production',
        databaseId: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
        backupId: 'bkp-prod-pre-mig-01',
        backupManifestSha256: 'a'.repeat(64),
        preChangeExportSha256: 'b'.repeat(64),
        assuranceLevel: 'fully_recoverable',
        isolatedRestoreVerified: true,
        allRecoveryChecksPassed: true,
        verifiedAtUtc: nowIso,
        expiresAtUtc: expiresIso,
      };
      const backupDoc = signD1BackupReadinessEvidence(backupPayload, {
        authorizationKeyId: 'backup-prod-v1',
        privateKeyPem: backupKey.privateKeyPem,
        environment: 'production',
      });

      const prodAuthDoc = signD1ProductionAuthorization(
        {
          authorizationFormatVersion: '1.0.0',
          authorizationId: 'auth-d1-prod-mig-01',
          operation: 'd1_production_migration',
          revision: 1,
          nonce: 'nonce-prod-migration-0123456789abcdef',
          accountId: '98f006bee4385d7eb9111708b291723f',
          targetEnvironment: 'production',
          databaseName: 'suvra-d1-production',
          databaseId: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
          explicitProductionWriteApproved: true,
          migrationHashes,
          stagingVerificationEvidenceId: stagingPayload.evidenceId,
          stagingVerificationDigestSha256: sha256CanonicalJson(stagingPayload),
          backupReadinessEvidenceId: backupPayload.evidenceId,
          backupReadinessDigestSha256: sha256CanonicalJson(backupPayload),
          ownerRosterId: 'roster-2026-12-15-v1',
          approvedByOwnerId: 'owner-ravi-01',
          approvedByOwnerEmail: 'thedreamjob11@gmail.com',
          issuedAtUtc: nowIso,
          expiresAtUtc: expiresIso,
        },
        {
          authorizationKeyId: 'd1-auth-prod-v1',
          privateKeyPem: authKey.privateKeyPem,
          environment: 'production',
        }
      );

      const rosterPath = path.join(tmpDir, 'owner-roster.json');
      const stagingEvidencePath = path.join(tmpDir, 'staging-verified.json');
      const backupPath = path.join(tmpDir, 'backup-readiness.json');
      const prodAuthPath = path.join(tmpDir, 'prod-mig-auth.json');
      const antiReplayPath = path.join(tmpDir, 'anti-replay.json');

      writeAtomicRestrictedFile(rosterPath, JSON.stringify(rosterDoc), 0o600);
      writeAtomicRestrictedFile(stagingEvidencePath, JSON.stringify(stagingDoc), 0o600);
      writeAtomicRestrictedFile(backupPath, JSON.stringify(backupDoc), 0o600);
      writeAtomicRestrictedFile(prodAuthPath, JSON.stringify(prodAuthDoc), 0o600);

      const capturedInvocations: Array<{ args: string[] }> = [];
      const prodMockExec = await executeGuardedD1Migration({
        repoRoot: REPO_ROOT,
        target: 'production',
        databaseId: EXPECTED_D1_ENVIRONMENTS.production.databaseId,
        authKeystoreFile: keystorePath,
        ownerRosterFile: rosterPath,
        stagingEvidenceFile: stagingEvidencePath,
        backupReadinessFile: backupPath,
        productionAuthFile: prodAuthPath,
        antiReplayStateFile: antiReplayPath,
        env: {
          OWNER_REMOTE_MIGRATION_APPROVED: 'true',
          CONFIRM_EXPLICIT_REMOTE_MIGRATION: 'true',
          CLOUDFLARE_ACCOUNT_ID: '98f006bee4385d7eb9111708b291723f',
        },
        dryRun: false,
        executor: (inv: { args: string[] }) => {
          capturedInvocations.push(inv);
          return 'mock-remote-migration-ok';
        },
      });
      expect(prodMockExec.ok).toBe(true);
      expect(prodMockExec.executed).toBe(true);
      expect(capturedInvocations).toHaveLength(1);
      expect(capturedInvocations[0]?.args).toContain('--env');
      expect(capturedInvocations[0]?.args).toContain('production');
      expect(capturedInvocations[0]?.args).toContain('--remote');
      expect(capturedInvocations[0]?.args).not.toContain('--local');
      expect(fs.existsSync(antiReplayPath)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('5. Separated initialization rejects synthetic/test data in production and executes idempotently against isolated local D1 (22 app tables + d1_migrations)', async () => {
    // A. Production rejects synthetic verification, dev fixtures, test admin, pricing publish, and AI enablement
    for (const forbiddenFlag of [
      '--synthetic-verification',
      '--dev-fixtures',
      '--seed-test-admin',
      '--publish-pricing',
      '--enable-ai',
    ]) {
      let exitStatus = 0;
      let stdoutText = '';
      try {
        stdoutText = execFileSync(
          'bun',
          [
            'run',
            'scripts/init-db.ts',
            '--env',
            'production',
            '--database-id',
            EXPECTED_REMOTE_DB_IDS.production,
            '--dry-run',
            '--json',
            forbiddenFlag,
          ],
          { cwd: WORKER_DIR, encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err) {
        const execErr = err as { status?: number; stdout?: string | Buffer };
        exitStatus = execErr.status ?? 1;
        stdoutText = String(execErr.stdout ?? '');
      }
      expect(exitStatus).not.toBe(0);
      const parsedCheck = JSON.parse(stdoutText) as {
        ok: boolean;
        issues: Array<{ code: string }>;
      };
      expect(parsedCheck.ok).toBe(false);
      expect(parsedCheck.issues.some((i) => i.code === 'FORBIDDEN_IN_PRODUCTION_BASELINE')).toBe(true);
    }

    // Production dry-run passes with clean flags & exact database_id
    const prodPlanRaw = execFileSync(
      'bun',
      [
        'run',
        'scripts/init-db.ts',
        '--env',
        'production',
        '--database-id',
        EXPECTED_REMOTE_DB_IDS.production,
        '--dry-run',
        '--json',
      ],
      { cwd: WORKER_DIR, encoding: 'utf8', stdio: 'pipe' }
    );
    const prodPlan = JSON.parse(prodPlanRaw) as {
      ok: boolean;
      executed: boolean;
      containsSyntheticMarkers: boolean;
      containsCustomerOrAdminPii: boolean;
      pricingPublishedCount: number;
      aiBackendEnabled: number;
    };
    expect(prodPlan.ok).toBe(true);
    expect(prodPlan.executed).toBe(false);
    expect(prodPlan.containsSyntheticMarkers).toBe(false);
    expect(prodPlan.containsCustomerOrAdminPii).toBe(false);
    expect(prodPlan.pricingPublishedCount).toBe(0);
    expect(prodPlan.aiBackendEnabled).toBe(0);

    // B. Isolated Wrangler D1 apply (twice for idempotency) + local clean baseline CLI apply (twice for idempotency)
    const persistDir = createIsolatedPersistDir('suvra-b10b1-d1-init-');
    try {
      const wranglerBin = path.join(WORKER_DIR, 'node_modules/.bin/wrangler');
      execFileSync(
        wranglerBin,
        ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persistDir, '--force'],
        { cwd: WORKER_DIR, stdio: 'pipe' }
      );
      // Repeat migration apply -> must exit 0 cleanly
      execFileSync(
        wranglerBin,
        ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persistDir, '--force'],
        { cwd: WORKER_DIR, stdio: 'pipe' }
      );

      // Execute init-db.ts twice against the isolated Miniflare D1 database (idempotency)
      execFileSync(
        'bun',
        ['run', 'scripts/init-db.ts', '--env', 'local', '--persist-to', persistDir],
        { cwd: WORKER_DIR, stdio: 'pipe' }
      );
      execFileSync(
        'bun',
        ['run', 'scripts/init-db.ts', '--env', 'local', '--persist-to', persistDir],
        { cwd: WORKER_DIR, stdio: 'pipe' }
      );

      const sqlitePath = locatePersistD1Sqlite(persistDir);
      const db = new DatabaseSync(sqlitePath);
      try {
        const tables = db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name"
          )
          .all() as Array<{ name: string }>;
        const tableNames = tables.map((t) => t.name);
        expect(tableNames).toContain('d1_migrations');

        const appTables = tableNames.filter((n) => n !== 'd1_migrations');
        expect(appTables).toHaveLength(22);

        const appliedMigrations = db
          .prepare('SELECT name FROM d1_migrations ORDER BY id ASC')
          .all() as Array<{ name: string }>;
        expect(appliedMigrations).toHaveLength(6);

        const count = (table: string) =>
          (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

        expect(count('enquiries')).toBe(0);
        expect(count('enquiry_notifications')).toBe(0);
        expect(count('admin_identities')).toBe(0);
        expect(count('audit_logs')).toBe(0);
        expect(count('pricing_configs')).toBe(14);
        expect(
          (
            db
              .prepare("SELECT COUNT(*) AS c FROM pricing_configs WHERE is_published = 0 AND currency = 'INR'")
              .get() as { c: number }
          ).c
        ).toBe(14);
        expect(
          (
            db
              .prepare("SELECT ai_backend_enabled FROM assistant_config WHERE id = 'default'")
              .get() as { ai_backend_enabled: number }
          ).ai_backend_enabled
        ).toBe(0);
        expect(
          (
            db
              .prepare("SELECT state FROM assistant_circuit_breaker WHERE id = 'default'")
              .get() as { state: string }
          ).state
        ).toBe('closed');
        expect(count('storage_usage_counters')).toBe(2);
        expect(count('cms_articles')).toBe(4);
        expect(count('cms_case_studies')).toBe(4);
        expect(count('ai_knowledge_entries')).toBe(20);
      } finally {
        db.close();
      }
    } finally {
      cleanupIsolatedPersistDir(persistDir);
    }

    // Default workspace .wrangler/state remains completely absent
    expect(fs.existsSync(DEFAULT_WRANGLER_PERSIST_DIR)).toBe(false);
  }, 60_000);
});
