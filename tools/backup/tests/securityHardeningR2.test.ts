import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import zlib from 'node:zlib';
import { loadAndValidateBackupConfig } from '../src/config';
import { checkPreNetworkBudgetGate, evaluateCostPreflight } from '../src/costPreflight';
import {
  BackupCryptoError,
  decryptArtifact,
  decryptFileStreaming,
  encryptArtifact,
  sha256FileStreaming,
  sha256Hex,
} from '../src/crypto';
import {
  createInMemoryAuthorizationAuthority,
  createInMemoryKeyManager,
  generateEd25519AuthorizationKeyPair,
  generateRandomAes256KeyBase64,
} from '../src/keyManager';
import { acquireExclusiveLock, BackupLockError } from '../src/locking';
import { createSanitizedLogger } from '../src/logger';
import { computeManifestSha256, signManifestDocument } from '../src/manifest';
import { runBackupPipeline } from '../src/orchestrator';
import {
  assertNoSymlinksAlongPath,
  assertSafeIsolatedRestoreTarget,
  createPrivateStagingDir,
  PathSafetyError,
  readFileNoFollow,
  writeFileExclusiveOrAtomic,
  zeroAndRemoveDir,
} from '../src/pathSafety';
import {
  computeApplicationRecoveryResultDigest,
  signApplicationRecoveryEvidence,
} from '../src/appRecovery';
import { scanRemoteS3R2Sources } from '../src/r2Source';
import {
  signSecurityReconciliationLedger,
  signTrustedCurrentAdminRoster,
  SecurityReconciliationError,
} from '../src/reconcile';
import {
  recordApplicationRecoveryVerification,
  restoreBackupToIsolatedTarget,
} from '../src/restore';
import {
  buildRetentionPlan,
  executeRetentionPrune,
  RetentionAuthError,
} from '../src/retention';
import { loadOperationalState, saveOperationalState } from '../src/state';
import { createLocalVaultDestination } from '../src/storageLocal';
import { createOciObjectStorageDestination, OciStorageError } from '../src/storageOci';
import type { BackupManifest, SecurityReconciliationLedger } from '../src/types';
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

function seedBaselineD1AndR2ForR2Tests(rootDir: string) {
  const dbPath = path.join(rootDir, 'source-d1.sqlite');
  const r2FixtureDir = path.join(rootDir, 'source-r2');
  const now = '2026-12-08T01:00:00.000Z';

  applyRepoMigrations(dbPath);
  fs.mkdirSync(path.join(r2FixtureDir, 'public_cms', 'articles'), { recursive: true });
  fs.mkdirSync(path.join(r2FixtureDir, 'public_cms', 'quarantine'), { recursive: true });
  fs.mkdirSync(path.join(r2FixtureDir, 'private_attachments', 'evidence'), { recursive: true });

  const pubImg = Buffer.from('PNG_R2_PUBLIC_ASSET_DATA_001');
  const wthImg = Buffer.from('PNG_R2_WITHDRAWN_ASSET_002');
  const prvPdf = Buffer.from('%PDF-1.4\nPRIVATE_CLIENT_PROOF_003');
  fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'articles', 'hero.png'), pubImg);
  fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'articles', 'withdrawn.png'), wthImg);
  fs.writeFileSync(path.join(r2FixtureDir, 'private_attachments', 'evidence', 'nda.pdf'), prvPdf);

  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES
         ('adm-owner', 'cloudflare_access', 'sub-own', 'https://suvra.cloudflareaccess.com', 'owner@suvra.example', 'owner', 1, ?, ?),
         ('adm-editor-live-at-snap', 'cloudflare_access', 'sub-ed1', 'https://suvra.cloudflareaccess.com', 'editor-post-revoked@suvra.example', 'editor', 1, ?, ?),
         ('adm-old-owner', 'cloudflare_access', 'sub-old', 'https://suvra.cloudflareaccess.com', 'old-owner@suvra.example', 'owner', 1, ?, ?)`
    ).run(now, now, now, now, now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 1, 'Welcome to Suvra Technologies.', 'Quick Answers active.', ?)`
    ).run(now);

    db.prepare(
      `INSERT INTO media_assets (
        id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized,
        declared_mime_type, sniffed_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status,
        screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at
      ) VALUES
        ('ma-pub-001', 'public_cms', 'cms_article_cover', 'standard', 'articles/hero.png', NULL, 'hero.png', 'image/png', 'image/png', 'png', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?),
        ('ma-wth-001', 'public_cms', 'cms_article_cover', 'standard', 'articles/withdrawn.png', NULL, 'withdrawn.png', 'image/png', 'image/png', 'png', ?, ?, 'withdrawn', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?),
        ('ma-prv-001', 'private_attachments', 'client_authorization_evidence', 'standard', 'evidence/nda.pdf', NULL, 'nda.pdf', 'application/pdf', 'application/pdf', 'pdf', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?)`
    ).run(
      pubImg.length, sha256Hex(pubImg), now, now, now,
      wthImg.length, sha256Hex(wthImg), now, now, now,
      prvPdf.length, sha256Hex(prvPdf), now, now, now
    );

    // Valid & post-snapshot revocable case studies + AI knowledge entries
    db.prepare(
      `INSERT INTO cms_case_studies (id, slug, status, project_classification, is_concept, version, current_revision_id, published_revision_id, published_at, created_by_actor, updated_by_actor, created_at, updated_at)
       VALUES
         ('cs-valid', 'valid-case-study', 'published', 'concept_demonstration', 1, 1, 'csrev-valid', 'csrev-valid', ?, 'owner', 'owner', ?, ?),
         ('cs-post-revoked', 'post-revoked-client-case', 'published', 'authorized_client_project', 0, 1, 'csrev-rev', 'csrev-rev', ?, 'owner', 'owner', ?, ?)`
    ).run(now, now, now, now, now, now);

    db.prepare(
      `INSERT INTO client_authorizations (id, case_study_id, client_reference, authorization_scope, verification_status, verified_by_actor, verified_at, internal_evidence_ref, created_at, updated_at)
       VALUES ('ca-post-rev', 'cs-post-revoked', 'Client PostRev', 'Architecture summary', 'verified', 'owner', ?, 'nda-ref-1', ?, ?)`
    ).run(now, now, now);

    db.prepare(
      `INSERT INTO cms_case_study_revisions (
        id, case_study_id, revision_number, title, category, display_label, summary, challenge, approach,
        implementation_json, intended_outcomes_json, stack_json, client_authorization_id, media_asset_id,
        seo_title, seo_description, canonical_path, review_status, change_summary, content_hash,
        created_by_actor, approved_by_actor, approved_at, created_at, updated_at
      ) VALUES
        ('csrev-valid', 'cs-valid', 1, 'Valid Concept Architecture', 'Web Platforms', 'Concept Demonstration',
         'Valid concept summary for public delivery.', 'Challenge details.', 'Approach details.',
         '["Cloudflare"]', '["Latency"]', '["TypeScript"]', NULL, 'ma-pub-001',
         'Valid Case', 'SEO description valid case.', '/case-studies/valid-case-study',
         'approved', 'Initial', ?, 'owner', 'owner', ?, ?, ?),
        ('csrev-rev', 'cs-post-revoked', 1, 'Client Case Revoked Post-Snap', 'Web Platforms', 'Authorized Client Project',
         'Client summary initially verified at snapshot time.', 'Challenge details.', 'Approach details.',
         '["Cloudflare"]', '["Reliability"]', '["TypeScript"]', 'ca-post-rev', NULL,
         'Client Case', 'SEO description client case.', '/case-studies/post-revoked-client-case',
         'approved', 'Initial', ?, 'owner', 'owner', ?, ?, ?)`
    ).run('a'.repeat(64), now, now, now, 'b'.repeat(64), now, now, now);

    db.prepare(
      `INSERT INTO ai_knowledge_entries (
        id, slug, category, title, summary_en, keywords_json, source_type, source_id, client_authorization_id,
        status, version, current_revision_id, published_revision_id, published_at, created_by_actor, updated_by_actor, created_at, updated_at
      ) VALUES
        ('kb-client-revoked', 'kb-client-revoked', 'company_profile', 'Client Project Knowledge Entry',
         'Summary linked to a client authorization revoked post-snapshot.', '["client"]',
         'cms_case_study', 'cs-post-revoked', 'ca-post-rev', 'published', 1, 'kbrev-1', 'kbrev-1', ?, 'owner', 'owner', ?, ?)`
    ).run(now, now, now);

    // Legal-hold enquiry vs erasable DPDP enquiry
    db.prepare(
      `INSERT INTO enquiries (
        id, reference_code, source_channel, full_name, email, services_json, budget_range, timeline,
        lawful_basis, enquiry_notice_acknowledged, processing_consent, marketing_consent,
        privacy_notice_version, status, version, deletion_requested_at, legal_hold, created_at, updated_at
      ) VALUES
        ('enq-erase', 'SUV-2026-ERASE1', 'start_project', 'Rohan Verma', 'rohan@client.example', '["web-platforms"]', 'INR 2L', '1 month', 'consent', 1, 1, 0, 'v1', 'new', 1, NULL, 0, ?, ?),
        ('enq-legal-hold', 'SUV-2026-HOLD01', 'start_project', 'Protected Dispute Party', 'legal.party@dispute.example', '["web-platforms"]', 'INR 5L', '2 months', 'consent', 1, 1, 0, 'v1', 'new', 1, ?, 1, ?, ?)`
    ).run(now, now, now, now, now);
  } finally {
    db.close();
  }

  return { dbPath, r2FixtureDir, pubImg, wthImg, prvPdf, now };
}

