import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  BackupConfigError,
  loadAndValidateBackupConfig,
  validateOciEndpointUrl,
  validateR2S3EndpointUrl,
} from '../src/config';
import { evaluateCostPreflight } from '../src/costPreflight';
import { createInMemoryKeyManager } from '../src/keyManager';
import { acquireExclusiveLock, BackupLockError } from '../src/locking';
import { sanitizeTextForLogs, sanitizeValueForLogs } from '../src/logger';
import { signManifestDocument } from '../src/manifest';
import {
  assertSafeIsolatedRestoreTarget,
  createPrivateStagingDir,
  PathSafetyError,
  resolveStrictlyInsideBase,
  zeroAndRemoveDir,
} from '../src/pathSafety';
import { buildRetentionPlan, executeRetentionPrune, formatUtcAsIst } from '../src/retention';
import { createLocalVaultDestination } from '../src/storageLocal';
import type { BackupManifest, BackupRunRecord } from '../src/types';

describe('Config Security, Path Safety, Locking, Cost Preflight & Retention', () => {
  test('enforces fail-closed remote gate and blocks SSRF/invalid OCI & R2 endpoints', () => {
    assert.throws(
      () =>
        loadAndValidateBackupConfig({
          BACKUP_MODE: 'remote',
          BACKUP_REMOTE_ENABLED: 'false',
        }),
      BackupConfigError
    );

    assert.throws(() => validateOciEndpointUrl('http://127.0.0.1:9000'), BackupConfigError);
    assert.throws(() => validateOciEndpointUrl('https://169.254.169.254/latest'), BackupConfigError);
    assert.throws(() => validateOciEndpointUrl('https://attacker.example.com'), BackupConfigError);
    assert.equal(
      validateOciEndpointUrl('https://myns1234.compat.objectstorage.ap-mumbai-1.oraclecloud.com/'),
      'https://myns1234.compat.objectstorage.ap-mumbai-1.oraclecloud.com'
    );

    assert.throws(() => validateR2S3EndpointUrl('https://evil.com/bucket'), BackupConfigError);
    assert.equal(
      validateR2S3EndpointUrl('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'),
      'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'
    );
  });

  test('blocks unsafe restore target paths, traversals, and symlinks', () => {
    const repoRoot = path.resolve(process.cwd());
    assert.throws(
      () => assertSafeIsolatedRestoreTarget(path.join(repoRoot, 'workers/suvra-api/.wrangler/state'), repoRoot),
      PathSafetyError
    );
    assert.throws(() => assertSafeIsolatedRestoreTarget(repoRoot, repoRoot), PathSafetyError);
    assert.throws(() => assertSafeIsolatedRestoreTarget(path.join(repoRoot, 'dist'), repoRoot), PathSafetyError);
    assert.throws(() => assertSafeIsolatedRestoreTarget(path.join(repoRoot, 'dist-admin'), repoRoot), PathSafetyError);
    assert.throws(() => assertSafeIsolatedRestoreTarget('/', repoRoot), PathSafetyError);
    assert.throws(() => assertSafeIsolatedRestoreTarget(os.homedir(), repoRoot), PathSafetyError);

    const tmp = createPrivateStagingDir('suvra-path-test-');
    try {
      const realDir = path.join(tmp, 'real');
      fs.mkdirSync(realDir);
      const symDir = path.join(tmp, 'symlinked-target');
      fs.symlinkSync(realDir, symDir);
      assert.throws(() => assertSafeIsolatedRestoreTarget(symDir, repoRoot), PathSafetyError);

      assert.throws(() => resolveStrictlyInsideBase(realDir, '../../etc/passwd'), PathSafetyError);
      assert.throws(() => resolveStrictlyInsideBase(realDir, '/abs/path'), PathSafetyError);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('exclusive lock blocks concurrent runner and recovers expired stale lock', () => {
    const tmp = createPrivateStagingDir('suvra-lock-test-');
    try {
      const lock1 = acquireExclusiveLock({
        stateDir: tmp,
        runId: 'run-1',
        operation: 'backup',
        ttlMs: 10_000,
      });

      assert.throws(
        () =>
          acquireExclusiveLock({
            stateDir: tmp,
            runId: 'run-2',
            operation: 'backup',
            ttlMs: 10_000,
          }),
        BackupLockError
      );
      lock1.release();

      const lockFile = path.join(tmp, 'backup.lock');
      fs.writeFileSync(
        lockFile,
        JSON.stringify({
          lockId: 'dead-lock',
          runId: 'crashed-run',
          operation: 'backup',
          pid: 999999,
          hostname: 'dead-host',
          acquiredAt: '2026-01-01T00:00:00.000Z',
          expiresAt: '2026-01-01T00:15:00.000Z',
        })
      );

      const lock3 = acquireExclusiveLock({
        stateDir: tmp,
        runId: 'run-3',
        operation: 'backup',
      });
      assert.equal(lock3.recoveredStaleLock, true);
      lock3.release();
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('cost preflight triggers 70%/90% warnings and fails closed on storage or request overflow', () => {
    const config = loadAndValidateBackupConfig({
      BACKUP_MAX_STORAGE_BYTES: '10000',
      BACKUP_MAX_MONTHLY_REQUESTS: '100',
      BACKUP_MAX_RUN_BYTES: '5000',
      BACKUP_MAX_OBJECTS_PER_RUN: '50',
    });

    const okWarn70 = evaluateCostPreflight({
      config,
      state: { schemaVersion: '1.0.0', monthlyRequestsByMonth: {}, runs: [], alerts: [], dedupeIndex: {} },
      currentVaultBytes: 7000,
      estimate: { estimatedNewUploadBytes: 500, estimatedObjectCount: 5, estimatedApiRequests: 10 },
      nowIso: '2026-12-08T00:00:00.000Z',
    });
    assert.equal(okWarn70.allowed, true);
    assert.equal(okWarn70.warning70Triggered, true);
    assert.equal(okWarn70.critical90Triggered, false);

    const failOverCap = evaluateCostPreflight({
      config,
      state: { schemaVersion: '1.0.0', monthlyRequestsByMonth: {}, runs: [], alerts: [], dedupeIndex: {} },
      currentVaultBytes: 9500,
      estimate: { estimatedNewUploadBytes: 1000, estimatedObjectCount: 5, estimatedApiRequests: 10 },
      nowIso: '2026-12-08T00:00:00.000Z',
    });
    assert.equal(failOverCap.allowed, false);
    assert.equal(failOverCap.reasonCode, 'STORAGE_BUDGET_CEILING_EXCEEDED');

    const failReqCap = evaluateCostPreflight({
      config,
      state: {
        schemaVersion: '1.0.0',
        monthlyRequestsByMonth: { '2026-12': 95 },
        runs: [],
        alerts: [],
        dedupeIndex: {},
      },
      currentVaultBytes: 100,
      estimate: { estimatedNewUploadBytes: 500, estimatedObjectCount: 5, estimatedApiRequests: 10 },
      nowIso: '2026-12-08T00:00:00.000Z',
    });
    assert.equal(failReqCap.allowed, false);
    assert.equal(failReqCap.reasonCode, 'MONTHLY_REQUEST_BUDGET_EXCEEDED');
  });

  test('retention planner enforces 14 daily / 4 weekly, protects last verified + shared dedupe blobs, and defaults prune to dry-run', async () => {
    const tmp = createPrivateStagingDir('suvra-ret-test-');
    try {
      const km = createInMemoryKeyManager();
      const key = km.getActiveKey();
      const dest = createLocalVaultDestination(tmp);
      await dest.putObject('objects/shared.enc', Buffer.from('shared-blob'));
      await dest.putObject('objects/old-only.enc', Buffer.from('old-only-blob'));

      const runs: BackupRunRecord[] = [];
      for (let i = 0; i < 30; i += 1) {
        const dt = new Date(Date.UTC(2026, 10, 8 + i, 20, 30, 0));
        const iso = dt.toISOString();
        const backupId = `bkp-day-${i}`;
        const mKey = `manifests/${backupId}.manifest.json`;
        const idxKeys = i === 0 ? ['objects/shared.enc', 'objects/old-only.enc'] : ['objects/shared.enc'];
        const manifestDoc: BackupManifest = {
          manifestFormatVersion: '1.0.0',
          backupId,
          runId: `run-${i}`,
          mode: 'local',
          storageProvider: 'local',
          createdAt: iso,
          completedAt: iso,
          rpoWindowUtc: { startedAt: iso, completedAt: iso },
          sourceGitCommit: 'test',
          d1: {
            databaseLabel: 'suvra-d1-local',
            migrationCount: 6,
            migrations: [],
            schemaFingerprintSha256: 'a'.repeat(64),
            expectedTableCount: 22,
            actualTableCount: 22,
            allVerifiedTablesPresent: true,
            hasTranscriptTable: false,
            tableSummaries: [],
            encryptedSnapshot: {
              opaqueId: `d1-${i}`,
              vaultKey: 'objects/shared.enc',
              keyId: key.keyId,
              algorithm: 'aes-256-gcm',
              envelopeVersion: 'v1',
              compression: 'none',
              chunkSizeBytes: 1024,
              chunkCount: 1,
              plaintextBytes: 10,
              ciphertextBytes: 11,
              plaintextSha256: 'b'.repeat(64),
              ciphertextSha256: 'c'.repeat(64),
            },
          },
          r2: {
            publicCmsCount: idxKeys.length,
            privateAttachmentsCount: 0,
            excludedQuarantinedCount: 0,
            excludedDeletedOrRejectedCount: 0,
            dedupeReusedCount: 0,
            dedupeSavedBytes: 0,
            consistencyStatus: 'consistent',
            consistencyIssues: [],
            encryptedInventory: {
              opaqueId: `inv-${i}`,
              vaultKey: 'objects/shared.enc',
              keyId: key.keyId,
              algorithm: 'aes-256-gcm',
              envelopeVersion: 'v1',
              compression: 'none',
              chunkSizeBytes: 1024,
              chunkCount: 1,
              plaintextBytes: 10,
              ciphertextBytes: 11,
              plaintextSha256: 'd'.repeat(64),
              ciphertextSha256: 'e'.repeat(64),
            },
            vaultArtifactIndex: idxKeys.map((vk, idx) => ({
              scope: 'public_cms',
              opaqueId: `art-${i}-${idx}`,
              vaultKey: vk,
              ciphertextSha256: 'f'.repeat(64),
              ciphertextBytes: 12,
              keyId: key.keyId,
            })),
          },
          costs: {
            totalUploadedCiphertextBytes: 100,
            totalReusedCiphertextBytes: 0,
            estimatedApiRequests: 1,
          },
        };
        const signed = signManifestDocument(manifestDoc, key);
        await dest.putObject(mKey, Buffer.from(JSON.stringify(signed)));
        runs.push({
          runId: `run-${i}`,
          backupId,
          mode: 'local',
          storageProvider: 'local',
          state: 'verified',
          assuranceLevel: 'integrity_verified',
          startedAt: iso,
          updatedAt: iso,
          completedAt: iso,
          manifestVaultKey: mKey,
          totalCiphertextBytes: 100,
          reusedCiphertextBytes: 0,
          apiRequestsUsed: 1,
          warnings: [],
          referencedVaultKeys: idxKeys,
        });
      }

      const plan = buildRetentionPlan({ runs, nowUtc: '2026-12-08T00:00:00.000Z' });
      assert.equal(formatUtcAsIst('2026-12-07T20:30:00.000Z'), '2026-12-08 02:00:00 IST');
      assert.equal(plan.protectedLastVerifiedBackupId, 'bkp-day-29');
      assert.ok(plan.keptCount >= 14);
      assert.ok(plan.pruneCandidateCount > 0);
      assert.equal(plan.vaultKeysToDelete.includes('objects/shared.enc'), false);
      assert.equal(plan.vaultKeysToDelete.includes('objects/old-only.enc'), true);

      const config = loadAndValidateBackupConfig({ BACKUP_LOCAL_VAULT_DIR: tmp, BACKUP_STATE_DIR: tmp });
      const state = { schemaVersion: '1.0.0' as const, monthlyRequestsByMonth: {}, runs, alerts: [], dedupeIndex: {} };

      const dryResult = await executeRetentionPrune({ config, state, destination: dest, keyManager: km });
      assert.equal(dryResult.dryRun, true);
      assert.equal(dryResult.deletedKeys.length, 0);
      assert.equal((await dest.headObject('objects/old-only.enc')).exists, true);

      const execResult = await executeRetentionPrune({ config, state, destination: dest, keyManager: km, dryRun: false });
      assert.equal(execResult.executed, true);
      assert.equal(execResult.deletedKeys.includes('objects/old-only.enc'), true);
      assert.equal((await dest.headObject('objects/old-only.enc')).exists, false);
      assert.equal((await dest.headObject('objects/shared.enc')).exists, true);
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('sanitized logger redacts signed URLs, bearer tokens, emails, and secret keys', () => {
    const scrubbedUrl = sanitizeTextForLogs(
      'https://r2.example.com/export.sql?X-Amz-Signature=deadbeef1234&Expires=9999'
    );
    assert.equal(scrubbedUrl.includes('deadbeef1234'), false);
    assert.equal(scrubbedUrl.includes('[REDACTED_QUERY]'), true);

    const scrubbedObj = sanitizeValueForLogs({
      cloudflareApiToken: 'super-secret-token-value',
      userEmail: 'client@example.com',
      note: 'Contact client@example.com ASAP',
      nested: 'Bearer abcdefghijklmnop',
    }) as Record<string, unknown>;
    assert.equal(scrubbedObj.cloudflareApiToken, '[REDACTED]');
    assert.equal(scrubbedObj.userEmail, '[REDACTED]');
    assert.equal(scrubbedObj.note, 'Contact [REDACTED_EMAIL] ASAP');
    assert.equal(scrubbedObj.nested, 'Bearer [REDACTED_TOKEN]');
  });
});
