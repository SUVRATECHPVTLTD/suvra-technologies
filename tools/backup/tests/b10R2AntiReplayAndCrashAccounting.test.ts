import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { loadAndValidateBackupConfig } from '../src/config';
import {
  createInMemoryKeyManager,
  generateEd25519AuthorizationKeyPair,
  loadOrCreateAuthorizationKeystore,
  loadOrCreateFileKeyManager,
  writeVerifierOnlyAuthorizationKeystore,
  type AuthorizationKeystoreSchema,
} from '../src/keyManager';
import { BackupLockError } from '../src/locking';
import { createSanitizedLogger } from '../src/logger';
import { runBackupPipeline } from '../src/orchestrator';
import {
  createPrivateStagingDir,
  zeroAndRemoveDir,
} from '../src/pathSafety';
import {
  signSecurityReconciliationLedger,
  signTrustedCurrentAdminRoster,
} from '../src/reconcile';
import { restoreBackupToIsolatedTarget } from '../src/restore';
import { executeRetentionPrune } from '../src/retention';
import {
  getAntiReplayFilePath,
  getProviderMonthlyRequestsUsed,
  getStateFilePath,
  loadOperationalState,
  OperationalStateError,
  SINGLE_HOST_ANTI_REPLAY_LIMITATION,
} from '../src/state';
import { verifyBackupArtifactSet } from '../src/verify';

const REPO_MIGRATIONS_DIR = path.resolve(process.cwd(), 'workers/suvra-api/migrations');

function createSeededFixture(root: string): {
  dbPath: string;
  r2Dir: string;
  nowUtc: string;
} {
  const dbPath = path.join(root, 'source.sqlite');
  const r2Dir = path.join(root, 'r2');
  fs.mkdirSync(path.join(r2Dir, 'public_cms', 'site'), { recursive: true });
  fs.mkdirSync(path.join(r2Dir, 'private_attachments', 'enq'), { recursive: true });

  const now = '2026-12-10T06:00:00.000Z';
  const pubData = Buffer.from('public-banner-b10r2-test');
  const prvData = Buffer.from('private-brief-b10r2-test');
  fs.writeFileSync(path.join(r2Dir, 'public_cms', 'site', 'banner.webp'), pubData);
  fs.writeFileSync(path.join(r2Dir, 'private_attachments', 'enq', 'brief.pdf'), prvData);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(
      `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);`
    );
    for (const fname of fs
      .readdirSync(REPO_MIGRATIONS_DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort((a, b) => a.localeCompare(b))) {
      db.exec(fs.readFileSync(path.join(REPO_MIGRATIONS_DIR, fname), 'utf8'));
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(fname);
    }
    db.prepare(
      `INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
       VALUES (?, 'cloudflare_access', 'sub-own1', 'https://suvra.cloudflareaccess.com', ?, 'owner', 1, ?, ?)`
    ).run('adm-owner-1', 'owner@suvra.test', now, now);

    db.prepare(
      `INSERT INTO assistant_config (id, enabled, ai_backend_enabled, welcome_message, fallback_message, updated_at)
       VALUES ('default', 1, 0, 'Welcome to Suvra Technologies.', 'Quick Answers active.', ?)`
    ).run(now);
  } finally {
    db.close();
  }

  return { dbPath, r2Dir, nowUtc: now };
}