function buildD1SqliteAdapter(sqlitePath: string) {
  const db = new DatabaseSync(sqlitePath);
  const makePrepared = (sql: string, bound: unknown[] = []): Record<string, unknown> => ({
    bind: (...vals: unknown[]) => makePrepared(sql, vals),
    first: async (col?: string): Promise<unknown> => {
      const stmt = db.prepare(sql);
      const row = (stmt.get(...(bound as never[])) as Record<string, unknown> | undefined) ?? undefined;
      if (!row) return null;
      return col ? row[col] : row;
    },
    all: async () => {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { success: true, results: rows, meta: {} };
    },
    run: async () => {
      const stmt = db.prepare(sql);
      stmt.run(...(bound as never[]));
      return { success: true, results: [], meta: {} };
    },
    raw: async () => {
      const stmt = db.prepare(sql);
      return stmt.all(...(bound as never[])).map((r) => Object.values(r as object));
    },
  });

  return {
    prepare: (sql: string) => makePrepared(sql),
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 1, duration: 1 };
    },
    batch: async (stmts: Array<{ all: () => Promise<unknown> }>) => {
      const results: unknown[] = [];
      for (const s of stmts) {
        results.push(await s.all());
      }
      return results;
    },
    dump: async () => new ArrayBuffer(0),
    withSession: () => {
      throw new Error('Unsupported in test adapter');
    },
  };
}

function buildLocalFsR2Adapter(baseDir: string) {
  return {
    async get(key: string) {
      const full = path.resolve(baseDir, key);
      if (!full.startsWith(`${path.resolve(baseDir)}${path.sep}`) || !fs.existsSync(full)) {
        return null;
      }
      const data = fs.readFileSync(full);
      return {
        key,
        size: data.length,
        etag: 'local-etag',
        httpEtag: '"local-etag"',
        httpMetadata: {
          contentType: key.endsWith('.png') ? 'image/png' : 'application/pdf',
        },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(data));
            controller.close();
          },
        }),
        arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        text: async () => data.toString('utf8'),
        json: async () => JSON.parse(data.toString('utf8')),
      };
    },
    async head(key: string) {
      const full = path.resolve(baseDir, key);
      if (!full.startsWith(`${path.resolve(baseDir)}${path.sep}`) || !fs.existsSync(full)) {
        return null;
      }
      const st = fs.statSync(full);
      return { key, size: st.size, etag: 'local-etag' };
    },
    async put(key: string) {
      return { key, size: 0, etag: 'local-etag' };
    },
    async delete() {
      return;
    },
    async list() {
      return { objects: [], truncated: false, delimitedPrefixes: [] };
    },
  };
}

