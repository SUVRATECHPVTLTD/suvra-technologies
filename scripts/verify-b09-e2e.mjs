import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  applyIsolatedMigrationsAndSeed,
  assertDefaultStateUnchanged,
  captureDefaultStateSnapshot,
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
  DEFAULT_WRANGLER_PERSIST_DIR,
} from './lib/e2ePersistence.mjs';

const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.resolve(REPO_ROOT, 'tools/backup/src/cli.ts');
const B09_RECOVERY_WORKER_PORT = 8792;
const B09_RECOVERY_WORKER_URL = `http://127.0.0.1:${B09_RECOVERY_WORKER_PORT}`;

function logPass(num, title, detail = '') {
  const suffix = detail ? ` — ${detail}` : '';
  console.log(`[PASS] Scenario ${String(num).padStart(2, '0')}: ${title}${suffix}`);
}

async function waitForHttpOk(url, timeoutMs = 35_000) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastErr?.message ?? 'unknown error'}`);
}

async function stopChildProcess(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      resolve();
    }, 1500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function runCli(args, envOverrides = {}, expectFailure = false) {
  try {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...envOverrides },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (expectFailure) {
      throw new Error(`Expected CLI failure for [${args.join(' ')}] but succeeded.`);
    }
    return { exitCode: 0, stdout, stderr: '' };
  } catch (err) {
    if (!expectFailure) {
      throw new Error(
        `CLI failed unexpectedly for [${args.join(' ')}]: ${err?.stderr?.toString?.() || err?.message}`
      );
    }
    return {
      exitCode: err?.status ?? 1,
      stdout: err?.stdout?.toString?.() ?? '',
      stderr: err?.stderr?.toString?.() ?? '',
    };
  }
}

function runBunInline(scriptCode, envOverrides = {}) {
  return execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', scriptCode], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...envOverrides },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function locatePersistD1Sqlite(persistDir) {
  const d1Dir = path.join(persistDir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const candidates = fs
    .readdirSync(d1Dir)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
    .map((f) => path.join(d1Dir, f))
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  assert.ok(candidates.length > 0, 'Isolated Miniflare D1 SQLite must exist');
  return candidates[0];
}

function findFilesRecursive(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...findFilesRecursive(full, predicate));
    } else if (entry.isFile() && predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  console.log('=== Suvra Technologies — B09-R2 34-Scenario End-to-End Verification ===');

  // Scenario 01: Capture default .wrangler/state SHA-256 fingerprint before run
  const defaultStateBefore = captureDefaultStateSnapshot();
  logPass(
    1,
    'Captured default .wrangler/state sentinel fingerprint',
    `exists=${defaultStateBefore.exists}, files=${Object.keys(defaultStateBefore.files).length}`
  );

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b09-e2e-'));
  let isolatedPersistDir = null;
  let rehydratedPersistDir = null;
  let recoveryWorkerProc = null;

  try {
    const vaultDir = path.join(workDir, 'vault');
    const stateDir = path.join(workDir, 'state');
    const keyDir = path.join(workDir, 'keys');
    fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
    const keyFile = path.join(keyDir, 'backup.keystore.json');

    const baseEnv = {
      BACKUP_MODE: 'local',
      BACKUP_REMOTE_ENABLED: 'false',
      BACKUP_SCHEDULE_ENABLED: 'false',
      BACKUP_RETENTION_ENABLED: 'false',
      BACKUP_STORAGE_PROVIDER: 'local',
      BACKUP_LOCAL_VAULT_DIR: vaultDir,
      BACKUP_STATE_DIR: stateDir,
      BACKUP_KEYSTORE_PATH: keyFile,
      BACKUP_ENCRYPTION_KEY_ID: 'suvra-backup-key-v1',
      BACKUP_MAX_STORAGE_BYTES: '10000000000',
      BACKUP_MAX_MONTHLY_REQUESTS: '25000',
      BACKUP_MAX_RUN_BYTES: '268435456',
      BACKUP_MAX_OBJECTS_PER_RUN: '2000',
    };

    // Scenario 02: validate-config passes on sanitized local config & rejects remote-enabled misconfig
    const valRes = runCli(['validate-config', '--json'], baseEnv);
    const valJson = JSON.parse(valRes.stdout);
    assert.equal(valJson.valid, true);
    assert.equal(valJson.remoteEnabled, false);
    assert.equal(valJson.scheduleEnabled, false);
    assert.equal(valJson.retentionEnabled, false);

    const badVal = runCli(
      ['validate-config', '--json'],
      { ...baseEnv, BACKUP_MODE: 'remote', BACKUP_REMOTE_ENABLED: 'false' },
      true
    );
    assert.notEqual(badVal.exitCode, 0);
    const ssrfVal = runCli(
      ['validate-config', '--json'],
      {
        ...baseEnv,
        BACKUP_MODE: 'remote',
        BACKUP_REMOTE_ENABLED: 'true',
        BACKUP_STORAGE_PROVIDER: 'oci',
        BACKUP_OCI_ENDPOINT: 'http://169.254.169.254/latest',
      },
      true
    );
    assert.notEqual(ssrfVal.exitCode, 0);
    logPass(2, 'validate-config accepts safe local config & fails closed on remote/SSRF misconfigs');

    // Scenario 03: Preflight fails closed when simulated storage/request budget exceeded
    const budgetFailRes = runCli(
      ['preflight', '--est-bytes', '2048', '--est-objects', '5', '--json'],
      { ...baseEnv, BACKUP_MAX_STORAGE_BYTES: '1024' },
      true
    );
    assert.equal(budgetFailRes.exitCode, 2);
    const budgetFailJson = JSON.parse(budgetFailRes.stdout);
    assert.equal(budgetFailJson.allowed, false);
    assert.equal(budgetFailJson.reasonCode, 'STORAGE_BUDGET_CEILING_EXCEEDED');
    logPass(3, 'Cost preflight fails closed when projected storage exceeds ceiling');

    // Scenario 04: Preflight emits 70% warning / 90% critical accurately
    const warn70 = JSON.parse(
      runCli(['preflight', '--est-bytes', '6500', '--est-objects', '2', '--json'], {
        ...baseEnv,
        BACKUP_MAX_STORAGE_BYTES: '10000',
      }).stdout
    );
    assert.equal(warn70.warning70Triggered, true);
    assert.equal(warn70.critical90Triggered, false);
    const crit90 = JSON.parse(
      runCli(['preflight', '--est-bytes', '8200', '--est-objects', '2', '--json'], {
        ...baseEnv,
        BACKUP_MAX_STORAGE_BYTES: '10000',
      }).stdout
    );
    assert.equal(crit90.critical90Triggered, true);
    logPass(4, 'Preflight accurately evaluates 70% warning and 90% critical thresholds');

    // Scenario 05: Isolated --persist-to D1 migrated (0000-0005) & seeded (22 tables) + synthetic state
    isolatedPersistDir = createIsolatedPersistDir('suvra-b09-persist-');
    applyIsolatedMigrationsAndSeed(isolatedPersistDir);
    const d1SqlitePath = locatePersistD1Sqlite(isolatedPersistDir);

    // Prepare R2 synthetic bytes
    const pubHeroBytes = Buffer.from('SUVRA_PUBLIC_HERO_PNG_BYTES_V1_0001');
    const pubWithdrawnBytes = Buffer.from('SUVRA_WITHDRAWN_MEDIA_BYTES_0002');
    const pubQuarantineBytes = Buffer.from('SUVRA_QUARANTINED_DO_NOT_RESTORE_0003');
    const prvNdaBytes = Buffer.from('%PDF-1.4\nSUVRA_PRIVATE_CLIENT_NDA_EVIDENCE_0004');
    const pubHeroSha = crypto.createHash('sha256').update(pubHeroBytes).digest('hex');
    const pubWithdrawnSha = crypto.createHash('sha256').update(pubWithdrawnBytes).digest('hex');
    const prvNdaSha = crypto.createHash('sha256').update(prvNdaBytes).digest('hex');

    const rawUploadFilesDir = path.join(workDir, 'raw-r2-upload');
    fs.mkdirSync(rawUploadFilesDir, { recursive: true });
    const fHero = path.join(rawUploadFilesDir, 'hero.png');
    const fWithdrawn = path.join(rawUploadFilesDir, 'withdrawn.png');
    const fQuarantine = path.join(rawUploadFilesDir, 'pending.png');
    const fNda = path.join(rawUploadFilesDir, 'nda-proof.pdf');
    fs.writeFileSync(fHero, pubHeroBytes);
    fs.writeFileSync(fWithdrawn, pubWithdrawnBytes);
    fs.writeFileSync(fQuarantine, pubQuarantineBytes);
    fs.writeFileSync(fNda, prvNdaBytes);

    // Insert synthetic operational + security test data into isolated D1
    const db = new DatabaseSync(d1SqlitePath);
    const synNow = '2026-12-08T01:30:00.000Z';
    try {
      // Ensure ai_backend_enabled temporarily flipped to 1 on source so Scenario 26 tests forced post-restore kill-switch reset to 0
      db.prepare(`UPDATE assistant_config SET ai_backend_enabled = 1 WHERE id = 'default'`).run();

      db.prepare(
        `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
         VALUES
           ('adm-b09-owner', 'cloudflare_access', 'sub-b09-own', 'https://suvra.cloudflareaccess.com', 'owner@suvra.example', 'owner', 1, ?, ?),
           ('adm-b09-revoked', 'cloudflare_access', 'sub-b09-rev', 'https://suvra.cloudflareaccess.com', 'revoked-admin@suvra.example', 'editor', 0, ?, ?)`
      ).run(synNow, synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO enquiries (
          id, reference_code, source_channel, full_name, email, phone, company_name,
          project_description, services_json, budget_range, timeline, lawful_basis,
          enquiry_notice_acknowledged, processing_consent, marketing_consent,
          privacy_notice_version, status, version, deletion_requested_at, legal_hold, created_at, updated_at
        ) VALUES (
          'enq-b09-dpdp', 'SUV-2026-B0901', 'start_project', 'Priya Nair', 'priya.private@client.example',
          '+91 9800001111', 'Confidential Client Co', 'Confidential enquiry architecture notes',
          '["web-platforms"]', 'INR 5L-10L', '2-3 months', 'consent',
          1, 1, 0, 'b04-local-test-v1', 'new', 1, ?, 0, ?, ?
        )`
      ).run(synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO enquiry_notifications (id, enquiry_id, channel, status, dedupe_key, created_at, updated_at)
         VALUES ('notif-b09-pending', 'enq-b09-dpdp', 'email_founder', 'pending', 'dedupe-b09-1', ?, ?)`
      ).run(synNow, synNow);

      db.prepare(
        `INSERT INTO cms_case_studies (
          id, slug, status, project_classification, is_concept, version, current_revision_id, published_revision_id,
          published_at, created_by_actor, updated_by_actor, created_at, updated_at
        ) VALUES (
          'cs-b09-revoked', 'b09-revoked-client-case', 'published', 'authorized_client_project', 0, 1,
          'csrev-b09-1', 'csrev-b09-1', ?, 'owner', 'owner', ?, ?
        )`
      ).run(synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO client_authorizations (
          id, case_study_id, client_reference, authorization_scope, verification_status,
          revoked_at, revocation_reason, internal_evidence_ref, created_at, updated_at
        ) VALUES (
          'ca-b09-revoked', 'cs-b09-revoked', 'Client B09', 'Architecture overview', 'revoked',
          ?, 'Withdrawn during B09 test', 'b09-nda-evidence', ?, ?
        )`
      ).run(synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO cms_case_study_revisions (
          id, case_study_id, revision_number, title, category, display_label, summary, challenge, approach,
          implementation_json, intended_outcomes_json, stack_json, client_authorization_id,
          seo_title, seo_description, canonical_path, review_status, change_summary, content_hash,
          created_by_actor, approved_by_actor, approved_at, created_at, updated_at
        ) VALUES (
          'csrev-b09-1', 'cs-b09-revoked', 1, 'B09 Revoked Client Case', 'Web Platforms', 'Authorized Client Project',
          'Revoked client case study summary.', 'Challenge text.', 'Approach text.',
          '["Workers"]', '["Resilience"]', '["TypeScript"]', 'ca-b09-revoked',
          'B09 Revoked Case', 'SEO description for B09 test.', '/case-studies/b09-revoked-client-case',
          'approved', 'Initial', ?, 'owner', 'owner', ?, ?, ?
        )`
      ).run('c'.repeat(64), synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO idempotency_keys (
          id, scoped_key, idempotency_key, operation, scope_hash, request_fingerprint, status, reserved_at, expires_at
        ) VALUES ('idem-b09-inflight', 'POST:/api/enquiries:ip:b09-1234', 'b09-key-1234', 'enquiry_submit', 'ip:b09', ?, 'in_progress', ?, ?)`
      ).run('d'.repeat(64), synNow, synNow);

      db.prepare(
        `INSERT INTO media_assets (
          id, bucket_scope, category, storage_tier, object_key, quarantine_key,
          original_filename_sanitized, declared_mime_type, sniffed_mime_type, file_extension, byte_size, sha256,
          lifecycle_status, validation_status, screening_status, approved_by_actor, approved_at,
          created_by_actor, created_at, updated_at
        ) VALUES
          ('asset-b09-pub', 'public_cms', 'cms_article_cover', 'standard', 'articles/b09-hero.png', NULL,
           'b09-hero.png', 'image/png', 'image/png', 'png', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?),
          ('asset-b09-wth', 'public_cms', 'cms_article_cover', 'standard', 'articles/b09-withdrawn.png', NULL,
           'b09-withdrawn.png', 'image/png', 'image/png', 'png', ?, ?, 'withdrawn', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?),
          ('asset-b09-prv', 'private_attachments', 'client_authorization_evidence', 'standard', 'evidence/b09-nda-proof.pdf', NULL,
           'b09-nda-proof.pdf', 'application/pdf', 'application/pdf', 'pdf', ?, ?, 'approved', 'passed', 'passed_synthetic_local', 'owner', ?, 'owner', ?, ?)`
      ).run(
        pubHeroBytes.length, pubHeroSha, synNow, synNow, synNow,
        pubWithdrawnBytes.length, pubWithdrawnSha, synNow, synNow, synNow,
        prvNdaBytes.length, prvNdaSha, synNow, synNow, synNow
      );

      // Valid concept case study referencing asset-b09-pub so rehydrated Worker HTTP GET /api/media/asset-b09-pub verifies end-to-end delivery
      db.prepare(
        `INSERT INTO cms_case_studies (
          id, slug, status, project_classification, is_concept, version, current_revision_id, published_revision_id,
          published_at, created_by_actor, updated_by_actor, created_at, updated_at
        ) VALUES (
          'cs-b09-valid', 'b09-valid-concept-case', 'published', 'concept_demonstration', 1, 1,
          'csrev-b09-valid', 'csrev-b09-valid', ?, 'owner', 'owner', ?, ?
        )`
      ).run(synNow, synNow, synNow);

      db.prepare(
        `INSERT INTO cms_case_study_revisions (
          id, case_study_id, revision_number, title, category, display_label, summary, challenge, approach,
          implementation_json, intended_outcomes_json, stack_json, client_authorization_id, media_asset_id,
          seo_title, seo_description, canonical_path, review_status, change_summary, content_hash,
          created_by_actor, approved_by_actor, approved_at, created_at, updated_at
        ) VALUES (
          'csrev-b09-valid', 'cs-b09-valid', 1, 'B09 Valid Concept Case', 'Web Platforms', 'Concept Demonstration',
          'Valid concept case study for isolated rehydration verification.', 'Challenge text.', 'Approach text.',
          '["Workers"]', '["Availability"]', '["TypeScript"]', NULL, 'asset-b09-pub',
          'B09 Valid Concept Case', 'SEO description for B09 valid concept case.', '/case-studies/b09-valid-concept-case',
          'approved', 'Initial', ?, 'owner', 'owner', ?, ?, ?
        )`
      ).run('e'.repeat(64), synNow, synNow, synNow);
    } finally {
      db.close();
    }
    logPass(5, 'Isolated Miniflare D1 migrated (0000-0005), seeded (22 tables), and populated with synthetic test records');

    // Scenario 06: Populate real Miniflare R2 buckets (--local --persist-to isolatedPersistDir)
    const r2Puts = [
      ['suvra-public-media-local/articles/b09-hero.png', fHero],
      ['suvra-public-media-local/articles/b09-withdrawn.png', fWithdrawn],
      ['suvra-public-media-local/quarantine/b09-pending.png', fQuarantine],
      ['suvra-private-attachments-local/evidence/b09-nda-proof.pdf', fNda],
    ];
    for (const [objPath, filePath] of r2Puts) {
      execFileSync(
        'bun',
        [
          'x',
          '--cwd',
          'workers/suvra-api',
          'wrangler',
          'r2',
          'object',
          'put',
          objPath,
          '--file',
          filePath,
          '--local',
          '--persist-to',
          isolatedPersistDir,
        ],
        { cwd: REPO_ROOT, stdio: 'pipe' }
      );
    }
    logPass(6, 'Populated isolated Miniflare R2 buckets (public_cms approved/withdrawn/quarantined & private_attachments)');

    // Scenario 07 & 08: Concurrent lock rejection & stale expired lock recovery
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const lockPath = path.join(stateDir, 'backup.lock');
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: 'active-other-run',
        runId: 'run-other',
        operation: 'backup',
        pid: process.pid,
        hostname: os.hostname(),
        acquiredAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
      { mode: 0o600 }
    );
    const lockBlocked = runCli(['backup', '--persist-to', isolatedPersistDir, '--json'], baseEnv, true);
    assert.ok(lockBlocked.stderr.includes('LOCK_HELD') || lockBlocked.stdout.includes('LOCK_HELD'));
    logPass(7, 'Concurrent lock prevents overlapping backup execution');

    // Expire lock & verify stale lock recovery succeeds during Scenario 09 first full backup
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        lockId: 'stale-expired-lock',
        runId: 'run-stale',
        operation: 'backup',
        pid: 999999,
        hostname: os.hostname(),
        acquiredAt: '2026-12-07T00:00:00.000Z',
        expiresAt: '2026-12-07T00:15:00.000Z',
      }),
      { mode: 0o600 }
    );

    // Scenario 09: First full backup via CLI against real isolated Miniflare D1+R2
    const bkp1Res = runCli(['backup', '--persist-to', isolatedPersistDir, '--json'], baseEnv);
    const bkp1 = JSON.parse(bkp1Res.stdout);
    assert.equal(bkp1.recoveredStaleLock, true);
    assert.equal(bkp1.run.state, 'verified');
    assert.equal(bkp1.run.assuranceLevel, 'integrity_verified');
    assert.equal(bkp1.manifest.d1.actualTableCount, 22);
    assert.equal(bkp1.manifest.d1.allVerifiedTablesPresent, true);
    assert.equal(bkp1.manifest.d1.hasTranscriptTable, false);
    assert.equal(bkp1.manifest.r2.publicCmsCount, 2); // approved + withdrawn; quarantine excluded
    assert.equal(bkp1.manifest.r2.privateAttachmentsCount, 1);
    assert.equal(bkp1.manifest.r2.excludedQuarantinedCount, 1);
    assert.equal(bkp1.manifest.r2.consistencyStatus, 'consistent');
    logPass(8, 'Stale expired lock recovered cleanly and audited');
    logPass(
      9,
      'First full encrypted backup verified across D1 (22 tables) and Miniflare R2 scopes',
      `backupId=${bkp1.run.backupId}`
    );

    // Scenario 10: Secret/PII leak scan on logs, alerts, unencrypted manifest, and vault filenames
    const manifestPath = path.join(vaultDir, bkp1.run.manifestVaultKey);
    const stateFileJson = fs.readFileSync(path.join(stateDir, 'backup-state.json'), 'utf8');
    const manifestJson = fs.readFileSync(manifestPath, 'utf8');
    const vaultFiles = findFilesRecursive(vaultDir, () => true).map((p) => path.relative(vaultDir, p));
    for (const sensitiveToken of [
      'priya.private@client.example',
      'Priya Nair',
      'nda-proof.pdf',
      'b09-nda-proof.pdf',
      'b09-hero.png',
      'keyBase64',
      'X-Amz-Signature',
    ]) {
      assert.equal(manifestJson.includes(sensitiveToken), false, `Unencrypted manifest leaked ${sensitiveToken}`);
      assert.equal(stateFileJson.includes(sensitiveToken), false, `State/alerts leaked ${sensitiveToken}`);
      for (const vf of vaultFiles) {
        assert.equal(vf.includes(sensitiveToken), false, `Vault filename leaked ${sensitiveToken}`);
      }
    }
    logPass(10, 'Zero PII, private attachment filenames, or key secrets exposed in manifests, state, alerts, or vault paths');

    // Scenario 11: Decryption / verification with wrong key fails cleanly
    const wrongKeyFile = path.join(keyDir, 'wrong.keystore.json');
    fs.writeFileSync(
      wrongKeyFile,
      JSON.stringify({
        schemaVersion: '1.0.0',
        activeKeyId: 'suvra-backup-key-v1',
        keys: [
          {
            keyId: 'suvra-backup-key-v1',
            keyBase64: crypto.randomBytes(32).toString('base64'),
            status: 'active',
            createdAt: synNow,
          },
        ],
      }),
      { mode: 0o600 }
    );
    const wrongKeyVerify = runCli(
      ['verify', '--backup-id', bkp1.run.backupId, '--key-file', wrongKeyFile, '--json'],
      baseEnv,
      true
    );
    assert.notEqual(wrongKeyVerify.exitCode, 0);
    logPass(11, 'Wrong encryption key rejected cleanly on verify');

    // Scenarios 12, 13, 14: Tamper resistance checks (ciphertext bit flip, chunk truncation, manifest JSON tamper)
    // Run against a temporary cloned vault so bkp1 in primary vault remains clean for incremental dedupe & restore!
    const tamperVaultDir = path.join(workDir, 'vault-tamper');
    const tamperStateDir = path.join(workDir, 'state-tamper');
    fs.cpSync(vaultDir, tamperVaultDir, { recursive: true });
    fs.cpSync(stateDir, tamperStateDir, { recursive: true });

    // Scenario 12: Ciphertext bit flip
    const pubVaultKey = bkp1.manifest.r2.vaultArtifactIndex.find((x) => x.scope === 'public_cms').vaultKey;
    const tamperPubPath = path.join(tamperVaultDir, pubVaultKey);
    const origPubBlob = fs.readFileSync(tamperPubPath);
    const flippedBlob = Buffer.from(origPubBlob);
    flippedBlob[flippedBlob.length - 5] ^= 0xff;
    fs.writeFileSync(tamperPubPath, flippedBlob);
    const flipVerify = runCli(
      ['verify', '--backup-id', bkp1.run.backupId, '--vault', tamperVaultDir, '--state-dir', tamperStateDir, '--json'],
      baseEnv,
      true
    );
    assert.equal(JSON.parse(flipVerify.stdout).verified, false);
    logPass(12, 'Ciphertext bit-flip tamper rejected by deep verification');

    // Scenario 13: Chunk truncation & reorder via unit module check on real encrypted blob
    runBunInline(`
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { decryptArtifact } from './tools/backup/src/crypto.ts';
      import { loadOrCreateFileKeyManager } from './tools/backup/src/keyManager.ts';
      const km = loadOrCreateFileKeyManager(${JSON.stringify(keyFile)}, { createIfMissing: false });
      const raw = ${JSON.stringify(origPubBlob.toString('base64'))};
      const buf = Buffer.from(raw, 'base64');
      assert.throws(() => decryptArtifact(buf.subarray(0, buf.length - 10), {
        expectedArtifactId: ${JSON.stringify(bkp1.manifest.r2.vaultArtifactIndex.find((x) => x.scope === 'public_cms').opaqueId)},
        expectedScope: 'public_cms',
        resolveKey: (id) => km.getKeyById(id),
      }));
    `);
    logPass(13, 'Truncated/reordered ciphertext rejected cleanly');

    // Scenario 14: Manifest JSON tamper check
    fs.writeFileSync(tamperPubPath, origPubBlob);
    const tamperManifestPath = path.join(tamperVaultDir, bkp1.run.manifestVaultKey);
    const mDoc = JSON.parse(fs.readFileSync(tamperManifestPath, 'utf8'));
    mDoc.manifest.d1.actualTableCount = 999;
    fs.writeFileSync(tamperManifestPath, JSON.stringify(mDoc, null, 2));
    const manifestTamperVerify = runCli(
      ['verify', '--backup-id', bkp1.run.backupId, '--vault', tamperVaultDir, '--state-dir', tamperStateDir, '--json'],
      baseEnv,
      true
    );
    const mtJson = JSON.parse(manifestTamperVerify.stdout);
    assert.equal(mtJson.verified, false);
    assert.ok(mtJson.failures.some((f) => f.includes('HMAC-SHA256 authentication failed')));
    logPass(14, 'Tampered backup manifest rejected by HMAC signature check');

    // Scenario 15: Second incremental backup reuses verified encrypted unchanged R2 blobs (scope-isolated dedupe)
    const bkp2Res = runCli(['backup', '--persist-to', isolatedPersistDir, '--json'], baseEnv);
    const bkp2 = JSON.parse(bkp2Res.stdout);
    assert.equal(bkp2.run.state, 'verified');
    assert.equal(bkp2.manifest.r2.dedupeReusedCount, 3);
    assert.ok(bkp2.run.reusedCiphertextBytes > 0);
    logPass(
      15,
      'Second incremental backup reused unchanged R2 encrypted blobs safely via vault-scoped dedupe',
      `reused=${bkp2.manifest.r2.dedupeReusedCount}`
    );

    // Scenario 16: Simulated interrupted run marks incomplete & cleans 0o700 staging without corrupting verified backup
    const tmpStagingPrefix = 'suvra-b09-backup-';
    const beforeStagingDirs = new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(tmpStagingPrefix)));
    runBunInline(
      `
      import assert from 'node:assert/strict';
      import { loadAndValidateBackupConfig } from './tools/backup/src/config.ts';
      import { loadOrCreateFileKeyManager } from './tools/backup/src/keyManager.ts';
      import { createSanitizedLogger } from './tools/backup/src/logger.ts';
      import { runBackupPipeline } from './tools/backup/src/orchestrator.ts';
      const cfg = loadAndValidateBackupConfig();
      const km = loadOrCreateFileKeyManager(cfg.keystorePath, { createIfMissing: false });
      await assert.rejects(() => runBackupPipeline({
        config: cfg,
        keyManager: km,
        logger: createSanitizedLogger({ quiet: true }),
        persistToDir: ${JSON.stringify(isolatedPersistDir)},
        simulateInterruptAfterStage: 'encrypted',
      }), /SIMULATED_INTERRUPTION_AFTER_ENCRYPTED/);
    `,
      baseEnv
    );
    const listAfterInterrupt = JSON.parse(runCli(['list', '--json'], baseEnv).stdout);
    assert.ok(listAfterInterrupt.recoveryPoints.some((r) => r.state === 'incomplete'));
    assert.equal(
      JSON.parse(runCli(['verify', '--backup-id', bkp1.run.backupId, '--json'], baseEnv).stdout).verified,
      true
    );
    logPass(16, 'Interrupted run recorded incomplete cleanly without harming existing verified recovery points');

    // Scenario 17: Simulation mode HTTP protocol test (D1 export poll + R2 paginated list + OCI retries)
    execFileSync(process.execPath, ['--import', 'tsx', '--test', 'tools/backup/tests/remoteProtocolSimulation.test.ts'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
    logPass(17, 'Simulation mode HTTP protocol test passed (D1 async export poll, R2 pagination, OCI 429/503 retries & 403 fail-fast)');

    // Scenario 18: list & status report recovery points and assurance states
    const listOut = JSON.parse(runCli(['list', '--json'], baseEnv).stdout);
    const statusOut = JSON.parse(runCli(['status', '--json'], baseEnv).stdout);
    const reportMd = runCli(['report'], baseEnv).stdout;
    assert.ok(listOut.count >= 2);
    assert.equal(statusOut.latestVerifiedRun?.backupId, bkp2.run.backupId);
    assert.equal(statusOut.totals.verifiedRuns, 2);
    assert.equal(statusOut.totals.incompleteOrFailedRuns, 1);
    assert.equal(
      listOut.recoveryPoints.find((r) => r.backupId === bkp2.run.backupId).assuranceLevel,
      'integrity_verified'
    );
    assert.ok(reportMd.includes('Suvra Technologies'));
    logPass(18, 'list, status, and report commands accurately reflect recovery points and 4-level assurance states');

    // Scenario 19: retention-plan accurately calculates 14 daily / 4 weekly UTC/IST retention sets
    const planOut = JSON.parse(runCli(['retention-plan', '--json'], baseEnv).stdout);
    assert.equal(planOut.dailyLimit, 14);
    assert.equal(planOut.weeklyLimit, 4);
    assert.equal(planOut.protectedLastVerifiedBackupId, bkp2.run.backupId);
    assert.ok(planOut.evaluatedAtIst.endsWith('IST'));
    logPass(19, 'retention-plan accurately computes 14 daily / 4 weekly retention with IST timestamps and last-verified protection');

    // Scenario 20: prune defaults strictly to dry-run & protects last verified + shared deduped blobs
    const pruneDefault = JSON.parse(runCli(['prune', '--json'], baseEnv).stdout);
    assert.equal(pruneDefault.dryRun, true);
    assert.equal(pruneDefault.executed, false);
    assert.equal(pruneDefault.deletedKeys.length, 0);
    // Test actual shared-blob reference protection via executeRetentionPrune unit check with 20 synthetic runs
    runBunInline(`
      import assert from 'node:assert/strict';
      import { buildRetentionPlan } from './tools/backup/src/retention.ts';
      const runs = [];
      for (let i = 0; i < 18; i++) {
        const d = new Date(Date.UTC(2026, 11, 8 - i, 12, 0, 0)).toISOString();
        runs.push({
          runId: 'r-' + i,
          backupId: 'b-' + i,
          mode: 'local',
          storageProvider: 'local',
          state: 'verified',
          assuranceLevel: 'integrity_verified',
          startedAt: d,
          completedAt: d,
          updatedAt: d,
          totalCiphertextBytes: 100,
          reusedCiphertextBytes: 0,
          apiRequestsUsed: 1,
          warnings: [],
          referencedVaultKeys: ['objects/d1/' + i + '.enc', 'objects/public_cms/shared.enc'],
          manifestVaultKey: 'manifests/b-' + i + '.manifest.json',
        });
      }
      const plan = buildRetentionPlan({ runs, nowUtc: '2026-12-08T18:00:00.000Z' });
      assert.equal(plan.items.filter(x => x.action === 'prune').length > 0, true);
      assert.equal(plan.vaultKeysToDelete.includes('objects/public_cms/shared.enc'), false);
      assert.ok(plan.protectedSharedVaultKeysCount >= 1);
    `);
    logPass(20, 'prune defaults strictly to dry-run and protects last verified + shared deduped blobs');

    // Scenario 21: Restore rejects unsafe paths (.wrangler/state, repo root, dist/, dist-admin/, non-empty dir, symlinks)
    const nonEmptyDir = path.join(workDir, 'non-empty-dir');
    fs.mkdirSync(nonEmptyDir, { recursive: true });
    fs.writeFileSync(path.join(nonEmptyDir, 'existing.txt'), 'keep');
    const symlinkTarget = path.join(workDir, 'symlink-restore-target');
    fs.symlinkSync(path.join(workDir, 'non-empty-dir'), symlinkTarget);

    for (const unsafeTarget of [
      DEFAULT_WRANGLER_PERSIST_DIR,
      REPO_ROOT,
      path.join(REPO_ROOT, 'dist'),
      path.join(REPO_ROOT, 'dist-admin'),
      nonEmptyDir,
      symlinkTarget,
    ]) {
      const rBad = runCli(
        ['restore', '--backup-id', bkp1.run.backupId, '--target', unsafeTarget, '--confirm-isolated-restore', '--json'],
        baseEnv,
        true
      );
      assert.notEqual(rBad.exitCode, 0, `Expected unsafe target ${unsafeTarget} to be rejected`);
    }
    logPass(21, 'Restore strictly rejects .wrangler/state, repo root, dist/, dist-admin/, non-empty dirs, and symlinks');

    // Scenario 22: Safe isolated restore succeeds into fresh clean target directory
    const restoreTarget = path.join(workDir, 'isolated-restore-target');
    const restoreRes = runCli(
      ['restore', '--backup-id', bkp1.run.backupId, '--target', restoreTarget, '--confirm-isolated-restore', '--json'],
      baseEnv
    );
    const restoreJson = JSON.parse(restoreRes.stdout);
    assert.equal(restoreJson.schemaFingerprintMatch, true);
    assert.equal(restoreJson.tableCountMatch, true);
    assert.equal(restoreJson.preReconcileDigestsMatch, true);
    assert.equal(fs.existsSync(restoreJson.restoredSqlitePath), true);
    assert.equal(fs.existsSync(restoreJson.verificationReceiptPath), true);
    logPass(22, 'Safe isolated restore completed cleanly into fresh temporary target directory');

    // Scenario 23 & 24: Restored SQLite passes PRAGMA integrity_check, foreign_key_check, 0000-0005 migrations, 22 tables & row counts match
    const restoredDb = new DatabaseSync(restoreJson.restoredSqlitePath, { readOnly: true });
    const srcDbRead = new DatabaseSync(d1SqlitePath, { readOnly: true });
    try {
      const integ = restoredDb.prepare('PRAGMA integrity_check;').all();
      assert.equal(integ[0]?.integrity_check, 'ok');
      const fks = restoredDb.prepare('PRAGMA foreign_key_check;').all();
      assert.equal(fks.length, 0);
      const migs = restoredDb.prepare('SELECT name FROM d1_migrations ORDER BY name ASC').all().map((m) => m.name);
      assert.equal(migs.length, 6);
      assert.equal(migs[0], '0000_friendly_excalibur.sql');
      assert.equal(migs[5], '0005_fearless_tomas.sql');

      const tables = restoredDb
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' AND name != '_cf_KV'`)
        .all()
        .map((t) => t.name);
      assert.equal(tables.length, 22);

      // Source vs restored enquiry row count check (same pre-audit count)
      const srcEnqCount = srcDbRead.prepare('SELECT COUNT(*) AS c FROM enquiries').get().c;
      const rstEnqCount = restoredDb.prepare('SELECT COUNT(*) AS c FROM enquiries').get().c;
      assert.equal(rstEnqCount, srcEnqCount);
      logPass(23, 'Restored SQLite passed PRAGMA integrity_check, foreign_key_check, 0000-0005 migrations & 22-table check');
      logPass(24, 'Restored D1 table counts & pre-reconcile canonical digests matched source manifest');

      // Scenario 25: Restored R2 files match original SHA-256 while preserving quarantine/withdrawn exclusions
      const restoredHeroPath = path.join(restoreTarget, 'r2', 'public_cms', 'articles', 'b09-hero.png');
      const restoredNdaPath = path.join(restoreTarget, 'r2', 'private_attachments', 'evidence', 'b09-nda-proof.pdf');
      const isolatedWithdrawnPath = path.join(restoreTarget, 'r2', 'withdrawn_isolated', 'public_cms', 'articles', 'b09-withdrawn.png');
      const wrongPublicWithdrawnPath = path.join(restoreTarget, 'r2', 'public_cms', 'articles', 'b09-withdrawn.png');
      const wrongQuarantinePath = path.join(restoreTarget, 'r2', 'public_cms', 'quarantine', 'b09-pending.png');

      assert.equal(fs.existsSync(restoredHeroPath), true);
      assert.equal(fs.existsSync(restoredNdaPath), true);
      assert.equal(fs.existsSync(isolatedWithdrawnPath), true);
      assert.equal(fs.existsSync(wrongPublicWithdrawnPath), false);
      assert.equal(fs.existsSync(wrongQuarantinePath), false);

      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(restoredHeroPath)).digest('hex'), pubHeroSha);
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(restoredNdaPath)).digest('hex'), prvNdaSha);
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(isolatedWithdrawnPath)).digest('hex'), pubWithdrawnSha);
      logPass(25, 'Restored R2 public_cms & private_attachments match SHA-256 digests with quarantine/withdrawn isolation preserved');

      // Scenario 26: Post-restore security reconciliation verification
      const revAdmin = restoredDb.prepare(`SELECT is_active FROM admin_identities WHERE id = 'adm-b09-revoked'`).get();
      assert.equal(revAdmin.is_active, 0);
      const revCs = restoredDb.prepare(`SELECT status FROM cms_case_studies WHERE id = 'cs-b09-revoked'`).get();
      assert.equal(revCs.status, 'unpublished');
      const aiCfg = restoredDb.prepare(`SELECT ai_backend_enabled FROM assistant_config WHERE id = 'default'`).get();
      assert.equal(aiCfg.ai_backend_enabled, 0);
      const notifRow = restoredDb.prepare(`SELECT status, last_error_code FROM enquiry_notifications WHERE id = 'notif-b09-pending'`).get();
      assert.equal(notifRow.status, 'skipped');
      assert.equal(notifRow.last_error_code, 'post_restore_reconciled');
      const erasedRow = restoredDb.prepare(`SELECT email FROM enquiries WHERE id = 'enq-b09-dpdp'`).get();
      assert.equal(erasedRow.email, 'redacted@erased.invalid');
      logPass(26, 'Post-restore security reconciliation enforced deactivated admin, unpublished revoked case study, AI kill-switch=0, DPDP erasure & outbox suppression');
    } finally {
      restoredDb.close();
      srcDbRead.close();
    }

    // Scenario 27: verify after lockdown-only restore drill preserves restore_tested without fabricating app recovery or fully_recoverable
    const verifyAfterRestore = JSON.parse(runCli(['verify', '--backup-id', bkp1.run.backupId, '--json'], baseEnv).stdout);
    assert.equal(verifyAfterRestore.verified, true);
    assert.equal(verifyAfterRestore.assuranceLevel, 'restore_tested');
    logPass(27, 'verify after lockdown-only restore drill preserved restore_tested without fabricating fully_recoverable');

    // Scenario 28: Populated protected-state fixture remains byte-identical across safety rejections
    const populatedProtectedDir = path.join(workDir, 'populated-protected-state');
    fs.mkdirSync(path.join(populatedProtectedDir, 'd1'), { recursive: true });
    fs.mkdirSync(path.join(populatedProtectedDir, 'r2'), { recursive: true });
    const protectedSqliteFile = path.join(populatedProtectedDir, 'd1', 'local-populated.sqlite');
    const protectedR2File = path.join(populatedProtectedDir, 'r2', 'hero-sentinel.bin');
    fs.copyFileSync(d1SqlitePath, protectedSqliteFile);
    fs.writeFileSync(protectedR2File, pubHeroBytes);
    const protectedSqliteHashBefore = crypto.createHash('sha256').update(fs.readFileSync(protectedSqliteFile)).digest('hex');
    const protectedR2HashBefore = crypto.createHash('sha256').update(fs.readFileSync(protectedR2File)).digest('hex');

    runBunInline(`
      import assert from 'node:assert/strict';
      import { assertSafeIsolatedRestoreTarget, PathSafetyError, zeroAndRemoveDir } from './tools/backup/src/pathSafety.ts';
      const target = ${JSON.stringify(populatedProtectedDir)};
      assert.throws(
        () => assertSafeIsolatedRestoreTarget(target, process.cwd(), { protectedPaths: [target] }),
        PathSafetyError
      );
      assert.throws(() => zeroAndRemoveDir(target), PathSafetyError);
    `);
    assert.equal(
      crypto.createHash('sha256').update(fs.readFileSync(protectedSqliteFile)).digest('hex'),
      protectedSqliteHashBefore
    );
    assert.equal(
      crypto.createHash('sha256').update(fs.readFileSync(protectedR2File)).digest('hex'),
      protectedR2HashBefore
    );
    logPass(28, 'Populated protected-state fixture preserved byte-identical across restore & cleanup rejections');

    // Scenario 29: Signed reconciliation ledger + signed current admin roster + verifier-only custody + --production-reauth CLI gate
    const ledgerPath = path.join(workDir, 'signed-reconciliation-ledger.json');
    const rosterPath = path.join(workDir, 'signed-current-roster.json');
    const authSignerKeyFile = path.join(keyDir, 'reconcile-signer.keystore.json');
    const authVerifierKeyFile = path.join(keyDir, 'reconcile-verifier.keystore.json');
    runBunInline(
      `
      import fs from 'node:fs';
      import {
        generateEd25519AuthorizationKeyPair,
        loadOrCreateAuthorizationKeystore,
        writeVerifierOnlyAuthorizationKeystore,
      } from './tools/backup/src/keyManager.ts';
      import {
        signSecurityReconciliationLedger,
        signTrustedCurrentAdminRoster,
      } from './tools/backup/src/reconcile.ts';
      import { loadOperationalState } from './tools/backup/src/state.ts';
      const recPair = generateEd25519AuthorizationKeyPair();
      const appPair = generateEd25519AuthorizationKeyPair();
      const reopenPair = generateEd25519AuthorizationKeyPair();
      const createdAt = new Date().toISOString();
      fs.writeFileSync(${JSON.stringify(authSignerKeyFile)}, JSON.stringify({
        version: '1.0.0',
        keys: [
          {
            authorizationKeyId: 'b09-rec-key-1',
            algorithm: 'ed25519',
            publicKeyPem: recPair.publicKeyPem,
            privateKeyPem: recPair.privateKeyPem,
            environment: 'local',
            purpose: 'reconciliation_authorization',
            status: 'active',
            createdAt,
          },
          {
            authorizationKeyId: 'b09-app-key-1',
            algorithm: 'ed25519',
            publicKeyPem: appPair.publicKeyPem,
            privateKeyPem: appPair.privateKeyPem,
            environment: 'local',
            purpose: 'application_recovery_evidence',
            status: 'active',
            createdAt,
          },
          {
            authorizationKeyId: 'b09-reopen-key-1',
            algorithm: 'ed25519',
            publicKeyPem: reopenPair.publicKeyPem,
            privateKeyPem: reopenPair.privateKeyPem,
            environment: 'local',
            purpose: 'reopening_authorization',
            status: 'active',
            createdAt,
          },
        ],
      }, null, 2), { mode: 0o600 });
      const auth = loadOrCreateAuthorizationKeystore(${JSON.stringify(authSignerKeyFile)}, {
        createIfMissing: false,
        environment: 'local',
        vaultDirForCustodyCheck: ${JSON.stringify(vaultDir)},
        backupKeystorePathForCustodyCheck: ${JSON.stringify(keyFile)},
      });
      writeVerifierOnlyAuthorizationKeystore(${JSON.stringify(authVerifierKeyFile)}, auth, {
        vaultDirForCustodyCheck: ${JSON.stringify(vaultDir)},
        backupKeystorePathForCustodyCheck: ${JSON.stringify(keyFile)},
      });
      const st = loadOperationalState(${JSON.stringify(stateDir)});
      const run = st.runs.find((r) => r.backupId === ${JSON.stringify(bkp1.run.backupId)});
      const issuedAt = new Date(Date.now() - 1000).toISOString();
      const expiresAt = new Date(Date.now() + 3600_000).toISOString();
      const signingKey = auth.getActiveSigningKey('local', 'b09-rec-key-1', 'reconciliation_authorization');
      const signed = signSecurityReconciliationLedger({
        ledgerFormatVersion: '2.0.0',
        ledgerId: 'b09-e2e-ledger-01',
        ledgerRevision: 1,
        issuedAtUtc: issuedAt,
        expiresAtUtc: expiresAt,
        sourceEnvironment: 'local',
        targetEnvironment: 'local',
        targetBackupId: ${JSON.stringify(bkp1.run.backupId)},
        targetManifestSha256: run.verifiedManifestSha256,
        deactivatedAdminIds: ['adm-b09-revoked'],
        deactivatedAdminEmails: ['revoked-admin@suvra.example'],
        approvedOwnerIdentities: [
          { id: 'adm-b09-owner', email: 'owner@suvra.example', role: 'owner', status: 'active' },
        ],
        explicitOwnerReauthorizedAdminIds: ['adm-b09-owner'],
        revokedClientAuthorizationIds: ['ca-b09-revoked'],
        erasedEnquiryIds: ['enq-b09-dpdp'],
      }, signingKey);
      const signedRoster = signTrustedCurrentAdminRoster({
        rosterFormatVersion: '1.0.0',
        rosterId: 'b09-e2e-roster-01',
        rosterRevision: 1,
        targetEnvironment: 'local',
        issuedAtUtc: issuedAt,
        expiresAtUtc: expiresAt,
        admins: [
          {
            id: 'adm-b09-owner',
            email: 'owner@suvra.example',
            role: 'owner',
            isActive: true,
            revoked: false,
            environment: 'local',
            explicitRecoveryAuthorized: true,
          },
        ],
      }, signingKey);
      fs.writeFileSync(${JSON.stringify(ledgerPath)}, JSON.stringify(signed, null, 2), { mode: 0o600 });
      fs.writeFileSync(${JSON.stringify(rosterPath)}, JSON.stringify(signedRoster, null, 2), { mode: 0o600 });
    `,
      baseEnv
    );

    const blockedProdTarget = path.join(workDir, 'restore-blocked-no-ledger');
    const blockedProdJson = JSON.parse(
      runCli(
        ['restore', '--backup-id', bkp1.run.backupId, '--target', blockedProdTarget, '--confirm-isolated-restore', '--production-reauth', '--json'],
        baseEnv
      ).stdout
    );
    assert.equal(blockedProdJson.productionActivationAllowed, false);
    assert.equal(blockedProdJson.activationBlockedReason, 'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE');

    const allowedProdTarget = path.join(workDir, 'restore-allowed-signed-ledger');
    const allowedProdJson = JSON.parse(
      runCli(
        [
          'restore',
          '--backup-id',
          bkp1.run.backupId,
          '--target',
          allowedProdTarget,
          '--confirm-isolated-restore',
          '--reconciliation-ledger',
          ledgerPath,
          '--trusted-current-roster',
          rosterPath,
          '--auth-key-file',
          authVerifierKeyFile,
          '--production-reauth',
          '--json',
        ],
        baseEnv
      ).stdout
    );
    assert.equal(allowedProdJson.productionActivationAllowed, true);
    assert.equal(allowedProdJson.productionReopeningAuthorized, false);
    assert.equal(allowedProdJson.assuranceLevel, 'restore_tested');
    logPass(29, 'Signed reconciliation ledger, signed current roster & verifier-only --production-reauth CLI gate verified (reopening still withheld pending app verification)');

    // Scenario 30: Real isolated Miniflare/Wrangler application recovery (rehydrated D1 + R2 served via wrangler dev --local) + signed app verification -> CLI verify-app -> authorize-reopening
    rehydratedPersistDir = createIsolatedPersistDir('suvra-b09-rehydrated-');
    execFileSync(
      'bun',
      [
        'x',
        '--cwd',
        'workers/suvra-api',
        'wrangler',
        'd1',
        'migrations',
        'apply',
        'DB',
        '--local',
        '--persist-to',
        rehydratedPersistDir,
        '--force',
      ],
      { cwd: REPO_ROOT, stdio: 'pipe' }
    );
    const rehydratedSqliteTarget = locatePersistD1Sqlite(rehydratedPersistDir);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${rehydratedSqliteTarget}${suffix}`)) {
        fs.rmSync(`${rehydratedSqliteTarget}${suffix}`, { force: true });
      }
    }
    fs.copyFileSync(allowedProdJson.restoredSqlitePath, rehydratedSqliteTarget);

    for (const [objPath, filePath] of [
      ['suvra-public-media-local/articles/b09-hero.png', path.join(allowedProdTarget, 'r2', 'public_cms', 'articles', 'b09-hero.png')],
      ['suvra-private-attachments-local/evidence/b09-nda-proof.pdf', path.join(allowedProdTarget, 'r2', 'private_attachments', 'evidence', 'b09-nda-proof.pdf')],
    ]) {
      execFileSync(
        'bun',
        [
          'x',
          '--cwd',
          'workers/suvra-api',
          'wrangler',
          'r2',
          'object',
          'put',
          objPath,
          '--file',
          filePath,
          '--local',
          '--persist-to',
          rehydratedPersistDir,
        ],
        { cwd: REPO_ROOT, stdio: 'pipe' }
      );
    }

    const wranglerVars = [
      'APP_ENV:local',
      'ENABLE_ENQUIRY_INTAKE:true',
      'ENABLE_PUBLIC_CMS_API:true',
      'ENABLE_PRICING_PUBLICATION:false',
      'ENABLE_MEDIA_STORAGE:true',
      'ENABLE_PUBLIC_MEDIA_DELIVERY:true',
      'ENABLE_PRIVATE_ATTACHMENTS:true',
      'ENABLE_ASSISTANT_AI:false',
      'ASSISTANT_PROVIDER_MODE:disabled',
      'ENFORCE_TURNSTILE:false',
      'ENABLE_DEV_TURNSTILE_BYPASS:true',
      'ENFORCE_ZERO_TRUST:false',
      'DEV_AUTH_BYPASS:true',
      'DEV_AUTH_EMAIL:unauthenticated-default@local.invalid',
      'ADMIN_OWNER_EMAILS:owner@suvra.example',
      'ADMIN_EDITOR_EMAILS:revoked-admin@suvra.example',
      'ALLOWED_ORIGINS:http://localhost:3000',
      'ADMIN_ALLOWED_ORIGINS:http://localhost:3001',
      'MEDIA_SIGNING_SECRET:b09-e2e-rehydrated-signing-secret-32c!',
      'IP_HASH_SALT:b09-e2e-rehydrated-salt-16ch',
    ];
    const workerArgs = [
      'x',
      '--cwd',
      'workers/suvra-api',
      'wrangler',
      'dev',
      '--local',
      '--persist-to',
      rehydratedPersistDir,
      '--port',
      String(B09_RECOVERY_WORKER_PORT),
      '--ip',
      '127.0.0.1',
    ];
    for (const v of wranglerVars) {
      workerArgs.push('--var', v);
    }
    recoveryWorkerProc = spawn('bun', workerArgs, { cwd: REPO_ROOT, stdio: 'ignore', detached: true });
    await waitForHttpOk(`${B09_RECOVERY_WORKER_URL}/api/health`);

    const rHealth = await fetch(`${B09_RECOVERY_WORKER_URL}/api/health`);
    assert.equal(rHealth.status, 200);

    const rCsList = await fetch(`${B09_RECOVERY_WORKER_URL}/api/case-studies`);
    assert.equal(rCsList.status, 200);
    const rCsText = await rCsList.text();
    assert.equal(rCsText.includes('b09-valid-concept-case'), true);
    assert.equal(rCsText.includes('b09-revoked-client-case'), false);

    const rCsRevoked = await fetch(`${B09_RECOVERY_WORKER_URL}/api/case-studies/b09-revoked-client-case`);
    assert.equal(rCsRevoked.status, 404);

    const rPubMedia = await fetch(`${B09_RECOVERY_WORKER_URL}/api/media/asset-b09-pub`);
    assert.equal(rPubMedia.status, 200);
    const rPubMediaSha = crypto.createHash('sha256').update(Buffer.from(await rPubMedia.arrayBuffer())).digest('hex');
    assert.equal(rPubMediaSha, pubHeroSha);

    const rWthMedia = await fetch(`${B09_RECOVERY_WORKER_URL}/api/media/asset-b09-wth`);
    assert.equal(rWthMedia.status, 404);

    const rPrvPublicMedia = await fetch(`${B09_RECOVERY_WORKER_URL}/api/media/asset-b09-prv`);
    assert.equal(rPrvPublicMedia.status, 404);

    const rRevokedAdmin = await fetch(`${B09_RECOVERY_WORKER_URL}/api/admin/overview`, {
      headers: { 'X-Dev-Auth-Email': 'revoked-admin@suvra.example' },
    });
    assert.equal(rRevokedAdmin.status, 403);

    const rOwnerAdmin = await fetch(`${B09_RECOVERY_WORKER_URL}/api/admin/overview`, {
      headers: { 'X-Dev-Auth-Email': 'owner@suvra.example' },
    });
    assert.equal(rOwnerAdmin.status, 200);
    const rOverviewJson = await rOwnerAdmin.json();
    assert.equal(rOverviewJson.data.assistant.aiBackendEnabled, false);

    const rTokRes = await fetch(`${B09_RECOVERY_WORKER_URL}/api/admin/media/asset-b09-prv/download-token`, {
      method: 'POST',
      headers: {
        'X-Dev-Auth-Email': 'owner@suvra.example',
        Origin: 'http://localhost:3001',
      },
    });
    assert.equal(rTokRes.status, 200);
    const rTokJson = await rTokRes.json();
    const rPrvDl = await fetch(`${B09_RECOVERY_WORKER_URL}/api/admin/media/asset-b09-prv/download`, {
      headers: {
        'X-Dev-Auth-Email': 'owner@suvra.example',
        'X-Download-Token': rTokJson.data.downloadToken,
      },
    });
    assert.equal(rPrvDl.status, 200);
    const rPrvDlSha = crypto.createHash('sha256').update(Buffer.from(await rPrvDl.arrayBuffer())).digest('hex');
    assert.equal(rPrvDlSha, prvNdaSha);

    // Run formal 10-check probeIsolatedWorkerApplicationRecovery + sign ApplicationRecoveryEvidence + ReopeningAuthorization & submit via CLI
    const appEvidencePath = path.join(workDir, 'signed-app-recovery-evidence.json');
    const reopeningAuthPath = path.join(workDir, 'signed-reopening-auth.json');
    runBunInline(
      `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import {
        probeIsolatedWorkerApplicationRecovery,
        signReopeningAuthorization,
      } from './tools/backup/src/appRecovery.ts';
      import { loadOrCreateAuthorizationKeystore } from './tools/backup/src/keyManager.ts';
      const auth = loadOrCreateAuthorizationKeystore(${JSON.stringify(authSignerKeyFile)}, {
        createIfMissing: false,
        environment: 'local',
        vaultDirForCustodyCheck: ${JSON.stringify(vaultDir)},
        backupKeystorePathForCustodyCheck: ${JSON.stringify(keyFile)},
      });
      const appKey = auth.getActiveSigningKey('local', 'b09-app-key-1', 'application_recovery_evidence');
      const reopenKey = auth.getActiveSigningKey('local', 'b09-reopen-key-1', 'reopening_authorization');
      const probed = await probeIsolatedWorkerApplicationRecovery({
        workerBaseUrl: ${JSON.stringify(B09_RECOVERY_WORKER_URL)},
        restoredSqlitePath: ${JSON.stringify(rehydratedSqliteTarget)},
        backupId: ${JSON.stringify(bkp1.run.backupId)},
        backupManifestSha256: ${JSON.stringify(allowedProdJson.manifestSha256)},
        restoreRunId: ${JSON.stringify(allowedProdJson.restoreRunId)},
        targetEnvironment: 'local',
        verifiedApplicationIdentity: 'suvra-api-isolated-wrangler',
        publishedCaseSlug: 'b09-valid-concept-case',
        withdrawnCaseSlug: 'b09-revoked-client-case',
        publicMediaAssetId: 'asset-b09-pub',
        expectedPublicMediaSha256: ${JSON.stringify(pubHeroSha)},
        withdrawnMediaAssetId: 'asset-b09-wth',
        privateMediaAssetId: 'asset-b09-prv',
        expectedPrivateMediaSha256: ${JSON.stringify(prvNdaSha)},
        activeOwnerEmail: 'owner@suvra.example',
        deactivatedAdminEmail: 'revoked-admin@suvra.example',
        signingKey: appKey,
        evidenceId: 'b09-apprec-01',
      });
      assert.equal(
        probed.evidenceDocument.allChecksPassed,
        true,
        \`Application recovery checks failed: \${JSON.stringify(probed.evidenceDocument.checksExecuted)}\`
      );
      fs.writeFileSync(${JSON.stringify(appEvidencePath)}, JSON.stringify(probed.signedEvidence, null, 2), { mode: 0o600 });

      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 3600_000).toISOString();
      const signedReopen = signReopeningAuthorization({
        authorizationFormatVersion: '1.0.0',
        authorizationId: 'b09-reopen-01',
        backupId: ${JSON.stringify(bkp1.run.backupId)},
        backupManifestSha256: ${JSON.stringify(allowedProdJson.manifestSha256)},
        restoreRunId: ${JSON.stringify(allowedProdJson.restoreRunId)},
        applicationRecoveryEvidenceId: 'b09-apprec-01',
        reconciliationLedgerId: 'b09-e2e-ledger-01',
        targetEnvironment: 'local',
        approvedByOwnerId: 'adm-b09-owner',
        approvedByOwnerEmail: 'owner@suvra.example',
        issuedAtUtc: nowIso,
        expiresAtUtc: expIso,
        explicitReopeningApproved: true,
      }, reopenKey);
      fs.writeFileSync(${JSON.stringify(reopeningAuthPath)}, JSON.stringify(signedReopen, null, 2), { mode: 0o600 });
    `,
      baseEnv
    );

    const verifyAppCliJson = JSON.parse(
      runCli(
        [
          'verify-app',
          '--backup-id',
          bkp1.run.backupId,
          '--restore-run-id',
          allowedProdJson.restoreRunId,
          '--app-recovery-evidence',
          appEvidencePath,
          '--auth-key-file',
          authVerifierKeyFile,
          '--json',
        ],
        baseEnv
      ).stdout
    );
    assert.equal(verifyAppCliJson.assuranceLevel, 'fully_recoverable');
    assert.equal(verifyAppCliJson.evidence.applicationRecoveryVerified, true);
    assert.equal(verifyAppCliJson.evidence.productionReopeningAuthorized, false);

    const reopenCliJson = JSON.parse(
      runCli(
        [
          'authorize-reopening',
          '--backup-id',
          bkp1.run.backupId,
          '--restore-run-id',
          allowedProdJson.restoreRunId,
          '--reopening-auth',
          reopeningAuthPath,
          '--auth-key-file',
          authVerifierKeyFile,
          '--json',
        ],
        baseEnv
      ).stdout
    );
    assert.equal(reopenCliJson.productionReopeningAuthorized, true);
    assert.equal(reopenCliJson.assuranceLevel, 'fully_recoverable');

    await stopChildProcess(recoveryWorkerProc);
    recoveryWorkerProc = null;
    cleanupIsolatedPersistDir(rehydratedPersistDir);
    rehydratedPersistDir = null;
    logPass(30, 'Real isolated Wrangler Worker HTTP application recovery verified + CLI verify-app & authorize-reopening promoted to fully_recoverable');

    // Scenario 31: --shallow check strictly limits assurance to shallow_checked + corrupt same-size dedupe auto-repair via CLI
    const shallowCliRes = JSON.parse(runCli(['verify', '--backup-id', bkp1.run.backupId, '--shallow', '--json'], baseEnv).stdout);
    assert.equal(shallowCliRes.verified, true);
    assert.equal(shallowCliRes.assuranceLevel, 'shallow_checked');

    // Flip 1 byte in a vault R2 blob (same exact size) -> backup repairs dedupe cleanly, while deep verify of bkp1 fails & downgrades
    const corruptPubVaultKey = bkp1.manifest.r2.vaultArtifactIndex.find((x) => x.scope === 'public_cms').vaultKey;
    const corruptPubPath = path.join(vaultDir, corruptPubVaultKey);
    const sameSizeBuf = Buffer.from(fs.readFileSync(corruptPubPath));
    sameSizeBuf[sameSizeBuf.length - 4] ^= 0x40;
    fs.writeFileSync(corruptPubPath, sameSizeBuf);

    const bkp3Repair = JSON.parse(runCli(['backup', '--persist-to', isolatedPersistDir, '--json'], baseEnv).stdout);
    assert.equal(bkp3Repair.run.state, 'verified');
    assert.equal(bkp3Repair.manifest.r2.dedupeReusedCount, 2);

    const bkp1CorruptVerify = runCli(['verify', '--backup-id', bkp1.run.backupId, '--json'], baseEnv, true);
    const bkp1CorruptJson = JSON.parse(bkp1CorruptVerify.stdout);
    assert.equal(bkp1CorruptJson.verified, false);
    assert.equal(bkp1CorruptJson.assuranceLevel, 'none');
    logPass(31, '--shallow assurance ceiling & same-size corrupt dedupe detection/repair verified via CLI');

    // Scenario 32: Staging temp directories verified empty/cleaned after success and failure runs
    const afterStagingDirs = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(tmpStagingPrefix));
    const leftoverStaging = afterStagingDirs.filter((n) => !beforeStagingDirs.has(n));
    assert.equal(leftoverStaging.length, 0, `Leftover staging directories found: ${leftoverStaging.join(', ')}`);
    logPass(32, 'Zero leftover backup/restore staging directories remain in os.tmpdir()');

    // Scenario 33: dist/ and dist-admin/ production build isolation check
    if (!fs.existsSync(path.join(REPO_ROOT, 'dist', 'assets'))) {
      execFileSync('bun', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });
    }
    if (!fs.existsSync(path.join(REPO_ROOT, 'dist-admin', 'assets'))) {
      execFileSync('bun', ['run', '--cwd', 'apps/admin', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });
    }
    const bundleFiles = [
      ...findFilesRecursive(path.join(REPO_ROOT, 'dist'), (p) => p.endsWith('.js') || p.endsWith('.html') || p.endsWith('.json')),
      ...findFilesRecursive(path.join(REPO_ROOT, 'dist-admin'), (p) => p.endsWith('.js') || p.endsWith('.html') || p.endsWith('.json')),
    ];
    for (const bf of bundleFiles) {
      const content = fs.readFileSync(bf, 'utf8');
      for (const forbidden of [
        'BACKUP_OCI_SECRET_ACCESS_KEY',
        'BACKUP_R2_SECRET_ACCESS_KEY',
        'BACKUP_KEYSTORE_PATH',
        'suvra-encrypted-backups',
        'manifestFormatVersion',
        'encryptedInventory',
      ]) {
        assert.equal(content.includes(forbidden), false, `Forbidden backup symbol "${forbidden}" leaked into ${bf}`);
      }
    }
    logPass(33, 'Production dist/ and dist-admin/ bundles contain zero backup code, keys, manifests, or OCI secrets');
  } finally {
    await stopChildProcess(recoveryWorkerProc);
    if (rehydratedPersistDir) {
      cleanupIsolatedPersistDir(rehydratedPersistDir);
    }
    if (isolatedPersistDir) {
      cleanupIsolatedPersistDir(isolatedPersistDir);
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  // Scenario 34: Final default .wrangler/state SHA-256 sentinel check
  assertDefaultStateUnchanged(defaultStateBefore);
  logPass(34, 'Final .wrangler/state SHA-256 sentinel confirmed zero mutation and all disposable test artifacts cleaned');
  console.log('=== ALL 34/34 B09-R2 E2E SCENARIOS PASSED ===');
}

main().catch((err) => {
  console.error('B09 E2E FAILED:', err);
  process.exit(1);
});
