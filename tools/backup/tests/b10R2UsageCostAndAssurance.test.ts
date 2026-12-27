import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import {
  ApplicationRecoveryError,
  computeApplicationRecoveryResultDigest,
  probeIsolatedWorkerApplicationRecovery,
  signApplicationRecoveryEvidence,
  signReopeningAuthorization,
  verifyApplicationRecoveryEvidence,
  verifyReopeningAuthorization,
} from '../src/appRecovery';
import { loadAndValidateBackupConfig } from '../src/config';
import {
  checkPreNetworkBudgetGate,
  evaluateCostPreflight,
  signRemoteProviderUsageEvidence,
  validateRemoteProviderAuthorization,
} from '../src/costPreflight';
import { sha256Hex } from '../src/crypto';
import {
  createInMemoryAuthorizationAuthority,
  createInMemoryKeyManager,
  generateEd25519AuthorizationKeyPair,
  writeVerifierOnlyAuthorizationKeystore,
} from '../src/keyManager';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import { createPrivateStagingDir, zeroAndRemoveDir } from '../src/pathSafety';
import { scanRemoteS3R2Sources } from '../src/r2Source';
import {
  signSecurityReconciliationLedger,
  signTrustedCurrentAdminRoster,
} from '../src/reconcile';
import {
  authorizeProductionReopening,
  BackupRestoreError,
  recordApplicationRecoveryVerification,
  restoreBackupToIsolatedTarget,
} from '../src/restore';
import { executeRetentionPrune } from '../src/retention';
import {
  createDurableRequestAccountant,
  loadOperationalState,
  OperationalStateError,
  recordMonthlyRequests,
  recordStorageReservationEvent,
  saveOperationalState,
} from '../src/state';
import { createLocalVaultDestination } from '../src/storageLocal';
import { createOciObjectStorageDestination } from '../src/storageOci';
import type {
  ApplicationRecoveryChecksExecuted,
  BackupConfig,
  RemoteProviderUsageEvidence,
  RuntimeEnvironment,
  SignedRemoteProviderUsageEvidence,
} from '../src/types';
import { verifyBackupArtifactSet } from '../src/verify';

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

function seedBackupFixtures(rootDir: string, options?: { extraLargeBlobBytes?: number }) {
  fs.mkdirSync(rootDir, { recursive: true });
  const dbPath = path.join(rootDir, 'source-d1.sqlite');
  const r2Dir = path.join(rootDir, 'source-r2');
  const now = '2026-12-10T01:00:00.000Z';

  applyRepoMigrations(dbPath);
  fs.mkdirSync(path.join(r2Dir, 'public_cms', 'articles'), { recursive: true });
  fs.mkdirSync(path.join(r2Dir, 'private_attachments', 'evidence'), { recursive: true });

  const pubImg = Buffer.from('SUVRA_R2_PUBLIC_ASSET_B10R2');
  const prvPdf = Buffer.from('SUVRA_R2_PRIVATE_NDA_B10R2');
  const wthImg = Buffer.from('SUVRA_R2_WITHDRAWN_B10R2');
  fs.writeFileSync(path.join(r2Dir, 'public_cms', 'articles', 'cover.png'), pubImg);
  fs.writeFileSync(path.join(r2Dir, 'public_cms', 'articles', 'withdrawn.png'), wthImg);
  fs.writeFileSync(path.join(r2Dir, 'private_attachments', 'evidence', 'nda.pdf'), prvPdf);

  let bigBlobBuf: Buffer | undefined;
  if (options?.extraLargeBlobBytes) {
    bigBlobBuf = crypto.randomBytes(options.extraLargeBlobBytes);
    fs.writeFileSync(path.join(r2Dir, 'public_cms', 'articles', 'high-entropy.bin'), bigBlobBuf);
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES
         ('adm-owner-1', 'cloudflare_access', 'sub-own1', 'https://suvra.cloudflareaccess.com', 'owner@suvra.example', 'owner', 1, ?, ?),
         ('adm-deact-1', 'cloudflare_access', 'sub-dea1', 'https://suvra.cloudflareaccess.com', 'deact@suvra.example', 'editor', 1, ?, ?)`
    ).run(now, now, now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 1, 'Welcome to Suvra Technologies.', 'Quick Answers active.', ?)`
    ).run(now);

    const mediaStmt = db.prepare(
      `INSERT INTO media_assets (
        id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized,
        declared_mime_type, sniffed_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status,
        screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at
      ) VALUES (?, ?, ?, 'standard', ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?)`
    );
    mediaStmt.run('ma-pub-1', 'public_cms', 'cms_article_cover', 'articles/cover.png', 'cover.png', 'image/png', 'image/png', 'png', pubImg.length, sha256Hex(pubImg), 'approved', now, now, now);
    mediaStmt.run('ma-wth-1', 'public_cms', 'cms_article_cover', 'articles/withdrawn.png', 'withdrawn.png', 'image/png', 'image/png', 'png', wthImg.length, sha256Hex(wthImg), 'withdrawn', now, now, now);
    mediaStmt.run('ma-prv-1', 'private_attachments', 'client_authorization_evidence', 'evidence/nda.pdf', 'nda.pdf', 'application/pdf', 'application/pdf', 'pdf', prvPdf.length, sha256Hex(prvPdf), 'approved', now, now, now);
    if (bigBlobBuf) {
      mediaStmt.run('ma-big-1', 'public_cms', 'cms_article_cover', 'articles/high-entropy.bin', 'high-entropy.bin', 'application/octet-stream', 'application/octet-stream', 'bin', bigBlobBuf.length, sha256Hex(bigBlobBuf), 'approved', now, now, now);
    }

    db.prepare(
      `INSERT INTO enquiries (
        id, reference_code, source_channel, full_name, email, services_json, budget_range, timeline,
        lawful_basis, enquiry_notice_acknowledged, processing_consent, marketing_consent,
        privacy_notice_version, status, version, deletion_requested_at, legal_hold, created_at, updated_at
      ) VALUES ('enq-b10r2-1', 'SUV-2026-R2001', 'start_project', 'Applicant One', 'applicant@example.com', '["web-platforms"]', 'INR 2L-5L', '1-2 months',
        'consent', 1, 1, 0, 'b04-local-test-v1', 'new', 1, ?, 0, ?, ?)`
    ).run(now, now, now);
    db.prepare(
      `INSERT INTO enquiry_notifications (id, enquiry_id, channel, status, dedupe_key, created_at, updated_at)
       VALUES ('notif-b10r2-1', 'enq-b10r2-1', 'email_founder', 'pending', 'dedupe-enq-b10r2-1', ?, ?)`
    ).run(now, now);
  } finally {
    db.close();
  }

  return {
    dbPath,
    r2Dir,
    now,
    pubSha: sha256Hex(pubImg),
    prvSha: sha256Hex(prvPdf),
  };
}

function makeMultiPurposeAuthority(env: RuntimeEnvironment = 'local') {
  const createdAt = '2026-12-10T00:00:00.000Z';
  const rec = generateEd25519AuthorizationKeyPair();
  const usage = generateEd25519AuthorizationKeyPair();
  const app = generateEd25519AuthorizationKeyPair();
  const reopen = generateEd25519AuthorizationKeyPair();
  return createInMemoryAuthorizationAuthority(
    [
      {
        authorizationKeyId: `rec-${env}-1`,
        algorithm: 'ed25519',
        publicKeyPem: rec.publicKeyPem,
        privateKeyPem: rec.privateKeyPem,
        environment: env,
        purpose: 'reconciliation_authorization',
        status: 'active',
        createdAt,
      },
      {
        authorizationKeyId: `usage-${env}-1`,
        algorithm: 'ed25519',
        publicKeyPem: usage.publicKeyPem,
        privateKeyPem: usage.privateKeyPem,
        environment: env,
        purpose: 'provider_usage_evidence',
        status: 'active',
        createdAt,
      },
      {
        authorizationKeyId: `app-${env}-1`,
        algorithm: 'ed25519',
        publicKeyPem: app.publicKeyPem,
        privateKeyPem: app.privateKeyPem,
        environment: env,
        purpose: 'application_recovery_evidence',
        status: 'active',
        createdAt,
      },
      {
        authorizationKeyId: `reopen-${env}-1`,
        algorithm: 'ed25519',
        publicKeyPem: reopen.publicKeyPem,
        privateKeyPem: reopen.privateKeyPem,
        environment: env,
        purpose: 'reopening_authorization',
        status: 'active',
        createdAt,
      },
    ],
    env
  );
}