function buildSqlDump(): string {
  const migFiles = fs
    .readdirSync(REPO_MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort((a, b) => a.localeCompare(b));
  const migSql = migFiles.map((f) => fs.readFileSync(path.join(REPO_MIGRATIONS_DIR, f), 'utf8')).join('\n');
  const migInserts = migFiles
    .map((f) => `INSERT INTO d1_migrations (name) VALUES ('${f}');`)
    .join('\n');
  const now = '2026-12-31T23:59:50.000Z';
  return `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
${migSql}
${migInserts}
INSERT INTO admin_identities (id, provider, provider_subject, issuer, verified_email, role, is_active, created_at, updated_at)
VALUES ('adm-owner-1', 'cloudflare_access', 'sub-own1', 'https://suvra.cloudflareaccess.com', 'owner@suvra.test', 'owner', 1, '${now}', '${now}');
`;
}

describe('B10-R2.4 & B10-R2.5 — Durable Anti-Replay & Crash-Safe Pre-Dispatch Request Accounting', () => {
  test('[B10-R2.4] Commits ledger consumption durably before receipt, blocks crash/subprocess replay & concurrent consumption, and fails closed on corrupt/reset/rolled-back anti-replay state', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-ar-');
    try {
      const { dbPath, r2Dir } = createSeededFixture(tmp);
      const vaultDir = path.join(tmp, 'vault');
      const stateDir = path.join(tmp, 'state');
      const cfg = loadAndValidateBackupConfig({
        BACKUP_MODE: 'local',
        BACKUP_STORAGE_PROVIDER: 'local',
        BACKUP_STATE_DIR: stateDir,
        BACKUP_LOCAL_VAULT_DIR: vaultDir,
      });
      const km = createInMemoryKeyManager();
      const logger = createSanitizedLogger({ quiet: true });
      const now = '2026-12-10T06:30:00.000Z';

      const bkp = await runBackupPipeline({
        config: cfg,
        keyManager: km,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2Dir,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowIso: now,
      });
      assert.equal(bkp.run.state, 'verified');
      const manifestSha = bkp.run.verifiedManifestSha256!;

      const authDir = path.join(tmp, 'auth');
      fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
      const authKs = path.join(authDir, 'auth-signer.json');
      const authVerifierKs = path.join(authDir, 'auth-verifier.json');
      const prodPair = generateEd25519AuthorizationKeyPair();
      const syntheticProdKeystore: AuthorizationKeystoreSchema = {
        version: '1.0.0',
        keys: [
          {
            authorizationKeyId: 'suvra-auth-production-v1',
            algorithm: 'ed25519',
            publicKeyPem: prodPair.publicKeyPem,
            privateKeyPem: prodPair.privateKeyPem,
            environment: 'production',
            purpose: 'reconciliation_authorization',
            status: 'active',
            createdAt: now,
          },
        ],
      };
      fs.writeFileSync(authKs, JSON.stringify(syntheticProdKeystore, null, 2), { mode: 0o600 });
      const signer = loadOrCreateAuthorizationKeystore(authKs, {
        createIfMissing: false,
        environment: 'production',
        algorithm: 'ed25519',
        mode: 'sign-and-verify',
        backupKeyManagerForCustodyCheck: km,
      });
      writeVerifierOnlyAuthorizationKeystore(authVerifierKs, signer);
      const authKey = signer.getActiveSigningKey('production');
      const expires = '2026-12-10T18:00:00.000Z';

      const signedRoster1 = signTrustedCurrentAdminRoster(
        {
          rosterFormatVersion: '1.0.0',
          rosterId: 'roster-ar-1',
          rosterRevision: 1,
          targetEnvironment: 'production',
          issuedAtUtc: now,
          expiresAtUtc: expires,
          admins: [
            {
              id: 'adm-owner-1',
              email: 'owner@suvra.test',
              role: 'owner',
              isActive: true,
              revoked: false,
              environment: 'production',
              explicitRecoveryAuthorized: true,
            },
          ],
        },
        authKey
      );

      const signedLedger1 = signSecurityReconciliationLedger(
        {
          ledgerFormatVersion: '2.0.0',
          ledgerId: 'ledger-ar-crash-1',
          ledgerRevision: 1,
          issuedAtUtc: now,
          expiresAtUtc: expires,
          sourceEnvironment: 'local',
          targetEnvironment: 'production',
          targetBackupId: bkp.run.backupId,
          targetManifestSha256: manifestSha,
          deactivatedAdminIds: [],
          deactivatedAdminEmails: [],
          approvedOwnerIdentities: [
            { id: 'adm-owner-1', email: 'owner@suvra.test', role: 'owner', status: 'active' },
          ],
          explicitOwnerReauthorizedAdminIds: ['adm-owner-1'],
          revokedClientAuthorizationIds: [],
          erasedEnquiryIds: [],
        },
        authKey
      );

      // 1. Crash after durable ledger commit and BEFORE verification receipt issuance
      const crashTarget = path.join(tmp, 'restore-crash-before-receipt');
      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config: cfg,
            keyManager: km,
            logger,
            backupId: bkp.run.backupId,
            targetDir: crashTarget,
            confirmIsolatedRestore: true,
            reconcile: true,
            reconciliationLedger: signedLedger1,
            signedCurrentAdminRoster: signedRoster1,
            authorizationAuthority: signer,
            expectedSourceEnvironment: 'local',
            targetEnvironment: 'production',
            productionReauth: true,
            repoRoot: tmp,
            repoMigrationsDir: REPO_MIGRATIONS_DIR,
            nowUtc: now,
            simulateCrashAfterLedgerCommitBeforeReceipt: true,
          }),
        (err: Error) => (err as { code?: string }).code === 'SIMULATED_CRASH_AFTER_LEDGER_COMMIT'
      );

      // Receipt MUST NOT exist while anti-replay state MUST already record ledger-ar-crash-1
      assert.equal(fs.existsSync(path.join(crashTarget, 'restore-verification.json')), false);
      assert.equal(fs.existsSync(path.join(crashTarget, '.restore-in-progress.json')), true);
      const stateAfterCrash = loadOperationalState(stateDir, { failOnCorrupt: true });
      assert.equal(
        Boolean(stateAfterCrash.reconciliationSecurity?.consumedProductionLedgerIds['ledger-ar-crash-1']),
        true
      );
      assert.equal(stateAfterCrash.reconciliationSecurity?.highestAcceptedRevisionByEnv.production, 1);

      const journalRaw = JSON.parse(fs.readFileSync(getAntiReplayFilePath(stateDir), 'utf8')) as {
        authorityScope: string;
        limitationNotice: string;
      };
      assert.equal(journalRaw.authorityScope, 'single_host_local');
      assert.equal(journalRaw.limitationNotice, SINGLE_HOST_ANTI_REPLAY_LIMITATION);

      // 2. Real subprocess abrupt termination before receipt must NOT allow replay
      const bkpKsPath = path.join(authDir, 'backup-master.json');
      const bkpFileKm = loadOrCreateFileKeyManager(bkpKsPath, {
        createIfMissing: true,
        activeKeyId: 'suvra-backup-key-v1',
      });
      const bkp2 = await runBackupPipeline({
        config: cfg,
        keyManager: bkpFileKm,
        logger,
        d1SqlitePath: dbPath,
        fixtureR2Dir: r2Dir,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowIso: '2026-12-10T06:31:00.000Z',
      });
      const manifestSha2 = bkp2.run.verifiedManifestSha256!;
      const signedLedgerSub = signSecurityReconciliationLedger(
        {
          ...signedLedger1.ledger,
          ledgerId: 'ledger-ar-subproc-2',
          ledgerRevision: 2,
          targetBackupId: bkp2.run.backupId,
          targetManifestSha256: manifestSha2,
        },
        authKey
      );
      const subTarget = path.join(tmp, 'restore-subproc');
      const runnerScript = path.join(tmp, 'run-subproc-restore.mts');
      const ledgerPath = path.join(tmp, 'ledger-sub.json');
      const rosterPath = path.join(tmp, 'roster-sub.json');
      fs.writeFileSync(ledgerPath, JSON.stringify(signedLedgerSub));
      fs.writeFileSync(rosterPath, JSON.stringify(signedRoster1));
      fs.writeFileSync(
        runnerScript,
        `import fs from 'node:fs';
import { loadAndValidateBackupConfig } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/config.ts'))};
import { loadOrCreateFileKeyManager, loadOrCreateAuthorizationKeystore } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/keyManager.ts'))};
import { createSanitizedLogger } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/logger.ts'))};
import { restoreBackupToIsolatedTarget } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/restore.ts'))};
const cfg = loadAndValidateBackupConfig({ BACKUP_MODE: 'local', BACKUP_STORAGE_PROVIDER: 'local', BACKUP_STATE_DIR: ${JSON.stringify(stateDir)}, BACKUP_LOCAL_VAULT_DIR: ${JSON.stringify(vaultDir)} });
const km = loadOrCreateFileKeyManager(${JSON.stringify(bkpKsPath)}, { createIfMissing: false });
const auth = loadOrCreateAuthorizationKeystore(${JSON.stringify(authVerifierKs)}, { createIfMissing: false, environment: 'production', algorithm: 'ed25519', mode: 'verify-only', backupKeyManagerForCustodyCheck: km });
try {
  await restoreBackupToIsolatedTarget({
    config: cfg,
    keyManager: km,
    logger: createSanitizedLogger({ quiet: true }),
    backupId: ${JSON.stringify(bkp2.run.backupId)},
    targetDir: ${JSON.stringify(subTarget)},
    confirmIsolatedRestore: true,
    reconcile: true,
    reconciliationLedger: JSON.parse(fs.readFileSync(${JSON.stringify(ledgerPath)}, 'utf8')),
    signedCurrentAdminRoster: JSON.parse(fs.readFileSync(${JSON.stringify(rosterPath)}, 'utf8')),
    authorizationAuthority: auth,
    expectedSourceEnvironment: 'local',
    targetEnvironment: 'production',
    productionReauth: true,
    repoRoot: ${JSON.stringify(tmp)},
    repoMigrationsDir: ${JSON.stringify(REPO_MIGRATIONS_DIR)},
    nowUtc: ${JSON.stringify(now)},
    simulateCrashAfterLedgerCommitBeforeReceipt: true,
  });
} catch (e) {
  if ((e as { code?: string }).code === 'SIMULATED_CRASH_AFTER_LEDGER_COMMIT') {
    process.kill(process.pid, 'SIGKILL');
  }
  throw e;
}`
      );
      const subRes = spawnSync(process.execPath, ['--import', 'tsx', runnerScript], { encoding: 'utf8' });
      assert.equal(subRes.signal, 'SIGKILL');
      assert.equal(fs.existsSync(path.join(subTarget, 'restore-verification.json')), false);

      // Replay of ledger-ar-subproc-2 after SIGKILL MUST FAIL with LEDGER_REPLAY_DETECTED
      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config: cfg,
            keyManager: bkpFileKm,
            logger,
            backupId: bkp2.run.backupId,
            targetDir: path.join(tmp, 'restore-replay-after-sigkill'),
            confirmIsolatedRestore: true,
            reconcile: true,
            reconciliationLedger: signedLedgerSub,
            signedCurrentAdminRoster: signedRoster1,
            authorizationAuthority: signer,
            expectedSourceEnvironment: 'local',
            targetEnvironment: 'production',
            productionReauth: true,
            repoRoot: tmp,
            repoMigrationsDir: REPO_MIGRATIONS_DIR,
            nowUtc: now,
          }),
        (err: Error) => (err as { code?: string }).code === 'LEDGER_REPLAY_DETECTED'
      );

      // 3. Concurrent restores with identical fresh ledger rev 3: ONLY ONE succeeds, OTHER rejected via exclusive lock
      const signedLedgerConc = signSecurityReconciliationLedger(
        {
          ...signedLedger1.ledger,
          ledgerId: 'ledger-ar-conc-3',
          ledgerRevision: 3,
          targetBackupId: bkp2.run.backupId,
          targetManifestSha256: manifestSha2,
        },
        authKey
      );
      const [concA, concB] = await Promise.allSettled([
        restoreBackupToIsolatedTarget({
          config: cfg,
          keyManager: bkpFileKm,
          logger,
          backupId: bkp2.run.backupId,
          targetDir: path.join(tmp, 'restore-conc-a'),
          confirmIsolatedRestore: true,
          reconcile: true,
          reconciliationLedger: signedLedgerConc,
          signedCurrentAdminRoster: signedRoster1,
          authorizationAuthority: signer,
          expectedSourceEnvironment: 'local',
          targetEnvironment: 'production',
          productionReauth: true,
          repoRoot: tmp,
          repoMigrationsDir: REPO_MIGRATIONS_DIR,
          nowUtc: now,
        }),
        restoreBackupToIsolatedTarget({
          config: cfg,
          keyManager: bkpFileKm,
          logger,
          backupId: bkp2.run.backupId,
          targetDir: path.join(tmp, 'restore-conc-b'),
          confirmIsolatedRestore: true,
          reconcile: true,
          reconciliationLedger: signedLedgerConc,
          signedCurrentAdminRoster: signedRoster1,
          authorizationAuthority: signer,
          expectedSourceEnvironment: 'local',
          targetEnvironment: 'production',
          productionReauth: true,
          repoRoot: tmp,
          repoMigrationsDir: REPO_MIGRATIONS_DIR,
          nowUtc: now,
        }),
      ]);
      const fulfilled = [concA, concB].filter((r) => r.status === 'fulfilled');
      const rejected = [concA, concB].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0]!.reason instanceof BackupLockError, true);
      assert.equal((rejected[0]!.reason as BackupLockError).code, 'LOCK_HELD');
      assert.equal(fulfilled[0]!.value.productionActivationAllowed, true);

      // 4. Tamper/corrupt/reset/rollback anti-replay state detection (backup original files to test each case cleanly)
      const stateFile = getStateFilePath(stateDir);
      const journalFile = getAntiReplayFilePath(stateDir);
      const origStateRaw = fs.readFileSync(stateFile, 'utf8');
      const origJournalRaw = fs.readFileSync(journalFile, 'utf8');

      // 4a. Delete anti-replay journal while backup-state.json exists -> ANTI_REPLAY_STATE_RESET_DETECTED
      fs.unlinkSync(journalFile);
      assert.throws(
        () => loadOperationalState(stateDir, { failOnCorrupt: true }),
        (err: Error) => err instanceof OperationalStateError && err.code === 'ANTI_REPLAY_STATE_RESET_DETECTED'
      );
      await assert.rejects(
        () =>
          restoreBackupToIsolatedTarget({
            config: cfg,
            keyManager: bkpFileKm,
            logger,
            backupId: bkp2.run.backupId,
            targetDir: path.join(tmp, 'restore-missing-journal'),
            confirmIsolatedRestore: true,
            reconcile: true,
            reconciliationLedger: signSecurityReconciliationLedger(
              { ...signedLedgerConc.ledger, ledgerId: 'ledger-ar-4', ledgerRevision: 4 },
              authKey
            ),
            signedCurrentAdminRoster: signedRoster1,
            authorizationAuthority: signer,
            expectedSourceEnvironment: 'local',
            targetEnvironment: 'production',
            productionReauth: true,
            repoRoot: tmp,
            repoMigrationsDir: REPO_MIGRATIONS_DIR,
            nowUtc: now,
          }),
        (err: Error) => (err as { code?: string }).code === 'ANTI_REPLAY_STATE_RESET_DETECTED'
      );

      // 4b. Corrupt digest in anti-replay journal -> ANTI_REPLAY_STATE_CORRUPT
      fs.writeFileSync(
        journalFile,
        origJournalRaw.replace('"stateDigestSha256": "', '"stateDigestSha256": "dead')
      );
      assert.throws(
        () => loadOperationalState(stateDir, { failOnCorrupt: true }),
        (err: Error) => err instanceof OperationalStateError && err.code === 'ANTI_REPLAY_STATE_CORRUPT'
      );

      // 4c. Rolled-back backup-state.json (revision lowered from 3 back to 1) while journal has 3 -> ANTI_REPLAY_STATE_ROLLED_BACK
      fs.writeFileSync(journalFile, origJournalRaw);
      const rolledBackState = JSON.parse(origStateRaw) as Record<string, unknown>;
      (rolledBackState.reconciliationSecurity as Record<string, unknown>).highestAcceptedRevisionByEnv = {
        production: 1,
      };
      fs.writeFileSync(stateFile, JSON.stringify(rolledBackState, null, 2));
      assert.throws(
        () => loadOperationalState(stateDir, { failOnCorrupt: true }),
        (err: Error) => err instanceof OperationalStateError && err.code === 'ANTI_REPLAY_STATE_ROLLED_BACK'
      );

      // 4d. Deleted backup-state.json while journal still exists -> ANTI_REPLAY_STATE_RESET_DETECTED
      fs.unlinkSync(stateFile);
      assert.throws(
        () => loadOperationalState(stateDir, { failOnCorrupt: true }),
        (err: Error) => err instanceof OperationalStateError && err.code === 'ANTI_REPLAY_STATE_RESET_DETECTED'
      );

      // 4e. Even if attacker wipes BOTH files completely clean, fresh state NEVER silently authorizes production!
      fs.unlinkSync(journalFile);
      const wipedRes = await restoreBackupToIsolatedTarget({
        config: cfg,
        keyManager: bkpFileKm,
        logger,
        backupId: bkp2.run.backupId,
        targetDir: path.join(tmp, 'restore-both-wiped'),
        confirmIsolatedRestore: true,
        reconcile: true,
        expectedSourceEnvironment: 'local',
        targetEnvironment: 'production',
        productionReauth: true,
        repoRoot: tmp,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowUtc: now,
      });
      assert.equal(wipedRes.productionActivationAllowed, false);
      assert.equal(
        wipedRes.reconciliationReport?.activationBlockedReason,
        'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE'
      );
      assert.equal(wipedRes.reconciliationReport?.activeAdminsPreserved, 0);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('[B10-R2.5] Pre-dispatch accounting survives SIGKILL child termination, separates provider counters, matches D1/R2/OCI/retry/verify/restore/retention counts without double-counting, and handles UTC month rollover', async () => {
    const tmp = createPrivateStagingDir('suvra-b10r2-acct-');
    const sqlDump = buildSqlDump();
    const pubData = Buffer.from('remote-public-asset-bytes');
    const ociStore = new Map<string, Buffer>();

    let d1ServerCalls = 0;
    let r2ServerCalls = 0;
    let ociServerCalls = 0;
    let d1PollCount = 0;
    let ociPut503Once = true;
    let failOnSecondDelete = false;
    let deleteCount = 0;

    let pauseOciPutPromise: (() => void) | null = null;
    let sigkillTriggerActive = false;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const body = Buffer.concat(chunks);

        if (url.pathname.includes('/d1/database/') && url.pathname.endsWith('/export')) {
          d1ServerCalls += 1;
          d1PollCount += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (d1PollCount === 1) {
            res.end(
              JSON.stringify({
                success: true,
                result: { status: 'active', at_bookmark: 'bm-1' },
              })
            );
          } else {
            res.end(
              JSON.stringify({
                success: true,
                result: {
                  status: 'complete',
                  at_bookmark: 'bm-2',
                  signed_url: `http://127.0.0.1:${port}/r2-export/d1.sql?sig=s1`,
                },
              })
            );
          }
          return;
        }

        if (url.pathname === '/r2-export/d1.sql') {
          d1ServerCalls += 1;
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end(sqlDump);
          return;
        }

        if (
          url.pathname === '/suvra-public-media' ||
          url.pathname.startsWith('/suvra-public-media/') ||
          url.pathname === '/suvra-private-attachments' ||
          url.pathname.startsWith('/suvra-private-attachments/')
        ) {
          r2ServerCalls += 1;
          const rest = url.pathname.slice(1);
          const slash = rest.indexOf('/');
          if (slash < 0) {
            // ListObjectsV2 paginated across 2 pages for public bucket
            if (rest === 'suvra-public-media') {
              const token = url.searchParams.get('continuation-token');
              if (!token) {
                res.writeHead(200, { 'Content-Type': 'application/xml' });
                res.end(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>p2</NextContinuationToken><Contents><Key>site/hero.png</Key><Size>${pubData.length}</Size></Contents></ListBucketResult>`);
              } else {
                res.writeHead(200, { 'Content-Type': 'application/xml' });
                res.end(`<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>quarantine/ignored.bin</Key><Size>12</Size></Contents></ListBucketResult>`);
              }
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/xml' });
            res.end(`<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`);
            return;
          }
          const objKey = decodeURIComponent(rest.slice(slash + 1));
          if (objKey === 'site/hero.png') {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(pubData);
            return;
          }
          res.writeHead(404);
          res.end();
          return;
        }

        // OCI S3-compatible bucket endpoint
        const ociPrefix = '/suvra-encrypted-backups';
        if (url.pathname === ociPrefix || url.pathname.startsWith(`${ociPrefix}/`)) {
          ociServerCalls += 1;
          if (url.pathname === ociPrefix && req.method === 'GET' && url.searchParams.get('list-type') === '2') {
            const pfx = url.searchParams.get('prefix') ?? '';
            const itemsXml = Array.from(ociStore.entries())
              .filter(([k]) => !pfx || k.startsWith(pfx))
              .map(([k, buf]) => `<Contents><Key>${k}</Key><Size>${buf.length}</Size></Contents>`)
              .join('');
            res.writeHead(200, { 'Content-Type': 'application/xml' });
            res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${itemsXml}</ListBucketResult>`);
            return;
          }
          const key = decodeURIComponent(url.pathname.slice(`${ociPrefix}/`.length));
          if (req.method === 'PUT') {
            if (sigkillTriggerActive) {
              // Hang response cleanly while notifying parent test that OCI PUT was dispatched!
              pauseOciPutPromise?.();
              return;
            }
            if (ociPut503Once && ociStore.size === 0) {
              ociPut503Once = false;
              res.writeHead(503);
              res.end('transient');
              return;
            }
            ociStore.set(key, body);
            res.writeHead(200);
            res.end();
            return;
          }
          if (req.method === 'GET') {
            const buf = ociStore.get(key);
            if (!buf) {
              res.writeHead(404);
              res.end();
              return;
            }
            res.writeHead(200, { 'Content-Length': String(buf.length) });
            res.end(buf);
            return;
          }
          if (req.method === 'HEAD') {
            const buf = ociStore.get(key);
            if (!buf) {
              res.writeHead(404);
              res.end();
              return;
            }
            res.writeHead(200, { 'Content-Length': String(buf.length) });
            res.end();
            return;
          }
          if (req.method === 'DELETE') {
            deleteCount += 1;
            if (failOnSecondDelete && deleteCount >= 2) {
              res.writeHead(500);
              res.end('delete outage');
              return;
            }
            const existed = ociStore.delete(key);
            res.writeHead(existed ? 204 : 404);
            res.end();
            return;
          }
        }

        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Phase A: Real SIGKILL mid-OCI-upload in child process -> all dispatched requests BEFORE SIGKILL must survive!
      const crashStateDir = path.join(tmp, 'crash-state');
      const crashKsPath = path.join(tmp, 'crash-bkp-ks.json');
      const crashScript = path.join(tmp, 'crash-runner.mts');
      fs.writeFileSync(
        crashScript,
        `import { loadAndValidateBackupConfig } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/config.ts'))};
import { loadOrCreateFileKeyManager } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/keyManager.ts'))};
import { createSanitizedLogger } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/logger.ts'))};
import { runBackupPipeline } from ${JSON.stringify(path.resolve(process.cwd(), 'tools/backup/src/orchestrator.ts'))};
const cfg = loadAndValidateBackupConfig({
  BACKUP_MODE: 'simulation',
  BACKUP_STORAGE_PROVIDER: 'oci',
  BACKUP_STATE_DIR: ${JSON.stringify(crashStateDir)},
  BACKUP_LOCAL_VAULT_DIR: ${JSON.stringify(path.join(tmp, 'crash-vault'))},
  BACKUP_MAX_MONTHLY_REQUESTS: '100',
  BACKUP_MAX_CONCURRENT_TRANSFERS: '1',
  BACKUP_MAX_RETRIES: '0',
  BACKUP_CLOUDFLARE_ACCOUNT_ID: 'acc-1',
  BACKUP_CLOUDFLARE_D1_DATABASE_ID: 'd1-1',
  BACKUP_CLOUDFLARE_API_TOKEN: 'tok-1',
  BACKUP_R2_S3_ENDPOINT: ${JSON.stringify(`${baseUrl}/r2-s3`)},
  BACKUP_R2_PUBLIC_BUCKET: 'suvra-public-media',
  BACKUP_R2_PRIVATE_BUCKET: 'suvra-private-attachments',
  BACKUP_R2_ACCESS_KEY_ID: 'rk',
  BACKUP_R2_SECRET_ACCESS_KEY: 'rs',
  BACKUP_OCI_REGION: 'ap-mumbai-1',
  BACKUP_OCI_NAMESPACE: 'suvrans123',
  BACKUP_OCI_ENDPOINT: ${JSON.stringify(baseUrl)},
  BACKUP_OCI_BUCKET: 'suvra-encrypted-backups',
  BACKUP_OCI_ACCESS_KEY_ID: 'ok',
  BACKUP_OCI_SECRET_ACCESS_KEY: 'os',
});
const km = loadOrCreateFileKeyManager(${JSON.stringify(crashKsPath)}, { createIfMissing: true, activeKeyId: 'suvra-backup-key-v1' });
await runBackupPipeline({
  config: cfg,
  keyManager: km,
  logger: createSanitizedLogger({ quiet: true }),
  remoteD1ApiBaseUrl: ${JSON.stringify(baseUrl)},
  repoMigrationsDir: ${JSON.stringify(REPO_MIGRATIONS_DIR)},
  nowIso: '2026-12-10T07:00:00.000Z',
});`
      );

      sigkillTriggerActive = true;
      let childStderr = '';
      const child = spawn(process.execPath, ['--import', 'tsx', crashScript], { stdio: ['ignore', 'pipe', 'pipe'] });
      child.stderr?.on('data', (d) => {
        childStderr += d.toString('utf8');
      });
      await new Promise<void>((resolve, reject) => {
        pauseOciPutPromise = resolve;
        child.once('exit', (code, signal) => {
          reject(new Error(`Crash child exited prematurely (code=${code}, signal=${signal}): ${childStderr}`));
        });
      });
      child.kill('SIGKILL');
      const exitResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child.once('exit', (code, signal) => resolve({ code, signal }));
      });
      assert.equal(exitResult.signal, 'SIGKILL');

      const totalServerDispatchedBeforeKill = d1ServerCalls + r2ServerCalls + ociServerCalls;
      assert.ok(totalServerDispatchedBeforeKill >= 7);

      const postKillState = loadOperationalState(crashStateDir, { failOnCorrupt: true });
      assert.equal(postKillState.monthlyRequestsByMonth['2026-12'], totalServerDispatchedBeforeKill);
      assert.equal(getProviderMonthlyRequestsUsed(postKillState, 'cloudflare_d1', '2026-12-10T00:00:00.000Z'), d1ServerCalls);
      assert.equal(getProviderMonthlyRequestsUsed(postKillState, 'cloudflare_r2', '2026-12-10T00:00:00.000Z'), r2ServerCalls);
      assert.equal(getProviderMonthlyRequestsUsed(postKillState, 'oci', '2026-12-10T00:00:00.000Z'), ociServerCalls);
      assert.equal(postKillState.runs[0]?.apiRequestsUsed, totalServerDispatchedBeforeKill);

      // Phase B: Fresh run with mixed D1 + paginated R2 + OCI transient 503 retry + verify + restore + retention failure + UTC month rollover
      d1ServerCalls = 0;
      r2ServerCalls = 0;
      ociServerCalls = 0;
      d1PollCount = 0;
      sigkillTriggerActive = false;
      ociPut503Once = true;

      const stateDir = path.join(tmp, 'main-state');
      const cfg = loadAndValidateBackupConfig({
        BACKUP_MODE: 'simulation',
        BACKUP_STORAGE_PROVIDER: 'oci',
        BACKUP_STATE_DIR: stateDir,
        BACKUP_LOCAL_VAULT_DIR: path.join(tmp, 'main-vault'),
        BACKUP_MAX_MONTHLY_REQUESTS: '200',
        BACKUP_MAX_RETRIES: '2',
        BACKUP_RETENTION_ENABLED: 'true',
        BACKUP_CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        BACKUP_CLOUDFLARE_D1_DATABASE_ID: 'd1-1',
        BACKUP_CLOUDFLARE_API_TOKEN: 'tok-1',
        BACKUP_R2_S3_ENDPOINT: `${baseUrl}/r2-s3`,
        BACKUP_R2_PUBLIC_BUCKET: 'suvra-public-media',
        BACKUP_R2_PRIVATE_BUCKET: 'suvra-private-attachments',
        BACKUP_R2_ACCESS_KEY_ID: 'rk',
        BACKUP_R2_SECRET_ACCESS_KEY: 'rs',
        BACKUP_OCI_REGION: 'ap-mumbai-1',
        BACKUP_OCI_NAMESPACE: 'suvrans123',
        BACKUP_OCI_ENDPOINT: baseUrl,
        BACKUP_OCI_BUCKET: 'suvra-encrypted-backups',
        BACKUP_OCI_ACCESS_KEY_ID: 'ok',
        BACKUP_OCI_SECRET_ACCESS_KEY: 'os',
      });
      const km = createInMemoryKeyManager();
      const logger = createSanitizedLogger({ quiet: true });

      // Advance clock across UTC midnight mid-run (D1+R2 in 2026-12, OCI uploads/verifies in 2027-01!)
      let tick = 0;
      const rolloverClock = () => {
        tick += 1;
        return tick <= 8 ? '2026-12-31T23:59:59.000Z' : '2027-01-01T00:00:01.000Z';
      };

      const outcome = await runBackupPipeline({
        config: cfg,
        keyManager: km,
        logger,
        remoteD1ApiBaseUrl: baseUrl,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowIso: '2026-12-31T23:59:59.000Z',
        nowUtcProvider: rolloverClock,
      });
      assert.equal(outcome.run.state, 'verified');

      let st = loadOperationalState(stateDir, { failOnCorrupt: true });
      const decRequests = st.monthlyRequestsByMonth['2026-12'] ?? 0;
      const janRequests = st.monthlyRequestsByMonth['2027-01'] ?? 0;
      assert.ok(decRequests > 0);
      assert.ok(janRequests > 0);
      // Total recorded across Dec + Jan MUST equal EXACT server calls (NO double-counting, retries included!)
      assert.equal(decRequests + janRequests, d1ServerCalls + r2ServerCalls + ociServerCalls);
      assert.equal(outcome.run.apiRequestsUsed, d1ServerCalls + r2ServerCalls + ociServerCalls);
      assert.equal(
        (st.providerRequestsByMonth?.['2026-12']?.cloudflare_d1 ?? 0) +
          (st.providerRequestsByMonth?.['2027-01']?.cloudflare_d1 ?? 0),
        d1ServerCalls
      );
      assert.equal(
        (st.providerRequestsByMonth?.['2026-12']?.cloudflare_r2 ?? 0) +
          (st.providerRequestsByMonth?.['2027-01']?.cloudflare_r2 ?? 0),
        r2ServerCalls
      );
      assert.equal(
        (st.providerRequestsByMonth?.['2026-12']?.oci ?? 0) +
          (st.providerRequestsByMonth?.['2027-01']?.oci ?? 0),
        ociServerCalls
      );

      // Deep verify + isolated restore against live OCI loopback
      const prevOciCalls = ociServerCalls;
      const vRes = await verifyBackupArtifactSet({
        config: cfg,
        keyManager: km,
        logger,
        backupId: outcome.run.backupId,
        deep: true,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowUtc: '2027-01-01T00:05:00.000Z',
      });
      assert.equal(vRes.verified, true);
      st = loadOperationalState(stateDir, { failOnCorrupt: true });
      assert.equal(
        (st.monthlyRequestsByMonth['2026-12'] ?? 0) + (st.monthlyRequestsByMonth['2027-01'] ?? 0),
        d1ServerCalls + r2ServerCalls + ociServerCalls
      );
      assert.ok(ociServerCalls > prevOciCalls);

      const rstRes = await restoreBackupToIsolatedTarget({
        config: cfg,
        keyManager: km,
        logger,
        backupId: outcome.run.backupId,
        targetDir: path.join(tmp, 'restore-oci'),
        confirmIsolatedRestore: true,
        reconcile: false,
        repoRoot: tmp,
        repoMigrationsDir: REPO_MIGRATIONS_DIR,
        nowUtc: '2027-01-01T00:10:00.000Z',
      });
      assert.equal(rstRes.dataRestoredIsolated, true);
      st = loadOperationalState(stateDir, { failOnCorrupt: true });
      assert.equal(
        (st.monthlyRequestsByMonth['2026-12'] ?? 0) + (st.monthlyRequestsByMonth['2027-01'] ?? 0),
        d1ServerCalls + r2ServerCalls + ociServerCalls
      );

      // Failed retention deletion attempt must still account every HTTP DELETE call pre-dispatch without double-counting
      const oldRun = {
        ...st.runs[0]!,
        runId: 'run-old-prune-1',
        backupId: 'bkp-old-prune-1',
        startedAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
        completedAt: '2025-01-01T00:00:00.000Z',
        manifestVaultKey: 'manifests/bkp-old-prune-1.manifest.json',
        referencedVaultKeys: ['objects/d1/old.enc', 'objects/public_cms/old.enc'],
      };
      // Seed manifests & objects into ociStore so retention authenticates them
      const { signManifestDocument } = await import('../src/manifest');
      const oldManifest = {
        ...outcome.manifest!,
        backupId: 'bkp-old-prune-1',
        runId: 'run-old-prune-1',
        d1: {
          ...outcome.manifest!.d1,
          encryptedSnapshot: { ...outcome.manifest!.d1.encryptedSnapshot, vaultKey: 'objects/d1/old.enc' },
        },
        r2: {
          ...outcome.manifest!.r2,
          encryptedInventory: { ...outcome.manifest!.r2.encryptedInventory, vaultKey: 'objects/manifests/old.inv.enc' },
          vaultArtifactIndex: [
            {
              ...outcome.manifest!.r2.vaultArtifactIndex[0]!,
              vaultKey: 'objects/public_cms/old.enc',
            },
          ],
        },
      };
      ociStore.set('manifests/bkp-old-prune-1.manifest.json', Buffer.from(JSON.stringify(signManifestDocument(oldManifest, km.getActiveKey()))));
      ociStore.set('objects/d1/old.enc', Buffer.from('old-d1'));
      ociStore.set('objects/public_cms/old.enc', Buffer.from('old-pub'));

      // Create enough runs so bkp-old-prune-1 exceeds daily=14 & weekly=4 retention
      for (let d = 1; d <= 16; d += 1) {
        const bId = `bkp-kept-${String(d).padStart(2, '0')}`;
        const mKey = `manifests/${bId}.manifest.json`;
        const ts = `2026-12-${String(d).padStart(2, '0')}T01:00:00.000Z`;
        const mDoc = {
          ...outcome.manifest!,
          backupId: bId,
          runId: `run-${bId}`,
        };
        ociStore.set(mKey, Buffer.from(JSON.stringify(signManifestDocument(mDoc, km.getActiveKey()))));
        st.runs.push({
          ...st.runs[0]!,
          runId: `run-${bId}`,
          backupId: bId,
          startedAt: ts,
          updatedAt: ts,
          completedAt: ts,
          manifestVaultKey: mKey,
        });
      }
      st.runs.push(oldRun);

      failOnSecondDelete = true;
      const { createOciObjectStorageDestination } = await import('../src/storageOci');
      const ociDest = createOciObjectStorageDestination({ config: cfg, logger, retryBaseDelayMs: 2 });
      const pruneOut = await executeRetentionPrune({
        config: cfg,
        state: st,
        destination: ociDest,
        keyManager: km,
        dryRun: false,
        nowUtc: '2027-01-01T01:00:00.000Z',
      });
      assert.equal(pruneOut.partialFailure, true);
      const stAfterPrune = loadOperationalState(stateDir, { failOnCorrupt: true });
      assert.equal(
        (stAfterPrune.monthlyRequestsByMonth['2026-12'] ?? 0) +
          (stAfterPrune.monthlyRequestsByMonth['2027-01'] ?? 0),
        d1ServerCalls + r2ServerCalls + ociServerCalls
      );

      // Phase C: Budget exhaustion mid-run halts BEFORE over-budget HTTP fetch!
      const tightStateDir = path.join(tmp, 'tight-state');
      const tightCfg = {
        ...cfg,
        stateDir: tightStateDir,
        maxMonthlyRequests: 6,
      };
      const callsBeforeTight = d1ServerCalls + r2ServerCalls + ociServerCalls;
      await assert.rejects(
        () =>
          runBackupPipeline({
            config: tightCfg,
            keyManager: km,
            logger,
            remoteD1ApiBaseUrl: baseUrl,
            repoMigrationsDir: REPO_MIGRATIONS_DIR,
            nowIso: '2027-02-01T00:00:00.000Z',
          }),
        (err: Error) => (err as { code?: string }).code === 'MONTHLY_REQUEST_BUDGET_EXCEEDED'
      );
      const tightCallsMade = d1ServerCalls + r2ServerCalls + ociServerCalls - callsBeforeTight;
      assert.equal(tightCallsMade, 6);
      const tightState = loadOperationalState(tightStateDir, { failOnCorrupt: true });
      assert.equal(tightState.monthlyRequestsByMonth['2027-02'], 6);
    } finally {
      server.close();
      zeroAndRemoveDir(tmp);
    }
  });
});
