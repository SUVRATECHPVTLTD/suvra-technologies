import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertNoSymlinksAlongPath, PathSafetyError } from './pathSafety';

export class BackupKeyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupKeyError';
    this.code = code;
  }
}

export interface KeyRecord {
  keyId: string;
  keyBase64: string;
  status: 'active' | 'retired';
  createdAt: string;
}

export interface KeystoreFileSchema {
  version: '1.0.0';
  keys: KeyRecord[];
}

export interface ResolvedBackupKey {
  keyId: string;
  encryptionKey: Buffer;
  manifestMacKey: Buffer;
  status: 'active' | 'retired';
  createdAt: string;
}

function deriveMacKey(encryptionKey: Buffer): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    encryptionKey,
    Buffer.from('suvra-b09-manifest-salt-v1', 'utf8'),
    Buffer.from('suvra-b09-manifest-hmac-sha256', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

function decodeKeyBytes(keyId: string, keyBase64: string): Buffer {
  let buf: Buffer;
  try {
    buf = Buffer.from(keyBase64.trim(), 'base64');
  } catch {
    throw new BackupKeyError('INVALID_KEY_FORMAT', `Key "${keyId}" is not valid base64.`);
  }
  if (buf.length !== 32) {
    throw new BackupKeyError(
      'INVALID_KEY_LENGTH',
      `Key "${keyId}" must be exactly 32 bytes (256 bits) for AES-256-GCM; got ${buf.length} bytes.`
    );
  }
  return buf;
}

export interface KeyManager {
  getActiveKey: (expectedKeyId?: string) => ResolvedBackupKey;
  getKeyById: (keyId: string) => ResolvedBackupKey;
  listKeyMetadata: () => Array<{ keyId: string; status: 'active' | 'retired'; createdAt: string }>;
  rotateKey: (newKeyId: string) => ResolvedBackupKey;
}

export function generateRandomAes256KeyBase64(): string {
  return crypto.randomBytes(32).toString('base64');
}

export function createInMemoryKeyManager(initialKeys?: KeyRecord[]): KeyManager {
  const map = new Map<string, { record: KeyRecord; resolved: ResolvedBackupKey }>();

  function putRecord(record: KeyRecord) {
    const encryptionKey = decodeKeyBytes(record.keyId, record.keyBase64);
    const manifestMacKey = deriveMacKey(encryptionKey);
    map.set(record.keyId, {
      record: { ...record },
      resolved: {
        keyId: record.keyId,
        encryptionKey,
        manifestMacKey,
        status: record.status,
        createdAt: record.createdAt,
      },
    });
  }

  if (initialKeys && initialKeys.length > 0) {
    for (const rec of initialKeys) {
      putRecord(rec);
    }
  } else {
    putRecord({
      keyId: 'suvra-backup-key-v1',
      keyBase64: generateRandomAes256KeyBase64(),
      status: 'active',
      createdAt: new Date().toISOString(),
    });
  }

  return {
    getActiveKey(expectedKeyId) {
      if (expectedKeyId) {
        const found = map.get(expectedKeyId);
        if (!found) {
          throw new BackupKeyError(
            'KEY_NOT_FOUND',
            `Configured encryption key "${expectedKeyId}" does not exist in keystore.`
          );
        }
        return found.resolved;
      }
      for (const item of map.values()) {
        if (item.record.status === 'active') {
          return item.resolved;
        }
      }
      throw new BackupKeyError('NO_ACTIVE_KEY', 'No active backup encryption key exists.');
    },
    getKeyById(keyId) {
      const found = map.get(keyId);
      if (!found) {
        throw new BackupKeyError(
          'KEY_NOT_FOUND',
          `Decryption/verification key "${keyId}" is missing from keystore.`
        );
      }
      return found.resolved;
    },
    listKeyMetadata() {
      return Array.from(map.values()).map(({ record }) => ({
        keyId: record.keyId,
        status: record.status,
        createdAt: record.createdAt,
      }));
    },
    rotateKey(newKeyId) {
      if (!/^[a-zA-Z0-9._-]{3,64}$/.test(newKeyId)) {
        throw new BackupKeyError('INVALID_KEY_ID', `Invalid rotated keyId "${newKeyId}".`);
      }
      if (map.has(newKeyId)) {
        throw new BackupKeyError('DUPLICATE_KEY_ID', `Key "${newKeyId}" already exists.`);
      }
      for (const entry of map.values()) {
        entry.record.status = 'retired';
        entry.resolved.status = 'retired';
      }
      const next: KeyRecord = {
        keyId: newKeyId,
        keyBase64: generateRandomAes256KeyBase64(),
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      putRecord(next);
      return map.get(newKeyId)!.resolved;
    },
  };
}

export function assertKeystoreSeparateCustody(keystorePath: string, vaultDir: string): void {
  const resolvedKeystore = path.resolve(keystorePath);
  const resolvedVault = path.resolve(vaultDir);
  if (
    resolvedKeystore === resolvedVault ||
    resolvedKeystore.startsWith(`${resolvedVault}${path.sep}`)
  ) {
    throw new PathSafetyError(
      'Separate custody violation: Keystore cannot be stored inside the backup vault directory.'
    );
  }
}

export function loadOrCreateFileKeyManager(
  keystorePath: string,
  options?: { createIfMissing?: boolean; activeKeyId?: string; vaultDirForCustodyCheck?: string }
): KeyManager {
  const resolved = path.resolve(keystorePath);
  if (options?.vaultDirForCustodyCheck) {
    assertKeystoreSeparateCustody(resolved, options.vaultDirForCustodyCheck);
  }
  assertNoSymlinksAlongPath(resolved);

  let data: KeystoreFileSchema;
  if (!fs.existsSync(resolved)) {
    if (!options?.createIfMissing) {
      throw new BackupKeyError('KEYSTORE_NOT_FOUND', `Keystore file not found: "${resolved}".`);
    }
    const parent = path.dirname(resolved);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    data = {
      version: '1.0.0',
      keys: [
        {
          keyId: options?.activeKeyId ?? 'suvra-backup-key-v1',
          keyBase64: generateRandomAes256KeyBase64(),
          status: 'active',
          createdAt: new Date().toISOString(),
        },
      ],
    };
    fs.writeFileSync(resolved, JSON.stringify(data, null, 2), { mode: 0o600 });
  } else {
    const raw = fs.readFileSync(resolved, 'utf8');
    data = JSON.parse(raw) as KeystoreFileSchema;
    if (data.version !== '1.0.0' || !Array.isArray(data.keys) || data.keys.length === 0) {
      throw new BackupKeyError('INVALID_KEYSTORE', 'Malformed keystore schema.');
    }
  }

  const mem = createInMemoryKeyManager(data.keys);

  return {
    getActiveKey: mem.getActiveKey,
    getKeyById: mem.getKeyById,
    listKeyMetadata: mem.listKeyMetadata,
    rotateKey(newKeyId) {
      const rotated = mem.rotateKey(newKeyId);
      const updatedKeys: KeyRecord[] = data.keys.map((k) => ({ ...k, status: 'retired' as const }));
      updatedKeys.push({
        keyId: rotated.keyId,
        keyBase64: rotated.encryptionKey.toString('base64'),
        status: 'active',
        createdAt: rotated.createdAt,
      });
      data = { version: '1.0.0', keys: updatedKeys };
      const tmp = `${resolved}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, resolved);
      return rotated;
    },
  };
}