function makeUsageDoc(overrides: Partial<RemoteProviderUsageEvidence> = {}): RemoteProviderUsageEvidence {
  return {
    evidenceFormatVersion: '2.0.0',
    evidenceId: 'usage-ev-001',
    provider: 'oci',
    accountId: 'ocid1.tenancy.synthetic.001',
    region: 'ap-hyderabad-1',
    namespace: 'nssynthetic1',
    destinationIdentity: 'suvra-backup-bucket',
    sourceIdentities: {
      cloudflareAccountId: 'cf-acc-001',
      d1DatabaseId: 'cf-d1-001',
      r2PublicBucket: 'suvra-public-media',
      r2PrivateBucket: 'suvra-private-attachments',
    },
    allowedOperations: ['preflight', 'backup', 'verify', 'restore', 'prune'],
    alwaysFreeEligibleVerified: true,
    explicitRemoteActivationApproved: true,
    capturedAtUtc: '2026-12-10T04:00:00.000Z',
    expiresAtUtc: '2026-12-10T08:00:00.000Z',
    accountWideStorageBytesUsed: 1_000_000,
    accountWideMonthlyRequestsUsed: 120,
    accountStorageAllowanceBytes: 10_000_000_000,
    accountMonthlyRequestAllowance: 25_000,
    providerBreakdown: {
      cloudflare_d1: { monthlyRequestsUsed: 20, monthlyAllowance: 10_000 },
      cloudflare_r2: { storageBytesUsed: 500_000, monthlyRequestsUsed: 40, monthlyAllowance: 10_000 },
      oci: { storageBytesUsed: 1_000_000, monthlyRequestsUsed: 60, storageAllowanceBytes: 10_000_000_000, monthlyAllowance: 25_000 },
    },
    ...overrides,
  };
}

function makeOciConfig(tmp: string, overrides: Record<string, string | undefined> = {}): BackupConfig {
  return loadAndValidateBackupConfig({
    BACKUP_MODE: 'simulation',
    BACKUP_STORAGE_PROVIDER: 'oci',
    BACKUP_LOCAL_VAULT_DIR: path.join(tmp, 'vault'),
    BACKUP_STATE_DIR: path.join(tmp, 'state'),
    BACKUP_OCI_BUCKET: 'suvra-backup-bucket',
    BACKUP_OCI_REGION: 'ap-hyderabad-1',
    BACKUP_OCI_NAMESPACE: 'nssynthetic1',
    BACKUP_OCI_TENANCY_OCID: 'ocid1.tenancy.synthetic.001',
    BACKUP_CLOUDFLARE_ACCOUNT_ID: 'cf-acc-001',
    BACKUP_CLOUDFLARE_D1_DATABASE_ID: 'cf-d1-001',
    BACKUP_R2_PUBLIC_BUCKET: 'suvra-public-media',
    BACKUP_R2_PRIVATE_BUCKET: 'suvra-private-attachments',
    BACKUP_MAX_STORAGE_BYTES: '10000000000',
    BACKUP_MAX_MONTHLY_REQUESTS: '25000',
    ...overrides,
  });
}

