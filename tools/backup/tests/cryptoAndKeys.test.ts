import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { BackupCryptoError, decryptArtifact, encryptArtifact } from '../src/crypto';
import {
  BackupKeyError,
  createInMemoryKeyManager,
  generateRandomAes256KeyBase64,
  loadOrCreateFileKeyManager,
} from '../src/keyManager';
import { ManifestAuthError, signManifestDocument, verifyManifestSignature } from '../src/manifest';
import { createPrivateStagingDir, PathSafetyError, zeroAndRemoveDir } from '../src/pathSafety';
import type { BackupManifest } from '../src/types';

describe('AES-256-GCM Encryption, Chunk Ordering & Key Rotation', () => {
  test('round-trips compressed, empty, and multi-chunk artifacts', () => {
    const km = createInMemoryKeyManager();
    const key = km.getActiveKey();

    const emptyEnc = encryptArtifact(Buffer.alloc(0), {
      artifactId: 'empty-1',
      scope: 'public_cms',
      key,
    });
    const emptyDec = decryptArtifact(emptyEnc.envelopeBytes, {
      expectedArtifactId: 'empty-1',
      expectedScope: 'public_cms',
      resolveKey: (id) => km.getKeyById(id),
    });
    assert.equal(emptyDec.plaintext.length, 0);

    const sqlSample = Buffer.from('CREATE TABLE test(id TEXT);\n'.repeat(200), 'utf8');
    const compEnc = encryptArtifact(sqlSample, {
      artifactId: 'd1-snap-1',
      scope: 'd1',
      key,
      compress: true,
    });
    assert.equal(compEnc.compression, 'gzip');
    assert.ok(compEnc.ciphertextBytes < sqlSample.length);
    const compDec = decryptArtifact(compEnc.envelopeBytes, {
      expectedArtifactId: 'd1-snap-1',
      expectedScope: 'd1',
      resolveKey: (id) => km.getKeyById(id),
    });
    assert.equal(compDec.plaintext.equals(sqlSample), true);

    const big = crypto.randomBytes(3500);
    const chunkEnc = encryptArtifact(big, {
      artifactId: 'big-media-1',
      scope: 'private_attachments',
      key,
      chunkSizeBytes: 1024,
    });
    assert.equal(chunkEnc.envelopeVersion, 'v1-chunked');
    assert.equal(chunkEnc.chunkCount, 4);
    const chunkDec = decryptArtifact(chunkEnc.envelopeBytes, {
      expectedArtifactId: 'big-media-1',
      expectedScope: 'private_attachments',
      resolveKey: (id) => km.getKeyById(id),
    });
    assert.equal(chunkDec.plaintext.equals(big), true);
  });

  test('detects ciphertext bit flip, wrong key, artifact substitution, truncation, and chunk reordering', () => {
    const km = createInMemoryKeyManager([
      {
        keyId: 'key-a',
        keyBase64: generateRandomAes256KeyBase64(),
        status: 'active',
        createdAt: new Date().toISOString(),
      },
      {
        keyId: 'key-b',
        keyBase64: generateRandomAes256KeyBase64(),
        status: 'retired',
        createdAt: new Date().toISOString(),
      },
    ]);
    const keyA = km.getKeyById('key-a');
    const payload = crypto.randomBytes(2500);
    const enc = encryptArtifact(payload, {
      artifactId: 'art-1',
      scope: 'private_attachments',
      key: keyA,
      chunkSizeBytes: 1024,
    });
    assert.equal(enc.chunkCount, 3);

    const flipped = Buffer.from(enc.envelopeBytes);
    flipped[flipped.length - 5]! ^= 0x01;
    assert.throws(
      () =>
        decryptArtifact(flipped, {
          expectedArtifactId: 'art-1',
          expectedScope: 'private_attachments',
          resolveKey: (id) => km.getKeyById(id),
        }),
      BackupCryptoError
    );

    assert.throws(
      () =>
        decryptArtifact(enc.envelopeBytes, {
          expectedArtifactId: 'art-1',
          expectedScope: 'private_attachments',
          resolveKey: () => km.getKeyById('key-b'),
        }),
      BackupCryptoError
    );

    assert.throws(
      () =>
        decryptArtifact(enc.envelopeBytes, {
          expectedArtifactId: 'art-1',
          expectedScope: 'private_attachments',
          resolveKey: () => km.getKeyById('nonexistent-key'),
        }),
      BackupKeyError
    );

    assert.throws(
      () =>
        decryptArtifact(enc.envelopeBytes, {
          expectedArtifactId: 'art-2',
          expectedScope: 'private_attachments',
          resolveKey: (id) => km.getKeyById(id),
        }),
      /Artifact ID mismatch/
    );
    assert.throws(
      () =>
        decryptArtifact(enc.envelopeBytes, {
          expectedArtifactId: 'art-1',
          expectedScope: 'public_cms',
          resolveKey: (id) => km.getKeyById(id),
        }),
      /Scope mismatch/
    );

    const truncated = enc.envelopeBytes.subarray(0, enc.envelopeBytes.length - 40);
    assert.throws(
      () =>
        decryptArtifact(truncated, {
          expectedArtifactId: 'art-1',
          expectedScope: 'private_attachments',
          resolveKey: (id) => km.getKeyById(id),
        }),
      BackupCryptoError
    );

    const headerLen = 8 + 'key-a'.length + 1 + 'art-1'.length + 8;
    const c0Len = enc.envelopeBytes.readUInt32BE(headerLen + 12);
    const c0Total = 12 + 4 + 16 + c0Len;
    const c1Start = headerLen + c0Total;
    const c1Len = enc.envelopeBytes.readUInt32BE(c1Start + 12);
    const c1Total = 12 + 4 + 16 + c1Len;
    const reordered = Buffer.concat([
      enc.envelopeBytes.subarray(0, headerLen),
      enc.envelopeBytes.subarray(c1Start, c1Start + c1Total),
      enc.envelopeBytes.subarray(headerLen, headerLen + c0Total),
      enc.envelopeBytes.subarray(c1Start + c1Total),
    ]);
    assert.throws(
      () =>
        decryptArtifact(reordered, {
          expectedArtifactId: 'art-1',
          expectedScope: 'private_attachments',
          resolveKey: (id) => km.getKeyById(id),
        }),
      /AES-256-GCM authentication failed/
    );
  });

  test('supports file keystore rotation while retaining older key decryption & rejecting shared vault custody', () => {
    const tmp = createPrivateStagingDir('suvra-km-test-');
    try {
      const vaultDir = path.join(tmp, 'vault');
      const keystoreInVault = path.join(vaultDir, 'keys.json');
      assert.throws(
        () =>
          loadOrCreateFileKeyManager(keystoreInVault, {
            createIfMissing: true,
            vaultDirForCustodyCheck: vaultDir,
          }),
        PathSafetyError
      );

      const safeKeyPath = path.join(tmp, 'custody', 'backup.keystore.json');
      const km = loadOrCreateFileKeyManager(safeKeyPath, {
        createIfMissing: true,
        activeKeyId: 'k-v1',
        vaultDirForCustodyCheck: vaultDir,
      });

      const cipherV1 = encryptArtifact(Buffer.from('v1-secret-payload'), {
        artifactId: 'art-v1',
        scope: 'd1',
        key: km.getActiveKey('k-v1'),
      });

      const kV2 = km.rotateKey('k-v2');
      assert.equal(kV2.keyId, 'k-v2');

      const reopened = loadOrCreateFileKeyManager(safeKeyPath, {
        createIfMissing: false,
        vaultDirForCustodyCheck: vaultDir,
      });
      const decOld = decryptArtifact(cipherV1.envelopeBytes, {
        expectedArtifactId: 'art-v1',
        expectedScope: 'd1',
        resolveKey: (id) => reopened.getKeyById(id),
      });
      assert.equal(decOld.plaintext.toString('utf8'), 'v1-secret-payload');
      assert.equal(reopened.listKeyMetadata().find((k) => k.keyId === 'k-v1')?.status, 'retired');
    } finally {
      zeroAndRemoveDir(tmp);
    }
  });

  test('manifest HMAC-SHA256 rejects tampered fields cleanly', () => {
    const km = createInMemoryKeyManager();
    const key = km.getActiveKey();
    const sampleManifest: BackupManifest = {
      manifestFormatVersion: '1.0.0',
      backupId: 'bkp-1',
      runId: 'run-1',
      mode: 'local',
      storageProvider: 'local',
      createdAt: '2026-12-08T00:00:00.000Z',
      completedAt: '2026-12-08T00:00:05.000Z',
      rpoWindowUtc: { startedAt: '2026-12-08T00:00:00.000Z', completedAt: '2026-12-08T00:00:05.000Z' },
      sourceGitCommit: 'abc',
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
          opaqueId: 'd1-1',
          vaultKey: 'objects/d1/d1-1.enc',
          keyId: key.keyId,
          algorithm: 'aes-256-gcm',
          envelopeVersion: 'v1',
          compression: 'gzip',
          chunkSizeBytes: 1024 * 1024,
          chunkCount: 1,
          plaintextBytes: 100,
          ciphertextBytes: 120,
          plaintextSha256: 'b'.repeat(64),
          ciphertextSha256: 'c'.repeat(64),
        },
      },
      r2: {
        publicCmsCount: 0,
        privateAttachmentsCount: 0,
        excludedQuarantinedCount: 0,
        excludedDeletedOrRejectedCount: 0,
        dedupeReusedCount: 0,
        dedupeSavedBytes: 0,
        consistencyStatus: 'consistent',
        consistencyIssues: [],
        encryptedInventory: {
          opaqueId: 'inv-1',
          vaultKey: 'objects/manifests/inv-1.inv.enc',
          keyId: key.keyId,
          algorithm: 'aes-256-gcm',
          envelopeVersion: 'v1',
          compression: 'gzip',
          chunkSizeBytes: 1024 * 1024,
          chunkCount: 1,
          plaintextBytes: 20,
          ciphertextBytes: 50,
          plaintextSha256: 'd'.repeat(64),
          ciphertextSha256: 'e'.repeat(64),
        },
        vaultArtifactIndex: [],
      },
      costs: {
        totalUploadedCiphertextBytes: 170,
        totalReusedCiphertextBytes: 0,
        estimatedApiRequests: 3,
      },
    };

    const signed = signManifestDocument(sampleManifest, key);
    assert.equal(verifyManifestSignature(signed, (id) => km.getKeyById(id)).backupId, 'bkp-1');

    const tampered = JSON.parse(JSON.stringify(signed)) as typeof signed;
    tampered.manifest.d1.encryptedSnapshot.ciphertextSha256 = 'f'.repeat(64);
    assert.throws(() => verifyManifestSignature(tampered, (id) => km.getKeyById(id)), ManifestAuthError);
  });
});
