import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { loadAndValidateBackupConfig } from '../src/config';
import { createInMemoryKeyManager, generateRandomAes256KeyBase64 } from '../src/keyManager';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import { createPrivateStagingDir, zeroAndRemoveDir } from '../src/pathSafety';
import { restoreBackupToIsolatedTarget } from '../src/restore';
import { verifyBackupArtifactSet } from '../src/verify';

function applyRepoMigrationsAndSyntheticState(sqlitePath: string) {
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
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      db.exec(sql);
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
    }

    const now = '2026-12-08T01:00:00.000Z';
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES (?, 'cloudflare_access', ?, 'https://suvra.cloudflareaccess.com', ?, ?, ?, ?, ?)`
    ).run('adm-owner', 'sub-owner', 'owner@suvra.example', 'owner', 1, now, now);
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES (?, 'cloudflare_access', ?, 'https://suvra.cloudflareaccess.com', ?, ?, ?, ?, ?)`
    ).run('adm-revoked', 'sub-revoked', 'revoked-editor@suvra.example', 'editor', 0, now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 1, 'Welcome to Suvra Technologies Assistant.', 'Quick Answers mode active.', ?)`
    ).run(now);

    db.prepare(
      `INSERT INTO enquiries (
        id, reference_code, source_channel, full_name, email, services_json, budget_range, timeline,
        lawful_basis, enquiry_notice_acknowledged, processing_consent, marketing_consent,
        privacy_notice_version, status, version, deletion_requested_at, legal_hold, created_at, updated_at
      ) VALUES (?, ?, 'start_project', ?, ?, '["web-platforms"]', 'INR 2L-5L', '1-2 months',
        'consent', 1, 1, 0, 'b04-local-test-v1', 'new', 1, ?, 0, ?, ?)`
    ).run('enq-dpdp-1', 'SUV-2026-DPDP01', 'Aarav Sharma', 'aarav@client.example', now, now, now);

    db.prepare(
      `INSERT INTO enquiry_notifications (id, enquiry_id, channel, status, dedupe_key, created_at, updated_at)
       VALUES (?, ?, 'email_founder', 'pending', ?, ?, ?)`
    ).run('notif-123456', 'enq-dpdp-1', 'dedupe-enq-dpdp-1', now, now);

    db.prepare(
      `INSERT INTO cms_case_studies (id, slug, status, project_classification, is_concept, version, current_revision_id, published_revision_id, published_at, created_by_actor, updated_by_actor, created_at, updated_at)
       VALUES ('cs-auth-1', 'revoked-client-case', 'published', 'authorized_client_project', 0, 1, 'csrev-1', 'csrev-1', ?, 'owner', 'owner', ?, ?)`
    ).run(now, now, now);

    db.prepare(
      `INSERT INTO client_authorizations (id, case_study_id, client_reference, authorization_scope, verification_status, revoked_at, revocation_reason, internal_evidence_ref, created_at, updated_at)
       VALUES ('ca-revoked-1', 'cs-auth-1', 'Client Ref ABC', 'Public architecture summary', 'revoked', ?, 'Client withdrew consent', 'signed-ref-9999', ?, ?)`
    ).run(now, now, now);

    db.prepare(
      `INSERT INTO cms_case_study_revisions (
        id, case_study_id, revision_number, title, category, display_label, summary, challenge, approach,
        implementation_json, intended_outcomes_json, stack_json, client_authorization_id,
        seo_title, seo_description, canonical_path, review_status, change_summary, content_hash,
        created_by_actor, approved_by_actor, approved_at, created_at, updated_at
      ) VALUES (
        'csrev-1', 'cs-auth-1', 1, 'Revoked Client Case Study', 'Web Platforms', 'Authorized Client Project',
        'Summary of client platform architecture.', 'Challenge detail text here.', 'Approach detail text here.',
        '["Edge API"]', '["Improved latency"]', '["TypeScript"]', 'ca-revoked-1',
        'Revoked Client Case', 'SEO description for client case.', '/case-studies/revoked-client-case',
        'approved', 'Initial rev', ?, 'owner', 'owner', ?, ?, ?
      )`
    ).run('a'.repeat(64), now, now, now);

    db.prepare(
      `INSERT INTO idempotency_keys (id, scoped_key, idempotency_key, operation, scope_hash, request_fingerprint, status, reserved_at, expires_at)
       VALUES ('idem-1', 'POST:/api/enquiries:iphash:key123456', 'key123456', 'enquiry_submit', 'ip:abc123', ?, 'in_progress', ?, ?)`
    ).run('b'.repeat(64), now, now);
  } finally {
    db.close();
  }
}

describe('Local D1 SQLite + R2 Integration, Dedupe, Interruption & Safe Restore', () => {
  test('executes full backup, dedupe second run, interrupted staging cleanup, tamper reject, and safe reconciled restore', async () => {
    const tmp = createPrivateStagingDir('suvra-b09-integ-');
    try {
      const dbPath = path.join(tmp, 'source-d1.sqlite');
      const r2FixtureDir = path.join(tmp, 'source-r2');
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const restoreTarget = path.join(tmp, 'isolated-restore');

      applyRepoMigrationsAndSyntheticState(dbPath);

      const pubImgBytes = Buffer.from('PNG_FAKE_PUBLIC_BYTES_12345');
      const prvPdfBytes = Buffer.from('%PDF-1.4 PRIVATE_CLIENT_EVIDENCE');
      const withdrawnBytes = Buffer.from('WITHDRAWN_IMAGE_BYTES');
      const quarantinedBytes = Buffer.from('QUARANTINED_MALWARE_CHECK_BYTES');

      const pubSha = crypto.createHash('sha256').update(pubImgBytes).digest('hex');
      const prvSha = crypto.createHash('sha256').update(prvPdfBytes).digest('hex');
      const wthSha = crypto.createHash('sha256').update(withdrawnBytes).digest('hex');

      fs.mkdirSync(path.join(r2FixtureDir, 'public_cms', 'articles'), { recursive: true });
      fs.mkdirSync(path.join(r2FixtureDir, 'public_cms', 'quarantine'), { recursive: true });
      fs.mkdirSync(path.join(r2FixtureDir, 'private_attachments', 'evidence'), { recursive: true });

      fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'articles', 'hero.png'), pubImgBytes);
      fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'articles', 'withdrawn.png'), withdrawnBytes);
      fs.writeFileSync(path.join(r2FixtureDir, 'public_cms', 'quarantine', 'pending.png'), quarantinedBytes);
      fs.writeFileSync(path.join(r2FixtureDir, 'private_attachments', 'evidence', 'nda-proof.pdf'), prvPdfBytes);

      const db = new DatabaseSync(dbPath);
      const now = '2026-12-08T01:00:00.000Z';
      db.prepare(
        `INSERT INTO media_assets (id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized, declared_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status, screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at)
         VALUES (?, ?, ?, 'standard', ?, ?, ?, ?, ?, ?, ?, ?, 'passed', 'passed_synthetic_local', ?, ?, 'owner', ?, ?)`
      ).run('asset-pub', 'public_cms', 'cms_article_cover', 'articles/hero.png', null, 'hero.png', 'image/png', 'png', pubImgBytes.length, pubSha, 'approved', 'owner', now, now, now);
      db.prepare(
        `INSERT INTO media_assets (id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized, declared_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status, screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at)
         VALUES (?, ?, ?, 'standard', ?, ?, ?, ?, ?, ?, ?, ?, 'passed', 'passed_synthetic_local', ?, ?, 'owner', ?, ?)`
      ).run('asset-wth', 'public_cms', 'cms_article_cover', 'articles/withdrawn.png', null, 'withdrawn.png', 'image/png', 'png', withdrawnBytes.length, wthSha, 'withdrawn', 'owner', now, now, now);
      db.prepare(
        `INSERT INTO media_assets (id, bucket_scope, category, storage_tier, object_key, quarantine_key, original_filename_sanitized, declared_mime_type, file_extension, byte_size, sha256, lifecycle_status, validation_status, screening_status, approved_by_actor, approved_at, created_by_actor, created_at, updated_at)
         VALUES (?, ?, ?, 'standard', ?, ?, ?, ?, ?, ?, ?, ?, 'passed', 'passed_synthetic_local', ?, ?, 'owner', ?, ?)`
      ).run('asset-prv', 'private_attachments', 'client_authorization_evidence', 'evidence/nda-proof.pdf', null, 'nda-proof.pdf', 'application/pdf', 'pdf', prvPdfBytes.length, prvSha, 'approved', 'owner', now, now, now);
      db.close();

      const km = createInMemoryKeyManager([
        {
          keyId: 'suvra-backup-key-v1',
          keyBase64: generateRandomAes256KeyBase64(),
          status: 'active',
          createdAt: now,
        },
      ]);
      const logger = createSanitizedLogger({ quiet: true });
      const config = loadAndValidateBackupConfig({
        BACKUP_MODE: 'local',
        BACKUP_STORAGE_PROVIDER: 'local',
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
        BACKUP_STATE_DIR: stateDir,
        BACKUP_ENCRYPTION_KEY_ID: 'suvra-backup-key-v1',
      });

      const out1 = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T01:10:00.000Z',
      });
      assert.equal(out1.run.state, 'verified');
      assert.equal(out1.run.assuranceLevel, 'integrity_verified');
      assert.equal(out1.manifest?.d1.actualTableCount, 22);
      assert.equal(out1.manifest?.r2.excludedQuarantinedCount, 1);
      assert.equal(out1.manifest?.r2.consistencyStatus, 'consistent');

      const manifestRaw = fs.readFileSync(path.join(vaultDir, out1.run.manifestVaultKey!), 'utf8');
      assert.equal(manifestRaw.includes('nda-proof.pdf'), false);
      assert.equal(manifestRaw.includes('aarav@client.example'), false);

      const out2 = await runBackupPipeline({
        config,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2FixtureDir,
        nowIso: '2026-12-08T01:20:00.000Z',
      });
      assert.equal(out2.run.state, 'verified');
      assert.equal(out2.manifest?.r2.dedupeReusedCount, 3);
      assert.ok(out2.run.reusedCiphertextBytes > 0);

      await assert.rejects(
        () =>
          runBackupPipeline({
            config,
            keyManager: km,
            logger,
            d1SqlitePath: dbPath,
            fixtureR2Dir: r2FixtureDir,
            nowIso: '2026-12-08T01:30:00.000Z',
            simulateInterruptAfterStage: 'encrypted',
          }),
        /SIMULATED_INTERRUPTION_AFTER_ENCRYPTED/
      );

      const verify1 = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: out1.run.backupId,
        deep: true,
      });
      assert.equal(verify1.verified, true);

      const restoreRes = await restoreBackupToIsolatedTarget({
        config,
        keyManager: km,
        logger,
        backupId: out1.run.backupId,
        targetDir: restoreTarget,
        confirmIsolatedRestore: true,
      });

      assert.equal(restoreRes.schemaFingerprintMatch, true);
      assert.equal(restoreRes.tableCountMatch, true);
      assert.equal(restoreRes.preReconcileDigestsMatch, true);
      assert.equal(restoreRes.restoredPublicCmsFiles, 1);
      assert.equal(restoreRes.isolatedWithdrawnFiles, 1);
      assert.equal(restoreRes.restoredPrivateFiles, 1);
      assert.equal(fs.existsSync(path.join(restoreTarget, 'r2', 'public_cms', 'articles', 'hero.png')), true);
      assert.equal(fs.existsSync(path.join(restoreTarget, 'r2', 'public_cms', 'articles', 'withdrawn.png')), false);
      assert.equal(fs.existsSync(path.join(restoreTarget, 'r2', 'public_cms', 'quarantine', 'pending.png')), false);

      const restoredDb = new DatabaseSync(restoreRes.restoredSqlitePath, { readOnly: true });
      const aiRow = restoredDb.prepare("SELECT ai_backend_enabled FROM assistant_config WHERE id='default'").get() as {
        ai_backend_enabled: number;
      };
      assert.equal(aiRow.ai_backend_enabled, 0);

      const revokedAdmin = restoredDb.prepare("SELECT is_active FROM admin_identities WHERE id='adm-revoked'").get() as {
        is_active: number;
      };
      assert.equal(revokedAdmin.is_active, 0);

      const csRow = restoredDb.prepare("SELECT status FROM cms_case_studies WHERE id='cs-auth-1'").get() as {
        status: string;
      };
      assert.equal(csRow.status, 'unpublished');

      const notifRow = restoredDb.prepare("SELECT status, last_error_code FROM enquiry_notifications WHERE id='notif-123456'").get() as {
        status: string;
        last_error_code: string;
      };
      assert.equal(notifRow.status, 'skipped');
      assert.equal(notifRow.last_error_code, 'post_restore_reconciled');

      const erasedEnq = restoredDb.prepare("SELECT email, full_name FROM enquiries WHERE id='enq-dpdp-1'").get() as {
        email: string;
        full_name: string;
      };
      assert.equal(erasedEnq.email, 'redacted@erased.invalid');
      assert.equal(erasedEnq.full_name, 'REDACTED');
      restoredDb.close();

      assert.equal(restoreRes.assuranceLevel, 'restore_tested');
      assert.equal(restoreRes.evidence.securityLockdownApplied, true);
      assert.equal(restoreRes.evidence.reconciliationApplied, false);
      assert.equal(restoreRes.evidence.applicationRecoveryVerified, false);
      assert.equal(restoreRes.productionReopeningAuthorized, false);

      const verifyAfter = await verifyBackupArtifactSet({
        config,
        keyManager: km,
        logger,
        backupId: out1.run.backupId,
        deep: true,
      });
      assert.equal(verifyAfter.assuranceLevel, 'restore_tested');
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });
});