describe('B10-R2.6 / R2.7 / R2.8 — Authenticated Usage Evidence, Execution Cost Enforcement & Restore Assurance', () => {
  test('[B10-R2.6] Enforces all 16 authenticated account-wide usage evidence controls and CLI propagation across all 5 operations', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-6-');
    try {
      const cfg = makeOciConfig(tmp);
      const state = loadOperationalState(cfg.stateDir);
      const auth = makeMultiPurposeAuthority('local');
      const usageKey = auth.getActiveSigningKey('local', 'usage-local-1', 'provider_usage_evidence');
      const resolveUsageAuthKey = (id: string, env: RuntimeEnvironment) =>
        auth.verifyAuthorityKey(id, env, 'provider_usage_evidence');
      const nowIso = '2026-12-10T04:30:00.000Z';

      // 1. Missing evidence
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          operation: 'backup',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_MISSING'
      );

      // 2. Unsigned JSON & invalid signature
      const plainEv = makeUsageDoc();
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: plainEv,
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          operation: 'backup',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_UNAUTHENTICATED'
      );

      const signedValid = signRemoteProviderUsageEvidence(plainEv, usageKey);
      const tamperedSig: SignedRemoteProviderUsageEvidence = {
        ...signedValid,
        auth: {
          ...signedValid.auth,
          signatureHex: `${signedValid.auth.signatureHex.slice(0, -2)}${signedValid.auth.signatureHex.endsWith('aa') ? 'bb' : 'aa'}`,
        },
      };
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: tamperedSig,
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          operation: 'backup',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_INVALID_SIGNATURE'
      );

      // 3. Wrong signing purpose (attempt signing with reconciliation / app_recovery / reopening key or forging signerPurpose)
      assert.throws(
        () =>
          signRemoteProviderUsageEvidence(
            plainEv,
            auth.getActiveSigningKey('local', 'rec-local-1', 'reconciliation_authorization')
          ),
        /INVALID_AUTH_KEY_PURPOSE|purpose/
      );
      const wrongPurposeResolve = validateRemoteProviderAuthorization({
        config: cfg,
        state,
        requireProviderEvidence: true,
        remoteProviderUsageEvidence: signedValid,
        resolveUsageAuthKey: (id, env) => auth.verifyAuthorityKey(id, env, 'reconciliation_authorization'),
        expectedUsageEnvironment: 'local',
        operation: 'backup',
        nowIso,
      });
      assert.equal(wrongPurposeResolve.reasonCode, 'INVALID_AUTH_KEY_PURPOSE');

      // 4. Expired evidence
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ expiresAtUtc: '2026-12-10T04:20:00.000Z' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_EXPIRED'
      );

      // 5. Future-dated evidence
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({
              capturedAtUtc: '2026-12-10T05:00:00.000Z',
              expiresAtUtc: '2026-12-10T09:00:00.000Z',
            }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_FUTURE_DATED'
      );

      // 6. Excessive evidence validity (> 6 hours)
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({
              capturedAtUtc: '2026-12-10T04:00:00.000Z',
              expiresAtUtc: '2026-12-10T16:00:00.000Z',
            }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'REMOTE_PROVIDER_EVIDENCE_VALIDITY_TOO_LONG'
      );

      // 7. Wrong provider
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ provider: 'cloudflare' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'PROVIDER_EVIDENCE_MISMATCH'
      );

      // 8. Wrong account
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ accountId: 'ocid1.tenancy.wrong' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'ACCOUNT_IDENTITY_MISMATCH'
      );

      // 9. Wrong region or namespace
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ region: 'ap-mumbai-1' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'REGION_IDENTITY_MISMATCH'
      );
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ namespace: 'wrongns999' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'NAMESPACE_IDENTITY_MISMATCH'
      );

      // 10. Wrong destination
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ destinationIdentity: 'wrong-bucket' }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'DESTINATION_IDENTITY_MISMATCH'
      );

      // 11. Unauthorized operation scope
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ allowedOperations: ['preflight', 'verify'] }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          operation: 'prune',
          nowIso,
        }).reasonCode,
        'UNAUTHORIZED_OPERATION_SCOPE'
      );

      // 12. Invalid numeric fields
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ accountWideStorageBytesUsed: -10 }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'INVALID_COST_ESTIMATE'
      );

      // 13. Unverified free-tier eligibility
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ alwaysFreeEligibleVerified: false }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'PROVIDER_ELIGIBILITY_UNVERIFIED'
      );

      // 14. Missing Owner approval
      assert.equal(
        validateRemoteProviderAuthorization({
          config: cfg,
          state,
          requireProviderEvidence: true,
          remoteProviderUsageEvidence: signRemoteProviderUsageEvidence(
            makeUsageDoc({ explicitRemoteActivationApproved: false }),
            usageKey
          ),
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          nowIso,
        }).reasonCode,
        'REMOTE_ACTIVATION_NOT_APPROVED'
      );

      // 15. Post-capture accounting adds dispatches/reservations AFTER capturedAtUtc (not Math.max)
      recordMonthlyRequests(state, 300, '2026-12-10T04:10:00.000Z', 'simulation', 'oci');
      recordStorageReservationEvent(state, 5_000_000, '2026-12-10T04:12:00.000Z', 'oci');
      // Request at 03:50 BEFORE capture is excluded from postCapture!
      recordMonthlyRequests(state, 10, '2026-12-10T03:50:00.000Z', 'simulation', 'oci');
      const postCapRes = validateRemoteProviderAuthorization({
        config: cfg,
        state,
        requireProviderEvidence: true,
        projectedRunBytes: 0,
        projectedRunRequests: 2,
        remoteProviderUsageEvidence: signedValid,
        resolveUsageAuthKey,
        expectedUsageEnvironment: 'local',
        operation: 'backup',
        nowIso,
      });
      assert.equal(postCapRes.allowed, true);
      assert.equal(postCapRes.postCaptureRequestsDispatched, 300);
      assert.equal(postCapRes.postCaptureStorageBytesReserved, 5_000_000);
      assert.equal(postCapRes.effectiveAccountMonthlyRequestsUsed, 420); // 120 + 300
      assert.equal(postCapRes.effectiveAccountStorageBytesUsed, 6_000_000); // 1_000_000 + 5_000_000
      assert.ok(postCapRes.postCaptureConsumerUncertaintyNotice?.includes('capturedAtUtc'));

      // Remote preflight without evidence MUST report remote_unverified & NEVER local vault bytes
      const localVaultGarbage = path.join(cfg.localVaultDir, 'garbage.bin');
      fs.mkdirSync(cfg.localVaultDir, { recursive: true });
      fs.writeFileSync(localVaultGarbage, Buffer.alloc(4096, 1));
      const remoteUnverifiedPre = evaluateCostPreflight({
        config: cfg,
        state,
        currentVaultBytes: 4096,
        estimate: {
          estimatedNewUploadBytes: 1000,
          estimatedObjectCount: 2,
          estimatedApiRequests: 5,
        },
        requireProviderEvidence: true,
        nowIso,
      });
      assert.equal(remoteUnverifiedPre.allowed, false);
      assert.equal(remoteUnverifiedPre.storageUsageSource, 'remote_unverified');
      assert.equal(remoteUnverifiedPre.currentStorageBytes, -1);

      // 16. Real CLI evidence propagation across all 5 CLI operations (preflight, backup, verify, restore, prune)
      const cliTmp = createPrivateStagingDir('suvra-b10r2-6-cli-');
      try {
        const { dbPath, r2Dir } = seedBackupFixtures(cliTmp);
        const cliVault = path.join(cliTmp, 'vault');
        const cliState = path.join(cliTmp, 'state');
        const cliKeyDir = path.join(cliTmp, 'keys');
        fs.mkdirSync(cliKeyDir, { recursive: true });
        const cliBackupKey = path.join(cliKeyDir, 'backup.keystore.json');
        const cliAuthSigner = path.join(cliKeyDir, 'auth-signer.keystore.json');
        const cliAuthVerifier = path.join(cliKeyDir, 'auth-verifier.keystore.json');
        const usageEvidencePath = path.join(cliTmp, 'signed-usage.json');
        const nowDynamic = new Date().toISOString();
        const expDynamic = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

        const usagePair = generateEd25519AuthorizationKeyPair();
        fs.writeFileSync(
          cliAuthSigner,
          JSON.stringify(
            {
              keystoreFormatVersion: '1.0.0',
              keys: [
                {
                  authorizationKeyId: 'cli-usage-1',
                  algorithm: 'ed25519',
                  publicKeyPem: usagePair.publicKeyPem,
                  privateKeyPem: usagePair.privateKeyPem,
                  environment: 'local',
                  purpose: 'provider_usage_evidence',
                  status: 'active',
                  createdAt: nowDynamic,
                },
              ],
            },
            null,
            2
          ),
          { mode: 0o600 }
        );
        const cliAuth = createInMemoryAuthorizationAuthority([
          {
            authorizationKeyId: 'cli-usage-1',
            algorithm: 'ed25519',
            publicKeyPem: usagePair.publicKeyPem,
            privateKeyPem: usagePair.privateKeyPem,
            environment: 'local',
            purpose: 'provider_usage_evidence',
            status: 'active',
            createdAt: nowDynamic,
          },
        ]);
        writeVerifierOnlyAuthorizationKeystore(cliAuthVerifier, cliAuth, {
          vaultDirForCustodyCheck: cliVault,
        });

        const cliLocalCfg = loadAndValidateBackupConfig({
          BACKUP_MODE: 'simulation',
          BACKUP_STORAGE_PROVIDER: 'local',
          BACKUP_LOCAL_VAULT_DIR: cliVault,
          BACKUP_STATE_DIR: cliState,
          BACKUP_KEYSTORE_PATH: cliKeyDir,
        });
        void cliLocalCfg;

        const cliUsageDoc = signRemoteProviderUsageEvidence(
          {
            evidenceFormatVersion: '2.0.0',
            evidenceId: 'cli-usage-ev-1',
            provider: 'cloudflare',
            accountId: 'cf-acc-001',
            destinationIdentity: 'local-vault',
            sourceIdentities: { cloudflareAccountId: 'cf-acc-001' },
            allowedOperations: ['preflight', 'backup', 'verify', 'restore', 'prune'],
            alwaysFreeEligibleVerified: true,
            explicitRemoteActivationApproved: true,
            capturedAtUtc: new Date(Date.now() - 30_000).toISOString(),
            expiresAtUtc: expDynamic,
            accountWideStorageBytesUsed: 1000,
            accountWideMonthlyRequestsUsed: 10,
            accountStorageAllowanceBytes: 1_000_000_000,
            accountMonthlyRequestAllowance: 25_000,
          },
          cliAuth.getActiveSigningKey('local', 'cli-usage-1', 'provider_usage_evidence')
        );
        fs.writeFileSync(usageEvidencePath, JSON.stringify(cliUsageDoc, null, 2), { mode: 0o600 });

        const cliEnv = {
          ...process.env,
          BACKUP_MODE: 'local',
          BACKUP_STORAGE_PROVIDER: 'local',
          BACKUP_LOCAL_VAULT_DIR: cliVault,
          BACKUP_STATE_DIR: cliState,
          BACKUP_KEYSTORE_PATH: cliBackupKey,
          BACKUP_CLOUDFLARE_ACCOUNT_ID: 'cf-acc-001',
        };
        const commonFlags = [
          '--provider-usage-evidence',
          usageEvidencePath,
          '--usage-auth-key-file',
          cliAuthVerifier,
          '--require-provider-evidence',
          '--json',
        ];
        const runCli = (args: string[], allowFail = false) => {
          try {
            return execFileSync(process.execPath, ['--import', 'tsx', 'tools/backup/src/cli.ts', ...args], {
              cwd: process.cwd(),
              env: cliEnv,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            });
          } catch (e) {
            if (!allowFail) throw e;
            return (e as { stdout?: string }).stdout ?? '';
          }
        };

        // Preflight rejects missing evidence when --require-provider-evidence passed
        const failPreJson = JSON.parse(
          runCli(['preflight', '--require-provider-evidence', '--json'], true)
        );
        assert.equal(failPreJson.allowed, false);
        assert.equal(failPreJson.reasonCode, 'REMOTE_PROVIDER_EVIDENCE_MISSING');

        // All 5 operations succeed when signed provider evidence + verifier keystore supplied
        const okPreJson = JSON.parse(runCli(['preflight', ...commonFlags]));
        assert.equal(okPreJson.allowed, true);
        assert.equal(okPreJson.storageUsageSource, 'authenticated_remote_account');

        const okBkpJson = JSON.parse(
          runCli(['backup', '--d1-sqlite', dbPath, '--fixture-r2', r2Dir, ...commonFlags])
        );
        assert.equal(okBkpJson.run.state, 'verified');

        const okVerifyJson = JSON.parse(
          runCli(['verify', '--backup-id', okBkpJson.run.backupId, ...commonFlags])
        );
        assert.equal(okVerifyJson.verified, true);

        const okRestoreJson = JSON.parse(
          runCli([
            'restore',
            '--backup-id',
            okBkpJson.run.backupId,
            '--target',
            path.join(cliTmp, 'restored'),
            '--confirm-isolated-restore',
            ...commonFlags,
          ])
        );
        assert.equal(okRestoreJson.dataRestoredIsolated, true);

        const okPruneJson = JSON.parse(runCli(['prune', ...commonFlags]));
        assert.equal(okPruneJson.dryRun, true);
      } finally {
        zeroAndRemoveDir(cliTmp);
      }
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[B10-R2.7] Enforces execution-time ceilings across retries, pagination, corrupt repair, size overruns & expiration with ZERO post-rejection network calls', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-7-');
    try {
      const auth = makeMultiPurposeAuthority('local');
      const usageKey = auth.getActiveSigningKey('local', 'usage-local-1', 'provider_usage_evidence');
      const resolveUsageAuthKey = (id: string, env: RuntimeEnvironment) =>
        auth.verifyAuthorityKey(id, env, 'provider_usage_evidence');
      const logger = createSanitizedLogger({ quiet: true });
      const km = createInMemoryKeyManager();

      // Part A: Loopback D1 + R2 + OCI server simulating retries & budget exhaustion -> ZERO extra network calls after exhaustion!
      let d1R2RequestCount = 0;
      let ociRequestCount = 0;
      let ociMode: 'always_503' | 'normal' = 'always_503';
      const ociObjects = new Map<string, Buffer>();
      const migrationsDir = path.resolve(process.cwd(), 'workers/suvra-api/migrations');
      const migrationSql = fs
        .readdirSync(migrationsDir)
        .filter((f) => /^\d{4}_.*\.sql$/.test(f))
        .sort()
        .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
        .join('\n');

      const ociServer = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname.endsWith('/export') && req.method === 'POST') {
          d1R2RequestCount += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: true,
              result: {
                status: 'complete',
                signed_url: `http://127.0.0.1:${(ociServer.address() as { port: number }).port}/d1-download/export.sql`,
              },
            })
          );
          return;
        }
        if (url.pathname === '/d1-download/export.sql' && req.method === 'GET') {
          d1R2RequestCount += 1;
          res.writeHead(200, { 'Content-Type': 'application/sql' });
          res.end(migrationSql);
          return;
        }
        if (url.pathname === '/suvra-public-media' && url.searchParams.get('list-type') === '2') {
          d1R2RequestCount += 1;
          res.writeHead(200, { 'Content-Type': 'application/xml' });
          res.end(
            `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>articles/cover.png</Key><Size>12</Size></Contents></ListBucketResult>`
          );
          return;
        }
        if (url.pathname === '/suvra-public-media/articles/cover.png' && req.method === 'GET') {
          d1R2RequestCount += 1;
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(Buffer.from('SUVRA_PUB123'));
          return;
        }
        if (url.pathname === '/suvra-private-attachments' && url.searchParams.get('list-type') === '2') {
          d1R2RequestCount += 1;
          res.writeHead(200, { 'Content-Type': 'application/xml' });
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`);
          return;
        }

        ociRequestCount += 1;
        const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'));
        if (ociMode === 'always_503') {
          res.statusCode = 503;
          res.end('Service Unavailable');
          return;
        }
        if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
          const items = Array.from(ociObjects.entries())
            .filter(([k]) => !url.searchParams.get('prefix') || k.startsWith(url.searchParams.get('prefix')!))
            .map(([k, buf]) => `<Contents><Key>${k}</Key><Size>${buf.length}</Size></Contents>`)
            .join('');
          res.writeHead(200, { 'Content-Type': 'application/xml' });
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`);
          return;
        }
        if (req.method === 'PUT') {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => {
            ociObjects.set(key, Buffer.concat(chunks));
            res.statusCode = 200;
            res.end();
          });
          return;
        }
        if (req.method === 'GET') {
          const b = ociObjects.get(key);
          if (!b) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.statusCode = 200;
          res.end(b);
          return;
        }
        res.statusCode = 404;
        res.end();
      });
      await new Promise<void>((resolve) => ociServer.listen(0, '127.0.0.1', resolve));
      const ociPort = (ociServer.address() as { port: number }).port;

      try {
        const subA = path.join(tmp, 'partA');
        fs.mkdirSync(subA, { recursive: true });
        const cfgRetry = loadAndValidateBackupConfig({
          BACKUP_MODE: 'simulation',
          BACKUP_STORAGE_PROVIDER: 'oci',
          BACKUP_LOCAL_VAULT_DIR: path.join(subA, 'vault'),
          BACKUP_STATE_DIR: path.join(subA, 'state'),
          BACKUP_CLOUDFLARE_ACCOUNT_ID: 'cf-acc-001',
          BACKUP_CLOUDFLARE_D1_DATABASE_ID: 'cf-d1-001',
          BACKUP_CLOUDFLARE_API_TOKEN: 'cf-tok-sim',
          BACKUP_R2_PUBLIC_BUCKET: 'suvra-public-media',
          BACKUP_R2_PRIVATE_BUCKET: 'suvra-private-attachments',
          BACKUP_R2_S3_ENDPOINT: `http://127.0.0.1:${ociPort}`,
          BACKUP_R2_ACCESS_KEY_ID: 'r2-access-sim',
          BACKUP_R2_SECRET_ACCESS_KEY: 'r2-secret-sim',
          BACKUP_OCI_BUCKET: 'suvra-backup-bucket',
          BACKUP_OCI_REGION: 'ap-hyderabad-1',
          BACKUP_OCI_NAMESPACE: 'nssynthetic1',
          BACKUP_OCI_ENDPOINT: `http://127.0.0.1:${ociPort}`,
          BACKUP_OCI_ACCESS_KEY_ID: 'oci-access-test',
          BACKUP_OCI_SECRET_ACCESS_KEY: 'oci-secret-test',
          BACKUP_OCI_TENANCY_OCID: 'ocid1.tenancy.synthetic.001',
          BACKUP_MAX_RETRIES: '5',
          BACKUP_MAX_MONTHLY_REQUESTS: '25000',
          BACKUP_MAX_STORAGE_BYTES: '10000000000',
        });

        let attemptCallbacks = 0;
        const ociDest = createOciObjectStorageDestination({
          config: cfgRetry,
          logger,
          retryBaseDelayMs: 1,
          onRequestAttempt: () => {
            attemptCallbacks += 1;
          },
        });

        // Pre-run evidence allows preNetGate (10 + 9 = 19 <= 20), then D1/R2 (5 -> 15) + 5 OCI 503 attempts reach 20; attempt #6 aborts BEFORE dispatch!
        const signedUsageRetry2 = signRemoteProviderUsageEvidence(
          makeUsageDoc({
            accountWideMonthlyRequestsUsed: 10,
            accountMonthlyRequestAllowance: 20,
            providerBreakdown: {
              cloudflare_d1: { monthlyRequestsUsed: 1, monthlyAllowance: 50 },
              cloudflare_r2: { storageBytesUsed: 500, monthlyRequestsUsed: 2, monthlyAllowance: 50 },
              oci: {
                storageBytesUsed: 1_000_000,
                monthlyRequestsUsed: 7,
                storageAllowanceBytes: 10_000_000_000,
                monthlyAllowance: 20,
              },
            },
          }),
          usageKey
        );

        const countBeforeRetryRun = ociRequestCount;
        await assert.rejects(
          () =>
            runBackupPipeline({
              config: cfgRetry,
              keyManager: km,
              logger,
              remoteD1ApiBaseUrl: `http://127.0.0.1:${ociPort}`,
              destinationOverride: ociDest,
              remoteProviderUsageEvidence: signedUsageRetry2,
              resolveUsageAuthKey,
              expectedUsageEnvironment: 'local',
              requireProviderEvidence: true,
              nowIso: '2026-12-10T04:30:00.000Z',
            }),
          (e: Error) =>
            /REQUEST|ALLOWANCE|BUDGET|OCI|CEILING/.test(e.message) ||
            /REQUEST|ALLOWANCE|BUDGET|OCI|CEILING/.test(String((e as { code?: string }).code ?? ''))
        );
        const requestsDispatchedInRetryRun = ociRequestCount - countBeforeRetryRun;
        assert.equal(requestsDispatchedInRetryRun, attemptCallbacks);
        // 10 (initial) + 5 (D1/R2) + 5 (OCI) = 20 -> 6th OCI retry blocked BEFORE dispatch!
        assert.equal(requestsDispatchedInRetryRun, 5);

        // Calling again immediately with same exhausted state MUST block cleanly (skipped_budget) and dispatch ZERO network requests!
        const ociAfterExhaust = ociRequestCount;
        const cfAfterExhaust = d1R2RequestCount;
        const postExhaustOutcome = await runBackupPipeline({
          config: cfgRetry,
          keyManager: km,
          logger,
          remoteD1ApiBaseUrl: `http://127.0.0.1:${ociPort}`,
          destinationOverride: ociDest,
          remoteProviderUsageEvidence: signedUsageRetry2,
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          requireProviderEvidence: true,
          nowIso: '2026-12-10T04:31:00.000Z',
        });
        assert.equal(postExhaustOutcome.run.state, 'skipped_budget');
        assert.equal(ociRequestCount, ociAfterExhaust);
        assert.equal(d1R2RequestCount, cfAfterExhaust);

        // Part B: Mid-execution evidence expiration halts immediately with ZERO extra network calls
        const subB = path.join(tmp, 'partB');
        fs.mkdirSync(subB, { recursive: true });
        const cfgB = makeOciConfig(subB, {
          BACKUP_MODE: 'simulation',
          BACKUP_STORAGE_PROVIDER: 'oci',
          BACKUP_CLOUDFLARE_API_TOKEN: 'cf-tok-sim',
          BACKUP_R2_S3_ENDPOINT: `http://127.0.0.1:${ociPort}`,
          BACKUP_R2_ACCESS_KEY_ID: 'r2-access-sim',
          BACKUP_R2_SECRET_ACCESS_KEY: 'r2-secret-sim',
          BACKUP_OCI_ENDPOINT: `http://127.0.0.1:${ociPort}`,
          BACKUP_OCI_ACCESS_KEY_ID: 'oci-access-test',
          BACKUP_OCI_SECRET_ACCESS_KEY: 'oci-secret-test',
        });
        ociMode = 'normal';
        let clockTicks = 0;
        const nowTickProvider = () => {
          clockTicks += 1;
          // Pre-network gate, D1/R2, preflight & 1st upload see 04:30; subsequent OCI uploads jump past expiresAtUtc (04:45)!
          return clockTicks <= 15 ? '2026-12-10T04:30:00.000Z' : '2026-12-10T04:50:00.000Z';
        };
        const shortLivedEvidence = signRemoteProviderUsageEvidence(
          makeUsageDoc({
            capturedAtUtc: '2026-12-10T04:00:00.000Z',
            expiresAtUtc: '2026-12-10T04:45:00.000Z',
          }),
          usageKey
        );
        const ociDestB = createOciObjectStorageDestination({ config: cfgB, logger });
        const ociBeforeExp = ociRequestCount;
        await assert.rejects(
          () =>
            runBackupPipeline({
              config: cfgB,
              keyManager: km,
              logger,
              remoteD1ApiBaseUrl: `http://127.0.0.1:${ociPort}`,
              destinationOverride: ociDestB,
              remoteProviderUsageEvidence: shortLivedEvidence,
              resolveUsageAuthKey,
              expectedUsageEnvironment: 'local',
              requireProviderEvidence: true,
              nowUtcProvider: nowTickProvider,
            }),
          (e: Error) =>
            (e as { code?: string }).code === 'REMOTE_PROVIDER_EVIDENCE_EXPIRED' ||
            e.message.includes('expired')
        );
        // Stopped mid-run on expiration (only initial list + 1st upload ran; remaining uploads/manifest/verify aborted)!
        assert.ok(ociRequestCount - ociBeforeExp <= 4);

        // Part C: Actual encrypted upload bytes exceeding storage allowance / 90% critical ceiling blocks BEFORE upload
        const subC = path.join(tmp, 'partC');
        const fixC = seedBackupFixtures(subC, { extraLargeBlobBytes: 60_000 });
        const cfgC = makeOciConfig(subC, {
          BACKUP_MODE: 'local',
          BACKUP_STORAGE_PROVIDER: 'local',
          BACKUP_CLOUDFLARE_ACCOUNT_ID: undefined,
          BACKUP_CLOUDFLARE_D1_DATABASE_ID: undefined,
          BACKUP_R2_PUBLIC_BUCKET: undefined,
          BACKUP_R2_PRIVATE_BUCKET: undefined,
          BACKUP_MAX_STORAGE_BYTES: '100000',
        });
        const tightStorageEvidence = signRemoteProviderUsageEvidence(
          makeUsageDoc({
            provider: 'cloudflare',
            accountId: 'ocid1.tenancy.synthetic.001',
            destinationIdentity: 'local-vault',
            sourceIdentities: {},
            accountWideStorageBytesUsed: 40_000, // 40KB + 60KB > 90% of 100KB (and > 100KB)!
            accountStorageAllowanceBytes: 100_000,
            providerBreakdown: {
              oci: {
                storageBytesUsed: 40_000,
                monthlyRequestsUsed: 10,
                storageAllowanceBytes: 100_000,
                monthlyAllowance: 25_000,
              },
            },
          }),
          usageKey
        );
        const resC = await runBackupPipeline({
          config: cfgC,
          keyManager: km,
          logger,
          d1SqlitePath: fixC.dbPath,
          fixtureR2Dir: fixC.r2Dir,
          remoteProviderUsageEvidence: tightStorageEvidence,
          resolveUsageAuthKey,
          expectedUsageEnvironment: 'local',
          requireProviderEvidence: true,
          nowIso: '2026-12-10T04:30:00.000Z',
        });
        assert.equal(resC.run.state, 'skipped_budget');
        assert.ok(
          resC.run.errorCode === 'ACCOUNT_WIDE_STORAGE_CEILING_EXCEEDED' ||
            resC.run.errorCode === 'STORAGE_CRITICAL_90_BLOCKED'
        );
        // Verify oversize blob was NOT committed into localVaultDir!
        assert.equal(fs.existsSync(path.join(cfgC.localVaultDir, 'objects')), false);

        // Part D: R2 pagination expansion exhausts cloudflare_r2 request allowance BEFORE fetching page 3 (zero extra calls)
        const subD = path.join(tmp, 'partD');
        const fixD = seedBackupFixtures(subD);
        const cfgD = makeOciConfig(subD, {
          BACKUP_STORAGE_PROVIDER: 'oci',
        });
        let r2PageCalls = 0;
        const r2Server = http.createServer((req, res) => {
          r2PageCalls += 1;
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          const tok = url.searchParams.get('continuation-token');
          res.setHeader('Content-Type', 'application/xml');
          if (!tok) {
            res.end(
              `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page-2</NextContinuationToken></ListBucketResult>`
            );
            return;
          }
          if (tok === 'page-2') {
            res.end(
              `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page-3</NextContinuationToken></ListBucketResult>`
            );
            return;
          }
          res.end(`<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`);
        });
        await new Promise<void>((resolve) => r2Server.listen(0, '127.0.0.1', resolve));
        const r2Port = (r2Server.address() as { port: number }).port;
        try {
          const stD = loadOperationalState(cfgD.stateDir);
          const usagePag = signRemoteProviderUsageEvidence(
            makeUsageDoc({
              accountWideMonthlyRequestsUsed: 10,
              accountMonthlyRequestAllowance: 100,
              providerBreakdown: {
                cloudflare_r2: {
                  storageBytesUsed: 1000,
                  monthlyRequestsUsed: 8,
                  monthlyAllowance: 10, // Allows exactly 2 R2 list pages; 3rd page MUST abort BEFORE HTTP!
                },
                oci: {
                  storageBytesUsed: 1_000_000,
                  monthlyRequestsUsed: 2,
                  storageAllowanceBytes: 10_000_000_000,
                  monthlyAllowance: 100,
                },
              },
            }),
            usageKey
          );
          const guardsD = (await import('../src/costPreflight')).createExecutionTimeCostGuards({
            config: cfgD,
            state: stD,
            operation: 'backup',
            remoteProviderUsageEvidence: usagePag,
            resolveUsageAuthKey,
            expectedUsageEnvironment: 'local',
            requireProviderEvidence: true,
          });
          const accD = createDurableRequestAccountant({
            config: cfgD,
            state: stD,
            nowUtcProvider: () => '2026-12-10T04:30:00.000Z',
            executionTimeGuard: guardsD.executionTimeGuard,
            storageBudgetGuard: guardsD.storageBudgetGuard,
          });
          await assert.rejects(
            () =>
              scanRemoteS3R2Sources({
                endpoint: `http://127.0.0.1:${r2Port}`,
                buckets: [{ scope: 'public_cms', bucketName: 'suvra-public-media' }],
                accessKeyId: 'r2-key',
                secretAccessKey: 'r2-sec',
                mediaAssets: [],
                maxObjectsPerRun: 50,
                allowSimulationLoopback: true,
                onRequestAttempt: () => accD.reserveAndPersistBeforeDispatch('cloudflare_r2', 1),
              }),
            (e: Error) => e instanceof OperationalStateError && e.code === 'R2_REQUEST_ALLOWANCE_EXCEEDED'
          );
          assert.equal(r2PageCalls, 2); // Page 1 + Page 2 succeeded; Page 3 stopped BEFORE fetch!
        } finally {
          r2Server.close();
          void fixD;
        }

        // Part E: Dedupe corruption triggers invalidation + repair re-upload, and budget guard blocks repair overruns!
        const subEProbe = path.join(tmp, 'partE-probe');
        const subE = path.join(tmp, 'partE');
        const fixEPre = seedBackupFixtures(subEProbe);
        const d1Size = fs.statSync(fixEPre.dbPath).size;
        const extraBlobSize = Math.max(400_000, d1Size * 2);
        const fixE = seedBackupFixtures(subE, { extraLargeBlobBytes: extraBlobSize });
        const cfgE = loadAndValidateBackupConfig({
          BACKUP_MODE: 'local',
          BACKUP_STORAGE_PROVIDER: 'local',
          BACKUP_LOCAL_VAULT_DIR: path.join(subE, 'vault'),
          BACKUP_STATE_DIR: path.join(subE, 'state'),
          BACKUP_MAX_STORAGE_BYTES: String(d1Size * 10),
          BACKUP_MAX_MONTHLY_REQUESTS: '25000',
        });
        const firstRun = await runBackupPipeline({
          config: cfgE,
          keyManager: km,
          logger,
          d1SqlitePath: fixE.dbPath,
          fixtureR2Dir: fixE.r2Dir,
          nowIso: '2026-12-10T04:10:00.000Z',
        });
        assert.equal(firstRun.run.state, 'verified');

        // Corrupt the large deduplicated encrypted blob in vault to force dedupe invalidation & re-encryption repair
        const vaultFiles = Object.values(loadOperationalState(cfgE.stateDir).dedupeIndex);
        const victimEntry = vaultFiles.find((d) => d.plaintextBytes >= extraBlobSize - 1024)!;
        const victimVaultFile = path.join(cfgE.localVaultDir, victimEntry.vaultKey);
        const origBytes = fs.readFileSync(victimVaultFile);
        const flipped = Buffer.from(origBytes);
        flipped[flipped.length - 1] = (flipped[flipped.length - 1]! ^ 0xff) & 0xff;
        fs.writeFileSync(victimVaultFile, flipped);

        // Preflight assumes dedupe hit (~1.15 * (d1 + 16KB)), so 1.25 * (d1 + 16KB) headroom lets preflight PASS,
        // while corrupt dedupe repair attempts to re-upload extraBlobSize (>= 2*d1Size) and triggers runtime STORAGE_BUDGET_CEILING_EXCEEDED!
        const vaultNow = createLocalVaultDestination(cfgE.localVaultDir);
        const usageBytesNow = (await vaultNow.getTotalUsageBytes()).totalBytes;
        const runtimeHeadroom = Math.ceil((d1Size + 16_384) * 1.25);
        assert.ok(extraBlobSize > runtimeHeadroom);
        const cfgETight = loadAndValidateBackupConfig({
          BACKUP_MODE: 'local',
          BACKUP_STORAGE_PROVIDER: 'local',
          BACKUP_LOCAL_VAULT_DIR: cfgE.localVaultDir,
          BACKUP_STATE_DIR: cfgE.stateDir,
          BACKUP_MAX_STORAGE_BYTES: String(usageBytesNow + runtimeHeadroom),
          BACKUP_MAX_MONTHLY_REQUESTS: '25000',
        });
        await assert.rejects(
          () =>
            runBackupPipeline({
              config: cfgETight,
              keyManager: km,
              logger,
              d1SqlitePath: fixE.dbPath,
              fixtureR2Dir: fixE.r2Dir,
              nowIso: '2026-12-10T04:20:00.000Z',
            }),
          (e: Error) => (e as { code?: string }).code === 'STORAGE_BUDGET_CEILING_EXCEEDED'
        );
      } finally {
        ociServer.close();
      }
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[B10-R2.8] Separates all 6 restore assurance layers, executes 10-check application recovery verification, and enforces independent reopening authorization', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-8-');
    try {
      const { dbPath, r2Dir, pubSha, prvSha } = seedBackupFixtures(tmp);
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const cfg = loadAndValidateBackupConfig({
        BACKUP_MODE: 'local',
        BACKUP_STORAGE_PROVIDER: 'local',
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
      });
      const km = createInMemoryKeyManager();
      const logger = createSanitizedLogger({ quiet: true });
      const auth = makeMultiPurposeAuthority('local');
      const recKey = auth.getActiveSigningKey('local', 'rec-local-1', 'reconciliation_authorization');
      const appKey = auth.getActiveSigningKey('local', 'app-local-1', 'application_recovery_evidence');
      const reopenKey = auth.getActiveSigningKey('local', 'reopen-local-1', 'reopening_authorization');

      // 1. Integrity-only verification
      const bkp = await runBackupPipeline({
        config: cfg,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2Dir,
        nowIso: '2026-12-10T06:00:00.000Z',
      });
      assert.equal(bkp.run.assuranceLevel, 'integrity_verified');
      assert.equal(bkp.run.evidence?.securityLockdownApplied, false);
      assert.equal(bkp.run.evidence?.reconciliationApplied, false);
      assert.equal(bkp.run.evidence?.applicationRecoveryVerified, false);
      assert.equal(bkp.run.evidence?.productionReopeningAuthorized, false);

      // 2. Forensic restoration preserves isolated evidence & NEVER becomes fully_recoverable after deep verify
      const forensicRes = await restoreBackupToIsolatedTarget({
        config: cfg,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: path.join(tmp, 'rst-forensic'),
        confirmIsolatedRestore: true,
        reconcile: false,
        nowUtc: '2026-12-10T06:05:00.000Z',
      });
      assert.equal(forensicRes.assuranceLevel, 'restore_tested');
      assert.equal(forensicRes.evidence.isolatedRestoreVerified, true);
      assert.equal(forensicRes.evidence.securityLockdownApplied, false);
      assert.equal(forensicRes.evidence.reconciliationApplied, false);
      assert.equal(forensicRes.evidence.applicationRecoveryVerified, false);
      assert.equal(forensicRes.productionReopeningAuthorized, false);

      const verifyAfterForensic = await verifyBackupArtifactSet({
        config: cfg,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        deep: true,
        nowUtc: '2026-12-10T06:06:00.000Z',
      });
      assert.equal(verifyAfterForensic.assuranceLevel, 'restore_tested');

      // 3. Lockdown-only reconciliation (reconcile=true without ledger)
      const lockOnlyRes = await restoreBackupToIsolatedTarget({
        config: cfg,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: path.join(tmp, 'rst-lockdown'),
        confirmIsolatedRestore: true,
        reconcile: true,
        nowUtc: '2026-12-10T06:10:00.000Z',
      });
      assert.equal(lockOnlyRes.assuranceLevel, 'restore_tested');
      assert.equal(lockOnlyRes.evidence.securityLockdownApplied, true);
      assert.equal(lockOnlyRes.evidence.reconciliationApplied, false);
      assert.equal(lockOnlyRes.productionActivationAllowed, false);
      assert.equal(lockOnlyRes.productionReopeningAuthorized, false);

      // 4. Valid signed current reconciliation -> still restore_tested & productionReopeningAuthorized=false!
      const signedLedger = signSecurityReconciliationLedger(
        {
          ledgerFormatVersion: '2.0.0',
          ledgerId: 'r28-ledger-001',
          ledgerRevision: 1,
          issuedAtUtc: '2026-12-10T06:12:00.000Z',
          expiresAtUtc: '2026-12-10T10:12:00.000Z',
          sourceEnvironment: 'local',
          targetEnvironment: 'local',
          targetBackupId: bkp.run.backupId,
          targetManifestSha256: bkp.run.verifiedManifestSha256!,
          deactivatedAdminIds: ['adm-deact-1'],
          deactivatedAdminEmails: ['deact@suvra.example'],
          approvedOwnerIdentities: [
            { id: 'adm-owner-1', email: 'owner@suvra.example', role: 'owner', status: 'active' },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-owner-1'],
          revokedClientAuthorizationIds: [],
          erasedEnquiryIds: ['enq-b10r2-1'],
        },
        recKey
      );
      const signedRoster = signTrustedCurrentAdminRoster(
        {
          rosterFormatVersion: '1.0.0',
          rosterId: 'r28-roster-001',
          rosterRevision: 1,
          targetEnvironment: 'local',
          issuedAtUtc: '2026-12-10T06:12:00.000Z',
          expiresAtUtc: '2026-12-10T10:12:00.000Z',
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
        },
        recKey
      );

      const recTarget = path.join(tmp, 'rst-reconciled');
      const recRes = await restoreBackupToIsolatedTarget({
        config: cfg,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: recTarget,
        confirmIsolatedRestore: true,
        reconcile: true,
        reconciliationLedger: signedLedger,
        signedCurrentAdminRoster: signedRoster,
        authorizationAuthority: auth,
        productionReauth: true,
        nowUtc: '2026-12-10T06:15:00.000Z',
      });
      assert.equal(recRes.productionActivationAllowed, true);
      assert.equal(recRes.evidence.securityLockdownApplied, true);
      assert.equal(recRes.evidence.reconciliationApplied, true);
      assert.equal(recRes.evidence.applicationRecoveryVerified, false);
      assert.equal(recRes.productionReopeningAuthorized, false);
      assert.equal(recRes.assuranceLevel, 'restore_tested');

      // Cannot authorize reopening while applicationRecoveryVerified is still false!
      const validReopenDoc = signReopeningAuthorization(
        {
          authorizationFormatVersion: '1.0.0',
          authorizationId: 'reopen-001',
          backupId: bkp.run.backupId,
          backupManifestSha256: bkp.run.verifiedManifestSha256!,
          restoreRunId: recRes.restoreRunId,
          applicationRecoveryEvidenceId: 'apprec-001',
          reconciliationLedgerId: 'r28-ledger-001',
          targetEnvironment: 'local',
          approvedByOwnerId: 'adm-owner-1',
          approvedByOwnerEmail: 'owner@suvra.example',
          issuedAtUtc: '2026-12-10T06:20:00.000Z',
          expiresAtUtc: '2026-12-10T08:20:00.000Z',
          explicitReopeningApproved: true,
        },
        reopenKey
      );
      assert.throws(
        () =>
          authorizeProductionReopening({
            config: cfg,
            authorizationAuthority: auth,
            backupId: bkp.run.backupId,
            restoreRunId: recRes.restoreRunId,
            targetEnvironment: 'local',
            signedReopeningAuthorization: validReopenDoc,
            nowUtc: '2026-12-10T06:21:00.000Z',
          }),
        (e: Error) => e instanceof BackupRestoreError && e.code === 'REOPENING_BLOCKED_WITHOUT_APP_RECOVERY'
      );

      // Build loopback HTTP server faithfully simulating isolated application worker against recRes.restoredSqlitePath
      const restoredDbRead = new DatabaseSync(recRes.restoredSqlitePath, { readOnly: true });
      const pubBuf = fs.readFileSync(path.join(recTarget, 'r2', 'public_cms', 'articles', 'cover.png'));
      const prvBuf = fs.readFileSync(path.join(recTarget, 'r2', 'private_attachments', 'evidence', 'nda.pdf'));
      assert.equal(sha256Hex(pubBuf), pubSha);
      assert.equal(sha256Hex(prvBuf), prvSha);

      const appServer = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const email = String(req.headers['x-dev-auth-email'] ?? '').toLowerCase();
        if (url.pathname === '/api/health') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (url.pathname === '/api/case-studies') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ data: [{ slug: 'published-concept' }] }));
          return;
        }
        if (url.pathname === '/api/case-studies/withdrawn-slug') {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (url.pathname === '/api/media/ma-pub-1') {
          res.end(pubBuf);
          return;
        }
        if (url.pathname === '/api/media/ma-wth-1' || url.pathname === '/api/media/ma-prv-1') {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (url.pathname === '/api/admin/overview') {
          if (!email) {
            res.statusCode = 401;
            res.end();
            return;
          }
          const adm = restoredDbRead
            .prepare(`SELECT is_active FROM admin_identities WHERE lower(verified_email) = ?`)
            .get(email) as { is_active: number } | undefined;
          if (!adm || adm.is_active !== 1) {
            res.statusCode = 403;
            res.end();
            return;
          }
          const aiRow = restoredDbRead
            .prepare(`SELECT ai_backend_enabled FROM assistant_config WHERE id = 'default'`)
            .get() as { ai_backend_enabled: number };
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ data: { assistant: { aiBackendEnabled: aiRow.ai_backend_enabled !== 0 } } }));
          return;
        }
        if (url.pathname === '/api/admin/media/ma-prv-1/download-token' && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ data: { downloadToken: 'tok-ok-1' } }));
          return;
        }
        if (url.pathname === '/api/admin/media/ma-prv-1/download') {
          if (req.headers['x-download-token'] !== 'tok-ok-1') {
            res.statusCode = 403;
            res.end();
            return;
          }
          res.end(prvBuf);
          return;
        }
        res.statusCode = 404;
        res.end();
      });
      await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
      const appPort = (appServer.address() as { port: number }).port;

      try {
        const probed = await probeIsolatedWorkerApplicationRecovery({
          workerBaseUrl: `http://127.0.0.1:${appPort}`,
          restoredSqlitePath: recRes.restoredSqlitePath,
          backupId: bkp.run.backupId,
          backupManifestSha256: bkp.run.verifiedManifestSha256!,
          restoreRunId: recRes.restoreRunId,
          targetEnvironment: 'local',
          verifiedApplicationIdentity: 'suvra-api-isolated-test',
          publishedCaseSlug: 'published-concept',
          withdrawnCaseSlug: 'withdrawn-slug',
          publicMediaAssetId: 'ma-pub-1',
          expectedPublicMediaSha256: pubSha,
          withdrawnMediaAssetId: 'ma-wth-1',
          privateMediaAssetId: 'ma-prv-1',
          expectedPrivateMediaSha256: prvSha,
          activeOwnerEmail: 'owner@suvra.example',
          deactivatedAdminEmail: 'deact@suvra.example',
          signingKey: appKey,
          evidenceId: 'apprec-001',
          verifiedAtUtc: '2026-12-10T06:18:00.000Z',
          expiresAtUtc: '2026-12-10T10:18:00.000Z',
        });
        assert.equal(probed.evidenceDocument.allChecksPassed, true);
        const signedAppEv = probed.signedEvidence!;

        // 5-10. Invalid / tampered / wrong-purpose / mismatched-manifest / mismatched-run / mismatched-env / stale / failed-check app evidence rejected!
        const verifyOpts = {
          expectedBackupId: bkp.run.backupId,
          expectedManifestSha256: bkp.run.verifiedManifestSha256!,
          expectedRestoreRunId: recRes.restoreRunId,
          expectedTargetEnvironment: 'local' as const,
          nowUtc: '2026-12-10T06:20:00.000Z',
        };
        const resolveAppKey = (kId: string, env: RuntimeEnvironment) =>
          auth.verifyAuthorityKey(kId, env, 'application_recovery_evidence');

        // Unsigned / invalid
        assert.throws(
          () => verifyApplicationRecoveryEvidence({} as never, resolveAppKey, verifyOpts),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'UNAUTHENTICATED_APP_RECOVERY_EVIDENCE'
        );
        // Wrong purpose
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(
              signedAppEv,
              (kId, env) => auth.verifyAuthorityKey(kId, env, 'reconciliation_authorization'),
              verifyOpts
            ),
          (e: Error) => (e as { code?: string }).code === 'INVALID_AUTH_KEY_PURPOSE'
        );
        // Tampered signature
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(
              {
                ...signedAppEv,
                auth: {
                  ...signedAppEv.auth,
                  signatureHex: `${signedAppEv.auth.signatureHex.slice(0, -2)}${signedAppEv.auth.signatureHex.endsWith('aa') ? 'bb' : 'aa'}`,
                },
              },
              resolveAppKey,
              verifyOpts
            ),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_EVIDENCE_TAMPERED'
        );
        // Mismatched backupManifest
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(signedAppEv, resolveAppKey, {
              ...verifyOpts,
              expectedManifestSha256: 'f'.repeat(64),
            }),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_MANIFEST_MISMATCH'
        );
        // Mismatched restoreRunId
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(signedAppEv, resolveAppKey, {
              ...verifyOpts,
              expectedRestoreRunId: 'rst-other',
            }),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_RESTORE_RUN_MISMATCH'
        );
        // Mismatched targetEnvironment
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(signedAppEv, resolveAppKey, {
              ...verifyOpts,
              expectedTargetEnvironment: 'production',
            }),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_ENV_MISMATCH'
        );
        // Stale/expired app evidence
        assert.throws(
          () =>
            verifyApplicationRecoveryEvidence(signedAppEv, resolveAppKey, {
              ...verifyOpts,
              nowUtc: '2026-12-10T11:00:00.000Z',
            }),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_EVIDENCE_EXPIRED'
        );
        // Failed behavioral check rejected
        const failedChecks: ApplicationRecoveryChecksExecuted = {
          ...signedAppEv.evidence.checksExecuted,
          aiDisabledState: false,
        };
        const failedSigned = signApplicationRecoveryEvidence(
          {
            ...signedAppEv.evidence,
            checksExecuted: failedChecks,
            allChecksPassed: false,
            resultDigestSha256: computeApplicationRecoveryResultDigest({
              backupId: bkp.run.backupId,
              backupManifestSha256: bkp.run.verifiedManifestSha256!,
              restoreRunId: recRes.restoreRunId,
              targetEnvironment: 'local',
              verifiedApplicationIdentity: 'suvra-api-isolated-test',
              verifiedAtUtc: '2026-12-10T06:18:00.000Z',
              checksExecuted: failedChecks,
              allChecksPassed: false,
            }),
          },
          appKey
        );
        assert.throws(
          () => verifyApplicationRecoveryEvidence(failedSigned, resolveAppKey, verifyOpts),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'APP_RECOVERY_CHECKS_FAILED'
        );

        // 11. Valid application recovery upgrades to fully_recoverable, keeping productionReopeningAuthorized=false
        const recAppOut = recordApplicationRecoveryVerification({
          config: cfg,
          authorizationAuthority: auth,
          backupId: bkp.run.backupId,
          restoreRunId: recRes.restoreRunId,
          targetEnvironment: 'local',
          signedApplicationRecoveryEvidence: signedAppEv,
          nowUtc: '2026-12-10T06:19:00.000Z',
        });
        assert.equal(recAppOut.assuranceLevel, 'fully_recoverable');
        assert.equal(recAppOut.evidence.applicationRecoveryVerified, true);
        assert.equal(recAppOut.evidence.productionReopeningAuthorized, false);

        // 12. Invalid/wrong-purpose/non-owner reopening authorization rejected
        assert.throws(
          () =>
            verifyReopeningAuthorization(
              signReopeningAuthorization(
                {
                  ...validReopenDoc.authorization,
                  approvedByOwnerId: 'adm-deact-1',
                  approvedByOwnerEmail: 'deact@suvra.example',
                },
                reopenKey
              ),
              (kId, env) => auth.verifyAuthorityKey(kId, env, 'reopening_authorization'),
              {
                expectedBackupId: bkp.run.backupId,
                expectedManifestSha256: bkp.run.verifiedManifestSha256!,
                expectedRestoreRunId: recRes.restoreRunId,
                expectedApplicationRecoveryEvidenceId: 'apprec-001',
                expectedReconciliationLedgerId: 'r28-ledger-001',
                expectedTargetEnvironment: 'local',
                approvedOwners: [{ id: 'adm-owner-1', email: 'owner@suvra.example' }],
                nowUtc: '2026-12-10T06:21:00.000Z',
              }
            ),
          (e: Error) => e instanceof ApplicationRecoveryError && e.code === 'REOPENING_OWNER_NOT_AUTHORIZED'
        );

        // 13. Valid synthetic separate reopening authorization -> authorizes reopening!
        const reopenOut = authorizeProductionReopening({
          config: cfg,
          authorizationAuthority: auth,
          backupId: bkp.run.backupId,
          restoreRunId: recRes.restoreRunId,
          targetEnvironment: 'local',
          signedReopeningAuthorization: validReopenDoc,
          nowUtc: '2026-12-10T06:21:00.000Z',
        });
        assert.equal(reopenOut.productionReopeningAuthorized, true);
        assert.equal(reopenOut.reopeningAuthorizationId, 'reopen-001');
        assert.equal(reopenOut.assuranceLevel, 'fully_recoverable');
      } finally {
        restoredDbRead.close();
        appServer.close();
      }
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});