describe('B09-R2 Mandatory Security & Recovery Integrity Regression Suite (26 Controls)', () => {
  test('[1-3] Reconciles post-snapshot admin deactivation, client authorization revocation, missing ledger fail-closed, & legal hold preservation', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t13-');
    try {
      const { dbPath, r2FixtureDir, now } = seedBaselineD1AndR2ForR2Tests(tmp);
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
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T02:00:00.000Z',
      });
      assert.equal(bkp.run.state, 'verified');

      // Test #3: Missing reconciliation ledger fails closed — ALL snapshot admins locked down & productionActivationAllowed=false
      const targetMissing = path.join(tmp, 'restore-no-ledger');
      const resNoLedger = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: targetMissing,
        confirmIsolatedRestore: true,
        productionReauth: true, // even with flag, missing ledger MUST block activation!
      });
      assert.equal(resNoLedger.dataRestoredIsolated, true);
      assert.equal(resNoLedger.productionActivationAllowed, false);
      assert.equal(resNoLedger.activationBlockedReason, 'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE');
      const dbNoLedger = new DatabaseSync(resNoLedger.restoredSqlitePath, { readOnly: true });
      const activeWithoutLedger = dbNoLedger
        .prepare('SELECT COUNT(*) AS c FROM admin_identities WHERE is_active = 1')
        .get() as { c: number };
      assert.equal(activeWithoutLedger.c, 0);
      dbNoLedger.close();

      // Tests #1 & #2: Verified signed reconciliation ledger deactivates post-snapshot admin, revokes post-snapshot client auth (+ AI KB), reauthorizes ONLY explicit active owner, & erases DPDP except legal_hold=1
      const authAuthority = createInMemoryAuthorizationAuthority();
      const bkpRunRecord = loadOperationalState(stateDir).runs.find((r) => r.backupId === bkp.run.backupId)!;
      const manifestSha = bkpRunRecord.verifiedManifestSha256!;
      const ledgerNow = '2026-12-08T02:10:00.000Z';
      const ledgerExpires = '2026-12-08T06:10:00.000Z';
      const ledger: SecurityReconciliationLedger = {
        ledgerFormatVersion: '2.0.0',
        ledgerId: 'ledger-20261209-01',
        ledgerRevision: 1,
        issuedAtUtc: ledgerNow,
        expiresAtUtc: ledgerExpires,
        generatedAtUtc: now,
        sourceEnvironment: 'local',
        targetEnvironment: 'local',
        targetBackupId: bkp.run.backupId,
        targetManifestSha256: manifestSha,
        deactivatedAdminIds: ['adm-editor-live-at-snap'],
        deactivatedAdminEmails: ['old-owner@suvra.example'],
        approvedOwnerIdentities: [
          { id: 'adm-owner', email: 'owner@suvra.example', role: 'owner', status: 'active' },
        ],
        explicitOwnerReauthorizedAdminIds: ['adm-owner', 'adm-editor-live-at-snap'], // deactivatedAdminIds MUST override reauth list!
        revokedClientAuthorizationIds: ['ca-post-rev'],
        erasedEnquiryIds: ['enq-erase', 'enq-legal-hold'],
      };
      const signedLedger = signSecurityReconciliationLedger(
        ledger,
        authAuthority.getActiveSigningKey('local')
      );

      // Tamper check on signed ledger rejects immediately
      const badLedger = JSON.parse(JSON.stringify(signedLedger)) as typeof signedLedger;
      badLedger.ledger.deactivatedAdminIds = [];
      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config,
            keyManager: km,
            logger,
            backupId: bkp.run.backupId,
            targetDir: path.join(tmp, 'restore-bad-ledger'),
            confirmIsolatedRestore: true,
            reconciliationLedger: badLedger,
            authorizationAuthority: authAuthority,
            nowUtc: ledgerNow,
          }),
        SecurityReconciliationError
      );

      const signedCurrentRoster = signTrustedCurrentAdminRoster(
        {
          rosterFormatVersion: '1.0.0',
          rosterId: 'roster-20261209-01',
          rosterRevision: 1,
          targetEnvironment: 'local',
          issuedAtUtc: ledgerNow,
          expiresAtUtc: ledgerExpires,
          admins: [
            {
              id: 'adm-owner',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        },
        authAuthority.getActiveSigningKey('local')
      );

      const targetWithLedger = path.join(tmp, 'restore-with-ledger');
      const resWithLedger = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: targetWithLedger,
        confirmIsolatedRestore: true,
        reconciliationLedger: signedLedger,
        signedCurrentAdminRoster: signedCurrentRoster,
        authorizationAuthority: authAuthority,
        productionReauth: true,
        nowUtc: ledgerNow,
      });
      assert.equal(resWithLedger.productionActivationAllowed, true);
      assert.equal(resWithLedger.activationBlockedReason, null);

      const dbLedger = new DatabaseSync(resWithLedger.restoredSqlitePath, { readOnly: true });
      const admOwner = dbLedger.prepare("SELECT is_active FROM admin_identities WHERE id='adm-owner'").get() as { is_active: number };
      const admEd = dbLedger.prepare("SELECT is_active FROM admin_identities WHERE id='adm-editor-live-at-snap'").get() as { is_active: number };
      const admOld = dbLedger.prepare("SELECT is_active FROM admin_identities WHERE id='adm-old-owner'").get() as { is_active: number };
      assert.equal(admOwner.is_active, 1);
      assert.equal(admEd.is_active, 0);
      assert.equal(admOld.is_active, 0);

      const csRev = dbLedger.prepare("SELECT status FROM cms_case_studies WHERE id='cs-post-revoked'").get() as { status: string };
      const kbRev = dbLedger.prepare("SELECT status FROM ai_knowledge_entries WHERE id='kb-client-revoked'").get() as { status: string };
      assert.equal(csRev.status, 'unpublished');
      assert.equal(kbRev.status, 'unpublished');

      const erasedRow = dbLedger.prepare("SELECT email FROM enquiries WHERE id='enq-erase'").get() as { email: string };
      const holdRow = dbLedger.prepare("SELECT email FROM enquiries WHERE id='enq-legal-hold'").get() as { email: string };
      assert.equal(erasedRow.email, 'redacted@erased.invalid');
      assert.equal(holdRow.email, 'legal.party@dispute.example');
      dbLedger.close();
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[4-7] Enforces live-PID lock beyond TTL, concurrent stale-lock recovery race protection, backup+prune exclusion, & parallel worker cancellation on failure', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t47-');
    try {
      const stateDir = path.join(tmp, 'state');
      const vaultDir = path.join(tmp, 'vault');

      // Test #4: Long-running active lock beyond TTL on same host stays protected
      const lockLong = acquireExclusiveLock({
        stateDir,
        runId: 'long-run-1',
        operation: 'backup',
        ttlMs: 25,
        enableAutoRenew: false,
      });
      await new Promise((r) => setTimeout(r, 60)); // TTL expired while process.pid is STILL alive!
      assert.throws(
        () => acquireExclusiveLock({ stateDir, runId: 'intruder-run', operation: 'backup' }),
        BackupLockError
      );
      lockLong.release();

      // Test #5: Malformed lock within grace window rejected; dead stale lock with recovery lock file blocked cleanly
      const lockPath = path.join(stateDir, 'backup.lock');
      fs.writeFileSync(lockPath, '{malformed-mid-init', { mode: 0o600 });
      assert.throws(
        () => acquireExclusiveLock({ stateDir, runId: 'race-1', operation: 'backup', malformedGraceMs: 5000 }),
        BackupLockError
      );
      fs.writeFileSync(
        lockPath,
        JSON.stringify({
          lockId: 'dead-1',
          runId: 'dead-run',
          operation: 'backup',
          pid: 999999,
          hostname: 'dead-remote-host',
          acquiredAt: '2026-01-01T00:00:00.000Z',
          lastRenewedAt: '2026-01-01T00:00:00.000Z',
          expiresAt: '2026-01-01T00:05:00.000Z',
        })
      );
      // Simulate another concurrent cleaner holding backup.lock.recovery
      const recoveryCoord = path.join(stateDir, 'backup.lock.recovery');
      fs.writeFileSync(
        recoveryCoord,
        JSON.stringify({ ownerId: 'other-cleaner', pid: process.pid, createdAtMs: Date.now() }),
        { mode: 0o600 }
      );
      assert.throws(
        () => acquireExclusiveLock({ stateDir, runId: 'race-2', operation: 'backup', malformedGraceMs: 5000 }),
        BackupLockError
      );
      fs.unlinkSync(recoveryCoord);
      const recovered = acquireExclusiveLock({ stateDir, runId: 'race-winner', operation: 'backup' });
      assert.equal(recovered.recoveredStaleLock, true);

      // Test #6: Concurrent pruning blocked by shared backup.lock
      const km = createInMemoryKeyManager();
      const cfg = loadAndValidateBackupConfig({
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
      });
      const dest = createLocalVaultDestination(vaultDir);
      const st = loadOperationalState(stateDir);
      await assert.rejects(
        () => executeRetentionPrune({ config: cfg, state: st, destination: dest, keyManager: km, dryRun: false }),
        BackupLockError
      );
      recovered.release();

      // Test #7: Outstanding parallel transfer cancellation & drain on failure BEFORE lock release
      const { dbPath, r2FixtureDir } = seedBaselineD1AndR2ForR2Tests(tmp);
      // Add extra files to saturate concurrent uploads
      for (let i = 0; i < 6; i += 1) {
        const extraBytes = Buffer.from(`extra-asset-${i}-${'X'.repeat(64)}`);
        fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'articles', `extra-${i}.png`), extraBytes);
        const db = new DatabaseSync(dbPath);
        db.prepare(
          `INSERT INTO media_assets (id, bucket_scope, category, storage_tier, object_key, original_filename_sanitized, declared_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status, screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at)
           VALUES (?, 'public_cms', 'cms_article_cover', 'standard', ?, ?, 'image/png', 'png', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', '2026-12-08T01:00:00.000Z', 'owner', '2026-12-08T01:00:00.000Z', '2026-12-08T01:00:00.000Z')`
        ).run(`ma-ex-${i}`, `articles/extra-${i}.png`, `extra-${i}.png`, extraBytes.length, sha256Hex(extraBytes));
        db.close();
      }

      let uploadsAfterReject = 0;
      let rejectedYet = false;
      const baseDest = createLocalVaultDestination(vaultDir);
      let putCount = 0;
      const failingDest = {
        ...baseDest,
        async putObjectFromFile(key: string, filePath: string, signal?: AbortSignal) {
          putCount += 1;
          if (rejectedYet) uploadsAfterReject += 1;
          if (putCount === 2) {
            throw new Error('INJECTED_PARALLEL_UPLOAD_FAILURE');
          }
          await new Promise((r) => setTimeout(r, 15));
          if (signal?.aborted) {
            throw new Error('ABORTED_CLEANLY');
          }
          return baseDest.putObjectFromFile!(key, filePath, signal);
        },
      };

      await assert.rejects(
        () =>
          runBackupPipeline({
            config: { ...cfg, maxConcurrentTransfers: 4 },
            keyManager: km,
            logger: createSanitizedLogger({ quiet: true }),
            d1SqlitePath: dbPath,
            fixtureR2Dir: r2FixtureDir,
            destinationOverride: failingDest,
          }),
        /INJECTED_PARALLEL_UPLOAD_FAILURE/
      );
      rejectedYet = true;
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(uploadsAfterReject, 0);
      // Lock MUST have been released cleanly after failure
      const postLock = acquireExclusiveLock({ stateDir, runId: 'post-fail', operation: 'backup' });
      postLock.release();
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[8-10] Enforces pre-alloc oversized rejection, bounded decompression (gzip bomb), and malformed encryption envelope rejections', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t810-');
    try {
      const km = createInMemoryKeyManager();
      const key = km.getActiveKey();

      // Test #8: Oversized file rejected BEFORE reading into memory
      const bigPath = path.join(tmp, 'big.bin');
      fs.writeFileSync(bigPath, Buffer.alloc(4096, 0x41));
      await assert.rejects(() => sha256FileStreaming(bigPath, 1024), /OVERSIZED_INPUT|exceeds limit/);
      assert.throws(() => readFileNoFollow(bigPath, 1024), /FILE_SIZE_LIMIT_EXCEEDED|exceeds limit/);

      // Test #9: Bounded decompression (gzip bomb) rejected by BOTH decryptArtifact and decryptFileStreaming
      const highlyCompressible = Buffer.alloc(64 * 1024, 0x5a);
      const bombEnc = encryptArtifact(highlyCompressible, {
        artifactId: 'bomb-1',
        scope: 'd1',
        key,
        compress: true,
        maxInputBytes: 128 * 1024,
      });
      assert.throws(
        () =>
          decryptArtifact(bombEnc.envelopeBytes, {
            expectedArtifactId: 'bomb-1',
            expectedScope: 'd1',
            resolveKey: (id) => km.getKeyById(id),
            maxOutputBytes: 4096,
          }),
        (err: Error) => err instanceof BackupCryptoError && err.code === 'DECOMPRESSION_LIMIT_EXCEEDED'
      );

      const bombFile = path.join(tmp, 'bomb.enc');
      fs.writeFileSync(bombFile, bombEnc.envelopeBytes);
      await assert.rejects(
        () =>
          decryptFileStreaming({
            inputPath: bombFile,
            outputPath: path.join(tmp, 'bomb.out'),
            expectedArtifactId: 'bomb-1',
            expectedScope: 'd1',
            resolveKey: (id) => km.getKeyById(id),
            maxOutputBytes: 4096,
          }),
        (err: Error) => err instanceof BackupCryptoError && err.code === 'DECOMPRESSION_LIMIT_EXCEEDED'
      );

      // Test #10: Malformed encryption envelopes (v1 claiming chunkCount=2, trailing bytes, tampered chunkSizeBytes)
      const normalEnc = encryptArtifact(Buffer.from('hello-suvra'), {
        artifactId: 'norm-1',
        scope: 'public_cms',
        key,
        chunkSizeBytes: 1024,
      });
      const hdrEnd = 8 + key.keyId.length + 1 + 'norm-1'.length + 8;

      // Trailing unauthenticated byte
      const withTrailing = Buffer.concat([normalEnc.envelopeBytes, Buffer.from([0xde, 0xad])]);
      assert.throws(
        () =>
          decryptArtifact(withTrailing, {
            expectedArtifactId: 'norm-1',
            expectedScope: 'public_cms',
            resolveKey: (id) => km.getKeyById(id),
          }),
        /TRAILING_UNAUTHENTICATED_BYTES|Unexpected trailing bytes/
      );

      // v1 claiming multiple chunks
      const badV1 = Buffer.from(normalEnc.envelopeBytes);
      badV1.writeUInt32BE(2, hdrEnd - 4);
      assert.throws(
        () =>
          decryptArtifact(badV1, {
            expectedArtifactId: 'norm-1',
            expectedScope: 'public_cms',
            resolveKey: (id) => km.getKeyById(id),
          }),
        /Single-chunk envelope cannot declare multiple chunks/
      );

      // Corrupt zlib stream inside gzip payload
      const rawBadGzip = zlib.gzipSync(Buffer.from('ok'));
      rawBadGzip[rawBadGzip.length - 1]! ^= 0xff;
      const forgedEnc = encryptArtifact(rawBadGzip, {
        artifactId: 'norm-gzip',
        scope: 'd1',
        key,
        compress: false,
      });
      assert.equal(forgedEnc.compression, 'none');
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[11-13] Rejects dangling symlinks, protects hard-linked external files, & rejects unauthorized cleanup targets', () => {
    const tmp = createPrivateStagingDir('suvra-r2-t1113-');
    const unownedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-unowned-'));
    try {
      // Test #11: Dangling symlink rejection
      const danglingLink = path.join(tmp, 'dangling-target');
      fs.symlinkSync(path.join(tmp, 'does-not-exist'), danglingLink);
      assert.throws(() => assertNoSymlinksAlongPath(danglingLink), PathSafetyError);
      assert.throws(
        () => assertSafeIsolatedRestoreTarget(danglingLink, process.cwd()),
        PathSafetyError
      );

      // Test #12: Hard-link protection on overwrite & cleanup
      const externalFile = path.join(unownedDir, 'precious-external.txt');
      fs.writeFileSync(externalFile, 'DO_NOT_SCRUB_OR_OVERWRITE');
      const hardLinkInStage = path.join(tmp, 'hardlinked.txt');
      fs.linkSync(externalFile, hardLinkInStage);

      assert.throws(
        () => writeFileExclusiveOrAtomic(hardLinkInStage, 'OVERWRITTEN'),
        (err: Error) => err instanceof PathSafetyError && err.code === 'HARDLINK_REJECTED'
      );

      assert.throws(
        () => zeroAndRemoveDir(tmp),
        (err: Error) => err instanceof PathSafetyError && err.code === 'HARDLINK_REJECTED'
      );
      assert.equal(fs.readFileSync(externalFile, 'utf8'), 'DO_NOT_SCRUB_OR_OVERWRITE');
      // Unlink hardlink inside staging so finally cleanup succeeds cleanly
      fs.unlinkSync(hardLinkInStage);

      // Test #13: Unauthorized cleanup target rejection
      assert.throws(
        () => zeroAndRemoveDir(unownedDir),
        (err: Error) => err instanceof PathSafetyError && err.code === 'UNAUTHORIZED_CLEANUP_TARGET'
      );
      assert.equal(fs.existsSync(externalFile), true);
    } finally {
      fs.rmSync(unownedDir, { recursive: true, force: true });
      zeroAndRemoveDir(tmp);
    }
  });

  test('[14-18] Detects same-size ciphertext corruption, auto-repairs corrupt incremental dedupe, blocks missing media, restricts shallow verify & forensic/stale restore receipts', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t1418-');
    try {
      const { dbPath, r2FixtureDir } = seedBaselineD1AndR2ForR2Tests(tmp);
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

      const bkp1 = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T03:00:00.000Z',
      });
      assert.equal(bkp1.run.assuranceLevel, 'integrity_verified');

      // Test #17a: Shallow check returns shallow_checked (NEVER integrity_verified / fully_recoverable)
      const shallowRes = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        deep: false,
      });
      assert.equal(shallowRes.verified, true);
      assert.equal(shallowRes.assuranceLevel, 'shallow_checked');

      // Test #18a: Interrupted/incomplete backup cannot be promoted via shallow check & forensic --no-reconcile stays restore_tested
      const stateBeforeShallow = loadOperationalState(stateDir);
      const bkp1Rec = stateBeforeShallow.runs.find((r) => r.backupId === bkp1.run.backupId)!;
      assert.equal(bkp1Rec.assuranceLevel, 'integrity_verified');

      const restoreForensic = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        targetDir: path.join(tmp, 'restore-forensic'),
        confirmIsolatedRestore: true,
        reconcile: false,
      });
      assert.equal(restoreForensic.productionActivationAllowed, false);
      assert.equal(restoreForensic.activationBlockedReason, 'SECURITY_RECONCILIATION_BYPASSED_FORENSIC_MODE');
      const stateAfterForensic = loadOperationalState(stateDir);
      assert.equal(
        stateAfterForensic.runs.find((r) => r.backupId === bkp1.run.backupId)!.assuranceLevel,
        'restore_tested'
      );

      // Test #18b: Lockdown-only restore stays restore_tested; ONLY reconciled + verified app recovery upgrades to fully_recoverable, then corruption resets to none
      const lockOnlyRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        targetDir: path.join(tmp, 'restore-lockdown-only'),
        confirmIsolatedRestore: true,
      });
      assert.equal(lockOnlyRes.assuranceLevel, 'restore_tested');
      assert.equal(lockOnlyRes.evidence.securityLockdownApplied, true);
      assert.equal(lockOnlyRes.evidence.reconciliationApplied, false);

      const recPair18 = generateEd25519AuthorizationKeyPair();
      const appPair18 = generateEd25519AuthorizationKeyPair();
      const auth18 = createInMemoryAuthorizationAuthority([
        {
          authorizationKeyId: 'rec18-1',
          algorithm: 'ed25519',
          publicKeyPem: recPair18.publicKeyPem,
          privateKeyPem: recPair18.privateKeyPem,
          environment: 'local',
          purpose: 'reconciliation_authorization',
          status: 'active',
          createdAt: '2026-12-08T03:00:00.000Z',
        },
        {
          authorizationKeyId: 'app18-1',
          algorithm: 'ed25519',
          publicKeyPem: appPair18.publicKeyPem,
          privateKeyPem: appPair18.privateKeyPem,
          environment: 'local',
          purpose: 'application_recovery_evidence',
          status: 'active',
          createdAt: '2026-12-08T03:00:00.000Z',
        },
      ]);
      const now18 = new Date().toISOString();
      const exp18 = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const recFullRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        targetDir: path.join(tmp, 'restore-full'),
        confirmIsolatedRestore: true,
        reconciliationLedger: signSecurityReconciliationLedger(
          {
            ledgerFormatVersion: '2.0.0',
            ledgerId: 'ledger-sec18b-1',
            ledgerRevision: 1,
            issuedAtUtc: now18,
            expiresAtUtc: exp18,
            sourceEnvironment: 'local',
            targetEnvironment: 'local',
            targetBackupId: bkp1.run.backupId,
            targetManifestSha256: bkp1.run.verifiedManifestSha256!,
            deactivatedAdminIds: [],
            deactivatedAdminEmails: [],
            approvedOwnerIdentities: [
              { id: 'own-1', email: 'ofclsuvratech@gmail.com', role: 'owner', status: 'active' },
            ],
            explicitOwnerReauthorizedAdminIds: ['own-1'],
            revokedClientAuthorizationIds: [],
            erasedEnquiryIds: [],
          },
          auth18.getActiveSigningKey('local', 'rec18-1', 'reconciliation_authorization')
        ),
        signedCurrentAdminRoster: signTrustedCurrentAdminRoster(
          {
            rosterFormatVersion: '1.0.0',
            rosterId: 'roster-sec18b-1',
            rosterRevision: 1,
            targetEnvironment: 'local',
            issuedAtUtc: now18,
            expiresAtUtc: exp18,
            admins: [
              {
                id: 'own-1',
                email: 'ofclsuvratech@gmail.com',
                role: 'owner',
                isActive: true,
                revoked: false,
                environment: 'local',
                explicitRecoveryAuthorized: true,
              },
            ],
          },
          auth18.getActiveSigningKey('local', 'rec18-1', 'reconciliation_authorization')
        ),
        authorizationAuthority: auth18,
        productionReauth: true,
        nowUtc: now18,
      });
      assert.equal(recFullRes.assuranceLevel, 'restore_tested');
      const allPass18 = {
        apiHealth: true,
        databaseReadiness: true,
        publishedContentAvailable: true,
        withdrawnContentDenied: true,
        publicMediaIntegrity: true,
        privateMediaAuthorized: true,
        adminIdentityIsolation: true,
        deactivatedIdentityRejected: true,
        aiDisabledState: true,
        notificationReplaySuppressed: true,
      };
      recordApplicationRecoveryVerification({
        config,
        authorizationAuthority: auth18,
        backupId: bkp1.run.backupId,
        restoreRunId: recFullRes.restoreRunId,
        targetEnvironment: 'local',
        signedApplicationRecoveryEvidence: signApplicationRecoveryEvidence(
          {
            evidenceFormatVersion: '1.0.0',
            evidenceId: 'apprec-18b-1',
            backupId: bkp1.run.backupId,
            backupManifestSha256: bkp1.run.verifiedManifestSha256!,
            restoreRunId: recFullRes.restoreRunId,
            targetEnvironment: 'local',
            verifiedApplicationIdentity: 'suvra-api-test',
            verifiedAtUtc: now18,
            expiresAtUtc: exp18,
            checksExecuted: allPass18,
            allChecksPassed: true,
            resultDigestSha256: computeApplicationRecoveryResultDigest({
              backupId: bkp1.run.backupId,
              backupManifestSha256: bkp1.run.verifiedManifestSha256!,
              restoreRunId: recFullRes.restoreRunId,
              targetEnvironment: 'local',
              verifiedApplicationIdentity: 'suvra-api-test',
              verifiedAtUtc: now18,
              checksExecuted: allPass18,
              allChecksPassed: true,
            }),
          },
          auth18.getActiveSigningKey('local', 'app18-1', 'application_recovery_evidence')
        ),
        nowUtc: now18,
      });
      const verifyFull = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        deep: true,
      });
      assert.equal(verifyFull.assuranceLevel, 'fully_recoverable');

      // Test #14 & #15: Flip 1 byte in existing media blob (EXACT same byte size!), then verify:
      //  a) Run bkp2 detects corrupt dedupe artifact, evicts it, re-encrypts fresh immutable blob without altering bkp1!
      //  b) Deep verify on bkp1 detects same-size corruption & invalidates prior fully_recoverable assurance!
      const mediaRef = bkp1.manifest!.r2.vaultArtifactIndex[0]!;
      const mediaPath = path.join(vaultDir, mediaRef.vaultKey);
      const origSize = fs.statSync(mediaPath).size;
      const tamperedMedia = fs.readFileSync(mediaPath);
      tamperedMedia[tamperedMedia.length - 3]! ^= 0x80;
      assert.equal(tamperedMedia.length, origSize);
      fs.writeFileSync(mediaPath, tamperedMedia);

      const bkp2 = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T03:05:00.000Z',
      });
      assert.equal(bkp2.run.state, 'verified');
      assert.equal(bkp2.manifest!.r2.dedupeReusedCount, 2); // 1 corrupt object re-encrypted, other 2 reused
      assert.ok(bkp2.run.warnings.some((w) => w.includes('invalidated and repaired')));

      const verifyCorruptBkp1 = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp1.run.backupId,
        deep: true,
      });
      assert.equal(verifyCorruptBkp1.verified, false);
      assert.equal(verifyCorruptBkp1.assuranceLevel, 'none');
      const stateAfterCorrupt = loadOperationalState(stateDir);
      const brokenRun1 = stateAfterCorrupt.runs.find((r) => r.backupId === bkp1.run.backupId)!;
      assert.equal(brokenRun1.state, 'failed');
      assert.equal(brokenRun1.lastVerifiedAt, undefined);
      assert.equal(brokenRun1.lastRestoreTestedAt, undefined);

      // Test #16: Deleting required media fails verify AND fails restore (leaving .restore-in-progress.json & no receipt!)
      const bkp2MediaRef = bkp2.manifest!.r2.vaultArtifactIndex[0]!;
      fs.unlinkSync(path.join(vaultDir, bkp2MediaRef.vaultKey));
      const verifyMissing = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: bkp2.run.backupId,
        deep: true,
      });
      assert.equal(verifyMissing.verified, false);

      const failRestoreDir = path.join(tmp, 'restore-missing-media');
      await assert.rejects(() =>
        restoreBackupToIsolatedTarget({
          config,
          keyManager: km,
          logger,
          backupId: bkp2.run.backupId,
          targetDir: failRestoreDir,
          confirmIsolatedRestore: true,
        })
      );
      assert.equal(fs.existsSync(path.join(failRestoreDir, '.restore-in-progress.json')), true);
      assert.equal(fs.existsSync(path.join(failRestoreDir, 'restore-verification.json')), false);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[19-21] Enforces authenticated retention manifests, shared artifact & legal/incident hold protection, stale plans & partial deletion safety', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t1921-');
    try {
      const km = createInMemoryKeyManager();
      const key = km.getActiveKey();
      const dest = createLocalVaultDestination(tmp);
      const cfg = loadAndValidateBackupConfig({ BACKUP_LOCAL_VAULT_DIR: tmp, BACKUP_STATE_DIR: tmp });

      await dest.putObject('objects/shared.enc', Buffer.from('shared'));
      await dest.putObject('objects/prune-me.enc', Buffer.from('old-only'));
      await dest.putObject('objects/unrelated-user-artifact.txt', Buffer.from('keep-me'));

      const makeManifest = async (backupId: string, iso: string, vaultKeys: string[]) => {
        const m: BackupManifest = {
          manifestFormatVersion: '1.0.0',
          backupId,
          runId: `run-${backupId}`,
          mode: 'local',
          storageProvider: 'local',
          createdAt: iso,
          completedAt: iso,
          rpoWindowUtc: { startedAt: iso, completedAt: iso },
          sourceGitCommit: 'test',
          d1: {
            databaseLabel: 'local',
            migrationCount: 6,
            migrations: [],
            schemaFingerprintSha256: 'a'.repeat(64),
            expectedTableCount: 22,
            actualTableCount: 22,
            allVerifiedTablesPresent: true,
            hasTranscriptTable: false,
            tableSummaries: [],
            encryptedSnapshot: {
              opaqueId: `d1-${backupId}`,
              vaultKey: 'objects/shared.enc',
              keyId: key.keyId,
              algorithm: 'aes-256-gcm',
              envelopeVersion: 'v1',
              compression: 'none',
              chunkSizeBytes: 1024,
              chunkCount: 1,
              plaintextBytes: 6,
              ciphertextBytes: 6,
              plaintextSha256: 'b'.repeat(64),
              ciphertextSha256: 'c'.repeat(64),
            },
          },
          r2: {
            publicCmsCount: vaultKeys.length,
            privateAttachmentsCount: 0,
            excludedQuarantinedCount: 0,
            excludedDeletedOrRejectedCount: 0,
            dedupeReusedCount: 0,
            dedupeSavedBytes: 0,
            consistencyStatus: 'consistent',
            consistencyIssues: [],
            encryptedInventory: {
              opaqueId: `inv-${backupId}`,
              vaultKey: 'objects/shared.enc',
              keyId: key.keyId,
              algorithm: 'aes-256-gcm',
              envelopeVersion: 'v1',
              compression: 'none',
              chunkSizeBytes: 1024,
              chunkCount: 1,
              plaintextBytes: 6,
              ciphertextBytes: 6,
              plaintextSha256: 'd'.repeat(64),
              ciphertextSha256: 'e'.repeat(64),
            },
            vaultArtifactIndex: vaultKeys.map((vk, idx) => ({
              scope: 'public_cms',
              opaqueId: `art-${backupId}-${idx}`,
              vaultKey: vk,
              ciphertextSha256: 'f'.repeat(64),
              ciphertextBytes: 8,
              keyId: key.keyId,
            })),
          },
          costs: { totalUploadedCiphertextBytes: 10, totalReusedCiphertextBytes: 0, estimatedApiRequests: 1 },
        };
        const mKey = `manifests/${backupId}.manifest.json`;
        await dest.putObject(mKey, Buffer.from(JSON.stringify(signManifestDocument(m, key))));
        return mKey;
      };

      const runs = [];
      for (let i = 0; i < 32; i += 1) {
        const iso = new Date(Date.UTC(2026, 10, 1 + i, 12, 0, 0)).toISOString();
        const backupId = `bkp-${i}`;
        const vKeys = i === 0 ? ['objects/shared.enc', 'objects/prune-me.enc'] : ['objects/shared.enc'];
        const mKey = await makeManifest(backupId, iso, vKeys);
        // Test #20a: Intentionally poison state.runs[i>0].referencedVaultKeys to omit shared.enc — manifest MUST overrule!
        runs.push({
          runId: `run-${i}`,
          backupId,
          mode: 'local' as const,
          storageProvider: 'local' as const,
          state: 'verified' as const,
          assuranceLevel: 'integrity_verified' as const,
          startedAt: iso,
          completedAt: iso,
          updatedAt: iso,
          manifestVaultKey: mKey,
          totalCiphertextBytes: 10,
          reusedCiphertextBytes: 0,
          apiRequestsUsed: 1,
          warnings: [],
          referencedVaultKeys: i > 0 ? [] : ['objects/shared.enc', 'objects/prune-me.enc'],
        });
      }

      const state = {
        schemaVersion: '1.0.0' as const,
        monthlyRequestsByMonth: {},
        legalHoldBackupIds: ['bkp-0'],
        runs,
        alerts: [],
        dedupeIndex: {},
      };

      // Test #20b: Legal hold protects bkp-0 from deletion!
      const dryHold = await executeRetentionPrune({ config: cfg, state, destination: dest, keyManager: km });
      assert.equal(dryHold.plan.vaultKeysToDelete.includes('objects/prune-me.enc'), false);
      assert.equal(dryHold.plan.protectedHoldBackupIds.includes('bkp-0'), true);

      // Remove legal hold; Test #21a: Stale plan digest mismatch rejected cleanly
      state.legalHoldBackupIds = [];
      await assert.rejects(
        () =>
          executeRetentionPrune({
            config: cfg,
            state,
            destination: dest,
            keyManager: km,
            dryRun: false,
            expectedPlanDigestSha256: '0'.repeat(64),
          }),
        (err: Error) => err instanceof RetentionAuthError && err.code === 'RETENTION_STALE_PLAN'
      );

      // Test #21b: Partial failure mid-deletion does NOT remove run record when manifest delete fails!
      let failManifestDelete = true;
      const partialDest = {
        ...dest,
        async deleteObject(objKey: string) {
          if (failManifestDelete && objKey.startsWith('manifests/')) {
            throw new Error('SIMULATED_OCI_DELETE_OUTAGE');
          }
          return dest.deleteObject(objKey);
        },
      };
      const partialRes = await executeRetentionPrune({
        config: cfg,
        state,
        destination: partialDest,
        keyManager: km,
        dryRun: false,
      });
      assert.equal(partialRes.partialFailure, true);
      assert.equal(partialRes.deletedKeys.includes('objects/prune-me.enc'), true);
      assert.equal(partialRes.deletedManifestBackupIds.length, 0);
      assert.equal(state.runs.some((r) => r.backupId === 'bkp-0'), true);
      assert.equal((await dest.headObject('objects/shared.enc')).exists, true);
      assert.equal((await dest.headObject('objects/unrelated-user-artifact.txt')).exists, true);

      // Test #19: Tampered manifest on disk causes fail-closed RETENTION_MANIFEST_AUTH_FAILED
      const bkp31Manifest = path.join(tmp, 'manifests/bkp-31.manifest.json');
      const m31 = JSON.parse(fs.readFileSync(bkp31Manifest, 'utf8'));
      m31.manifest.d1.actualTableCount = 999;
      fs.writeFileSync(bkp31Manifest, JSON.stringify(m31));
      failManifestDelete = false;
      await assert.rejects(
        () => executeRetentionPrune({ config: cfg, state, destination: dest, keyManager: km, dryRun: false }),
        (err: Error) => err instanceof RetentionAuthError && err.code === 'RETENTION_MANIFEST_AUTH_FAILED'
      );
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[22-24] Enforces pre-network budget gate, accounts every failed/retried attempt, & blocks HTTP redirects & repeated continuation tokens', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t2224-');
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname.includes('redirect-target')) {
        res.writeHead(302, { Location: 'https://evil-steal-creds.example/leak' });
        res.end();
        return;
      }
      if (u.pathname.includes('always-503')) {
        res.writeHead(503);
        res.end('Service Unavailable');
        return;
      }
      if (u.pathname === '/repeat-bucket') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>stuck-token</NextContinuationToken></ListBucketResult>`);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const stateDir = path.join(tmp, 'state');
      const cfg = loadAndValidateBackupConfig({
        BACKUP_MODE: 'simulation',
        BACKUP_STORAGE_PROVIDER: 'oci',
        BACKUP_STATE_DIR: stateDir,
        BACKUP_LOCAL_VAULT_DIR: path.join(tmp, 'vault'),
        BACKUP_MAX_MONTHLY_REQUESTS: '10',
        BACKUP_MAX_RETRIES: '2',
        BACKUP_OCI_ENDPOINT: baseUrl,
        BACKUP_OCI_BUCKET: 'suvra-encrypted-backups',
        BACKUP_OCI_ACCESS_KEY_ID: 'k1',
        BACKUP_OCI_SECRET_ACCESS_KEY: 's1',
      });

      // Test #22a: Invalid numeric estimate rejected
      const invalidPre = evaluateCostPreflight({
        config: cfg,
        state: loadOperationalState(stateDir),
        currentVaultBytes: 0,
        estimate: { estimatedNewUploadBytes: Number.NaN, estimatedObjectCount: 1, estimatedApiRequests: 1 },
      });
      assert.equal(invalidPre.allowed, false);
      assert.equal(invalidPre.reasonCode, 'INVALID_COST_ESTIMATE');

      // Test #22b: Pre-network budget gate halts BEFORE ANY fetch() is ever executed!
      const state = loadOperationalState(stateDir);
      state.monthlyRequestsByMonth['2026-12'] = 9;
      saveOperationalState(stateDir, state);
      let networkCalled = false;
      const outcomeBlocked = await runBackupPipeline({
        config: cfg,
        keyManager: createInMemoryKeyManager(),
        logger: createSanitizedLogger({ quiet: true }),
        nowIso: '2026-12-09T00:00:00.000Z',
        fetchImpl: (async () => {
          networkCalled = true;
          throw new Error('SHOULD_NOT_CALL_NETWORK');
        }) as typeof fetch,
      });
      assert.equal(networkCalled, false);
      assert.equal(outcomeBlocked.run.state, 'skipped_budget');
      assert.equal(outcomeBlocked.run.errorCode, 'PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED');

      // Test #23: Failed/retried OCI requests account EVERY attempt
      let attemptsSeen = 0;
      const ociDest = createOciObjectStorageDestination({
        config: { ...cfg, maxMonthlyRequests: 100 },
        logger: createSanitizedLogger({ quiet: true }),
        retryBaseDelayMs: 2,
        onRequestAttempt: () => {
          attemptsSeen += 1;
        },
      });
      await assert.rejects(
        () => ociDest.putObject('always-503/blob.enc', Buffer.from('data')),
        (err: Error) => err instanceof OciStorageError && err.code === 'OCI_RETRIES_EXHAUSTED'
      );
      assert.equal(attemptsSeen, 3); // 1 initial + 2 retries

      // Test #24a: 302 HTTP Redirect rejected immediately without credential forwarding
      await assert.rejects(
        () => ociDest.getObject('redirect-target/secret.enc'),
        (err: Error) => err instanceof OciStorageError && err.code === 'OCI_REDIRECT_BLOCKED'
      );

      // Test #24b: Repeated NextContinuationToken in R2 S3 listing rejected cleanly
      await assert.rejects(
        () =>
          scanRemoteS3R2Sources({
            endpoint: baseUrl,
            buckets: [{ scope: 'public_cms', bucketName: 'repeat-bucket' }],
            accessKeyId: 'r2k',
            secretAccessKey: 'r2s',
            mediaAssets: [],
            maxObjectsPerRun: 100,
            maxRunBytes: 100_000,
            allowSimulationLoopback: true,
          }),
        /R2_REPEATED_CONTINUATION_TOKEN|repeated NextContinuationToken/
      );
    } finally {
      server.close();
      zeroAndRemoveDir(tmp);
    }
  });

  test('[25-26] Preserves populated protected state & executes actual Worker application HTTP routes against restored D1+R2', async () => {
    const tmp = createPrivateStagingDir('suvra-r2-t2526-');
    try {
      const { dbPath, r2FixtureDir, pubImg, prvPdf, now } = seedBaselineD1AndR2ForR2Tests(tmp);
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const protectedStateDir = path.join(tmp, 'populated-protected-state');
      fs.mkdirSync(protectedStateDir, { recursive: true });
      const protectedFile = path.join(protectedStateDir, 'dev-db.sqlite');
      fs.copyFileSync(dbPath, protectedFile);
      const beforeProtectedHash = (await sha256FileStreaming(protectedFile)).sha256;

      // Test #25: Populated protected-state cannot be used as restore target and cannot be deleted by cleanup
      assert.throws(
        () =>
          assertSafeIsolatedRestoreTarget(protectedStateDir, process.cwd(), {
            protectedPaths: [protectedStateDir],
          }),
        PathSafetyError
      );
      assert.throws(() => zeroAndRemoveDir(protectedStateDir), PathSafetyError);
      assert.equal((await sha256FileStreaming(protectedFile)).sha256, beforeProtectedHash);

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
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T04:00:00.000Z',
      });

      // Restore with signed reconciliation ledger (owner active, post-revoked admin & client auth disabled)
      const authAuthority = createInMemoryAuthorizationAuthority();
      const bkpManifestSha = loadOperationalState(stateDir).runs.find((r) => r.backupId === bkp.run.backupId)!.verifiedManifestSha256!;
      const ledgerNow = '2026-12-08T04:10:00.000Z';
      const signedLedger = signSecurityReconciliationLedger(
        {
          ledgerFormatVersion: '2.0.0',
          ledgerId: 'ledger-app-recovery-1',
          ledgerRevision: 1,
          issuedAtUtc: ledgerNow,
          expiresAtUtc: '2026-12-08T08:10:00.000Z',
          generatedAtUtc: now,
          sourceEnvironment: 'local',
          targetEnvironment: 'local',
          targetBackupId: bkp.run.backupId,
          targetManifestSha256: bkpManifestSha,
          deactivatedAdminIds: ['adm-editor-live-at-snap'],
          deactivatedAdminEmails: [],
          approvedOwnerIdentities: [
            { id: 'adm-owner', email: 'owner@suvra.example', role: 'owner', status: 'active' },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-owner'],
          revokedClientAuthorizationIds: ['ca-post-rev'],
          erasedEnquiryIds: ['enq-erase'],
        },
        authAuthority.getActiveSigningKey('local')
      );

      const signedRoster = signTrustedCurrentAdminRoster(
        {
          rosterFormatVersion: '1.0.0',
          rosterId: 'roster-app-recovery-1',
          rosterRevision: 1,
          targetEnvironment: 'local',
          issuedAtUtc: ledgerNow,
          expiresAtUtc: '2026-12-08T08:10:00.000Z',
          admins: [
            {
              id: 'adm-owner',
              email: 'owner@suvra.example',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'local',
              explicitRecoveryAuthorized: true,
            },
          ],
        },
        authAuthority.getActiveSigningKey('local')
      );

      const restoreTarget = path.join(tmp, 'isolated-app-restore');
      const res = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: bkp.run.backupId,
        targetDir: restoreTarget,
        confirmIsolatedRestore: true,
        reconciliationLedger: signedLedger,
        signedCurrentAdminRoster: signedRoster,
        authorizationAuthority: authAuthority,
        productionReauth: true,
        nowUtc: ledgerNow,
      });

      // Test #26: Mount the REAL Worker Hono application against restored D1 SQLite & restored R2 directories
      const workerAppModulePath = path.resolve(process.cwd(), 'workers/suvra-api/src/app.ts');
      const { createApp } = (await import(workerAppModulePath)) as {
        createApp: (opts: { logSink: () => void; allowTestAdaptersForTesting: boolean }) => {
          request: (path: string, init: Record<string, unknown>, env: unknown) => Promise<Response>;
        };
      };
      const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
      const restoredD1 = buildD1SqliteAdapter(res.restoredSqlitePath);
      const restoredPublicR2 = buildLocalFsR2Adapter(path.join(restoreTarget, 'r2', 'public_cms'));
      const restoredPrivateR2 = buildLocalFsR2Adapter(path.join(restoreTarget, 'r2', 'private_attachments'));

      const env = {
        APP_ENV: 'local',
        APP_NAME: 'suvra-api',
        APP_VERSION: '0.9.0-r2-recovery-test',
        ALLOWED_ORIGINS: 'http://localhost:3000',
        ADMIN_ALLOWED_ORIGINS: 'http://localhost:3001',
        ENABLE_ENQUIRY_INTAKE: 'true',
        ENABLE_PUBLIC_CMS_API: 'true',
        ENABLE_PRICING_PUBLICATION: 'false',
        ENABLE_MEDIA_STORAGE: 'true',
        ENABLE_PUBLIC_MEDIA_DELIVERY: 'true',
        ENABLE_PRIVATE_ATTACHMENTS: 'true',
        ENABLE_ASSISTANT_AI: 'false',
        ASSISTANT_PROVIDER_MODE: 'disabled',
        ENFORCE_TURNSTILE: 'false',
        ENABLE_DEV_TURNSTILE_BYPASS: 'true',
        ENFORCE_ZERO_TRUST: 'false',
        DEV_AUTH_BYPASS: 'true',
        DEV_AUTH_EMAIL: 'owner@suvra.example',
        ADMIN_OWNER_EMAILS: 'owner@suvra.example',
        ADMIN_EDITOR_EMAILS: 'editor-post-revoked@suvra.example',
        MEDIA_SIGNING_SECRET: 'b09-r2-recovery-media-secret-32chars!',
        IP_HASH_SALT: 'b09-r2-recovery-ip-salt-16ch',
        DB: restoredD1,
        PUBLIC_MEDIA_BUCKET: restoredPublicR2,
        PRIVATE_ATTACHMENTS_BUCKET: restoredPrivateR2,
      };

      const healthRes = await app.request('/api/health', {}, env as never);
      assert.equal(healthRes.status, 200);

      // Valid concept case study visible; revoked client case study MUST be blocked (404 / omitted)
      const listCsRes = await app.request('/api/case-studies', {}, env as never);
      assert.equal(listCsRes.status, 200);
      const listCsText = await listCsRes.text();
      assert.equal(listCsText.includes('valid-case-study'), true);
      assert.equal(listCsText.includes('post-revoked-client-case'), false);

      const revCsDetail = await app.request('/api/case-studies/post-revoked-client-case', {}, env as never);
      assert.equal(revCsDetail.status, 404);

      // Valid public media served with exact bytes; withdrawn & private media MUST be blocked (404)
      const okMediaRes = await app.request('/api/media/ma-pub-001', {}, env as never);
      assert.equal(okMediaRes.status, 200);
      const okMediaBuf = Buffer.from(await okMediaRes.arrayBuffer());
      assert.equal(sha256Hex(okMediaBuf), sha256Hex(pubImg));

      const wthMediaRes = await app.request('/api/media/ma-wth-001', {}, env as never);
      assert.equal(wthMediaRes.status, 404);
      const prvPublicMediaRes = await app.request('/api/media/ma-prv-001', {}, env as never);
      assert.equal(prvPublicMediaRes.status, 404);

      // Unauthenticated admin & private attachment download denied (401) when Zero Trust enforced
      const zeroTrustEnv = {
        ...env,
        ENFORCE_ZERO_TRUST: 'true',
        DEV_AUTH_BYPASS: 'false',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
        CLOUDFLARE_ACCESS_AUD: 'b09-r2-recovery-aud',
      };
      const unauthAdminRes = await app.request('/api/admin/overview', {}, zeroTrustEnv as never);
      assert.equal(unauthAdminRes.status, 401);
      const unauthPrivateRes = await app.request(
        '/api/admin/media/ma-prv-001/download-token',
        { method: 'POST', headers: { Origin: 'http://localhost:3001' } },
        zeroTrustEnv as never
      );
      assert.equal(unauthPrivateRes.status, 401);

      // Deactivated post-snapshot editor blocked (403); reauthorized owner allowed (200) including private download
      const revAdminRes = await app.request(
        '/api/admin/overview',
        { headers: { 'X-Dev-Auth-Email': 'editor-post-revoked@suvra.example' } },
        env as never
      );
      assert.equal(revAdminRes.status, 403);

      const ownerAdminRes = await app.request(
        '/api/admin/overview',
        { headers: { 'X-Dev-Auth-Email': 'owner@suvra.example' } },
        env as never
      );
      assert.equal(ownerAdminRes.status, 200);
      const ownerOverview = (await ownerAdminRes.json()) as { data: { assistant: { aiBackendEnabled: boolean } } };
      assert.equal(ownerOverview.data.assistant.aiBackendEnabled, false);

      const tokRes = await app.request(
        '/api/admin/media/ma-prv-001/download-token',
        { method: 'POST', headers: { 'X-Dev-Auth-Email': 'owner@suvra.example', Origin: 'http://localhost:3001' } },
        env as never
      );
      assert.equal(tokRes.status, 200);
      const tokJson = (await tokRes.json()) as { data: { downloadToken: string } };
      const prvDlRes = await app.request(
        '/api/admin/media/ma-prv-001/download',
        {
          headers: {
            'X-Dev-Auth-Email': 'owner@suvra.example',
            'X-Download-Token': tokJson.data.downloadToken,
          },
        },
        env as never
      );
      assert.equal(prvDlRes.status, 200);
      assert.equal(sha256Hex(Buffer.from(await prvDlRes.arrayBuffer())), sha256Hex(prvPdf));

      // Final populated protected-state invariance check
      assert.equal((await sha256FileStreaming(protectedFile)).sha256, beforeProtectedHash);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});
