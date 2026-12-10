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

export interface AuthorizationKeyRecord {
  authorizationKeyId: string;
  keyBase64: string;
  environment: 'local' | 'staging' | 'production';
  purpose: 'reconciliation_authorization';
  status: 'active' | 'retired' | 'revoked';
  createdAt: string;
  revokedAt?: string;
  revocationReason?: string;
}

export interface AuthorizationKeystoreSchema {
  version: '1.0.0';
  keys: AuthorizationKeyRecord[];
}

export interface ResolvedAuthorizationKey {
  authorizationKeyId: string;
  hmacKey: Buffer;
  environment: 'local' | 'staging' | 'production';
  purpose: 'reconciliation_authorization';
  status: 'active' | 'retired' | 'revoked';
  createdAt: string;
  revokedAt?: string;
}

export interface AuthorizationAuthority {
  getActiveSigningKey: (
    environment: 'local' | 'staging' | 'production',
    expectedKeyId?: string
  ) => ResolvedAuthorizationKey;
  verifyAuthorityKey: (
    authorizationKeyId: string,
    expectedEnvironment: 'local' | 'staging' | 'production'
  ) => ResolvedAuthorizationKey;
  rotateKey: (
    newKeyId: string,
    environment: 'local' | 'staging' | 'production'
  ) => ResolvedAuthorizationKey;
  revokeKey: (authorizationKeyId: string, reason?: string) => void;
  listKeyMetadata: () => Array<{
    authorizationKeyId: string;
    environment: 'local' | 'staging' | 'production';
    purpose: 'reconciliation_authorization';
    status: 'active' | 'retired' | 'revoked';
    createdAt: string;
    revokedAt?: string;
  }>;
}

function deriveAuthorizationMacKey(rawSecret: Buffer, environment: string): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    rawSecret,
    Buffer.from(`suvra-b10-auth-salt-v1:${environment}`, 'utf8'),
    Buffer.from('suvra-b10-reconciliation-authorization-hmac-sha256', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function createInMemoryAuthorizationAuthority(
  initialKeys?: AuthorizationKeyRecord[],
  defaultEnvironment: 'local' | 'staging' | 'production' = 'local'
): AuthorizationAuthority {
  const map = new Map<string, { record: AuthorizationKeyRecord; resolved: ResolvedAuthorizationKey }>();

  function putRecord(record: AuthorizationKeyRecord) {
    if (record.purpose !== 'reconciliation_authorization') {
      throw new BackupKeyError(
        'INVALID_AUTH_KEY_PURPOSE',
        `Authorization key "${record.authorizationKeyId}" has invalid purpose.`
      );
    }
    const raw = decodeKeyBytes(record.authorizationKeyId, record.keyBase64);
    const hmacKey = deriveAuthorizationMacKey(raw, record.environment);
    map.set(record.authorizationKeyId, {
      record: { ...record },
      resolved: {
        authorizationKeyId: record.authorizationKeyId,
        hmacKey,
        environment: record.environment,
        purpose: record.purpose,
        status: record.status,
        createdAt: record.createdAt,
        ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
      },
    });
  }

  if (initialKeys && initialKeys.length > 0) {
    for (const rec of initialKeys) {
      putRecord(rec);
    }
  } else {
    putRecord({
      authorizationKeyId: `suvra-auth-${defaultEnvironment}-v1`,
      keyBase64: generateRandomAes256KeyBase64(),
      environment: defaultEnvironment,
      purpose: 'reconciliation_authorization',
      status: 'active',
      createdAt: new Date().toISOString(),
    });
  }

  return {
    getActiveSigningKey(environment, expectedKeyId) {
      if (expectedKeyId) {
        const found = map.get(expectedKeyId);
        if (!found) {
          throw new BackupKeyError(
            'AUTH_KEY_NOT_FOUND',
            `Authorization key "${expectedKeyId}" does not exist.`
          );
        }
        if (found.record.status === 'revoked') {
          throw new BackupKeyError(
            'AUTH_KEY_REVOKED',
            `Authorization key "${expectedKeyId}" has been revoked.`
          );
        }
        if (found.record.environment !== environment) {
          throw new BackupKeyError(
            'AUTH_KEY_ENVIRONMENT_MISMATCH',
            `Authorization key "${expectedKeyId}" is scoped to "${found.record.environment}", not "${environment}".`
          );
        }
        if (found.record.status !== 'active') {
          throw new BackupKeyError(
            'AUTH_KEY_NOT_ACTIVE',
            `Authorization key "${expectedKeyId}" is "${found.record.status}" and cannot sign new ledgers.`
          );
        }
        return found.resolved;
      }
      for (const item of map.values()) {
        if (item.record.status === 'active' && item.record.environment === environment) {
          return item.resolved;
        }
      }
      throw new BackupKeyError(
        'NO_ACTIVE_AUTH_KEY',
        `No active reconciliation authorization key exists for environment "${environment}".`
      );
    },
    verifyAuthorityKey(authorizationKeyId, expectedEnvironment) {
      const found = map.get(authorizationKeyId);
      if (!found) {
        throw new BackupKeyError(
          'AUTH_KEY_NOT_FOUND',
          `Authorization key "${authorizationKeyId}" is not recognized by trusted signing authority.`
        );
      }
      if (found.record.purpose !== 'reconciliation_authorization') {
        throw new BackupKeyError(
          'INVALID_AUTH_KEY_PURPOSE',
          `Key "${authorizationKeyId}" is not authorized for recovery reconciliation signing.`
        );
      }
      if (found.record.status === 'revoked') {
        throw new BackupKeyError(
          'AUTH_KEY_REVOKED',
          `Authorization key "${authorizationKeyId}" has been revoked and cannot verify recovery ledgers.`
        );
      }
      if (found.record.environment !== expectedEnvironment) {
        throw new BackupKeyError(
          'AUTH_KEY_ENVIRONMENT_MISMATCH',
          `Authorization key "${authorizationKeyId}" is scoped to "${found.record.environment}", rejected in "${expectedEnvironment}".`
        );
      }
      return found.resolved;
    },
    rotateKey(newKeyId, environment) {
      if (!/^[a-zA-Z0-9._-]{3,64}$/.test(newKeyId)) {
        throw new BackupKeyError('INVALID_KEY_ID', `Invalid rotated authorizationKeyId "${newKeyId}".`);
      }
      if (map.has(newKeyId)) {
        throw new BackupKeyError('DUPLICATE_KEY_ID', `Authorization key "${newKeyId}" already exists.`);
      }
      for (const entry of map.values()) {
        if (entry.record.environment === environment && entry.record.status === 'active') {
          entry.record.status = 'retired';
          entry.resolved.status = 'retired';
        }
      }
      const next: AuthorizationKeyRecord = {
        authorizationKeyId: newKeyId,
        keyBase64: generateRandomAes256KeyBase64(),
        environment,
        purpose: 'reconciliation_authorization',
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      putRecord(next);
      return map.get(newKeyId)!.resolved;
    },
    revokeKey(authorizationKeyId, reason = 'Revoked by Owner authority') {
      const found = map.get(authorizationKeyId);
      if (!found) {
        throw new BackupKeyError(
          'AUTH_KEY_NOT_FOUND',
          `Authorization key "${authorizationKeyId}" does not exist.`
        );
      }
      const nowIso = new Date().toISOString();
      found.record.status = 'revoked';
      found.record.revokedAt = nowIso;
      found.record.revocationReason = reason;
      found.resolved.status = 'revoked';
      found.resolved.revokedAt = nowIso;
    },
    listKeyMetadata() {
      return Array.from(map.values()).map(({ record }) => ({
        authorizationKeyId: record.authorizationKeyId,
        environment: record.environment,
        purpose: record.purpose,
        status: record.status,
        createdAt: record.createdAt,
        ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
      }));
    },
  };
}

export function assertAuthKeystoreSeparateCustody(
  authKeystorePath: string,
  options: { vaultDir?: string; backupKeystorePath?: string }
): void {
  const resolvedAuth = path.resolve(authKeystorePath);
  if (options.vaultDir) {
    assertKeystoreSeparateCustody(resolvedAuth, options.vaultDir);
  }
  if (options.backupKeystorePath) {
    const resolvedBackupKs = path.resolve(options.backupKeystorePath);
    if (resolvedAuth === resolvedBackupKs) {
      throw new PathSafetyError(
        'Separate custody violation: Reconciliation authorization keystore must be separate from backup encryption keystore.'
      );
    }
  }
}

export function loadOrCreateAuthorizationKeystore(
  authKeystorePath: string,
  options: {
    createIfMissing?: boolean;
    environment?: 'local' | 'staging' | 'production';
    activeKeyId?: string;
    vaultDirForCustodyCheck?: string;
    backupKeystorePathForCustodyCheck?: string;
  } = {}
): AuthorizationAuthority {
  const resolved = path.resolve(authKeystorePath);
  const env = options.environment ?? 'local';
  assertAuthKeystoreSeparateCustody(resolved, {
    ...(options.vaultDirForCustodyCheck ? { vaultDir: options.vaultDirForCustodyCheck } : {}),
    ...(options.backupKeystorePathForCustodyCheck
      ? { backupKeystorePath: options.backupKeystorePathForCustodyCheck }
      : {}),
  });
  assertNoSymlinksAlongPath(resolved);

  let data: AuthorizationKeystoreSchema;
  if (!fs.existsSync(resolved)) {
    if (!options.createIfMissing) {
      throw new BackupKeyError(
        'AUTH_KEYSTORE_NOT_FOUND',
        `Authorization keystore file not found: "${resolved}".`
      );
    }
    const parent = path.dirname(resolved);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    data = {
      version: '1.0.0',
      keys: [
        {
          authorizationKeyId: options.activeKeyId ?? `suvra-auth-${env}-v1`,
          keyBase64: generateRandomAes256KeyBase64(),
          environment: env,
          purpose: 'reconciliation_authorization',
          status: 'active',
          createdAt: new Date().toISOString(),
        },
      ],
    };
    fs.writeFileSync(resolved, JSON.stringify(data, null, 2), { mode: 0o600 });
  } else {
    const raw = fs.readFileSync(resolved, 'utf8');
    data = JSON.parse(raw) as AuthorizationKeystoreSchema;
    if (data.version !== '1.0.0' || !Array.isArray(data.keys) || data.keys.length === 0) {
      throw new BackupKeyError('INVALID_AUTH_KEYSTORE', 'Malformed authorization keystore schema.');
    }
  }

  let mem = createInMemoryAuthorizationAuthority(data.keys, env);

  const persist = () => {
    const tmp = `${resolved}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, resolved);
  };

  return {
    getActiveSigningKey: (targetEnv, expectedKeyId) => mem.getActiveSigningKey(targetEnv, expectedKeyId),
    verifyAuthorityKey: (authorizationKeyId, expectedEnvironment) =>
      mem.verifyAuthorityKey(authorizationKeyId, expectedEnvironment),
    listKeyMetadata: () => mem.listKeyMetadata(),
    rotateKey(newKeyId, rotateEnv) {
      if (!/^[a-zA-Z0-9._-]{3,64}$/.test(newKeyId)) {
        throw new BackupKeyError('INVALID_KEY_ID', `Invalid rotated authorizationKeyId "${newKeyId}".`);
      }
      if (data.keys.some((k) => k.authorizationKeyId === newKeyId)) {
        throw new BackupKeyError('DUPLICATE_KEY_ID', `Authorization key "${newKeyId}" already exists.`);
      }
      data.keys = data.keys.map((k) =>
        k.environment === rotateEnv && k.status === 'active' ? { ...k, status: 'retired' as const } : k
      );
      const createdAt = new Date().toISOString();
      data.keys.push({
        authorizationKeyId: newKeyId,
        keyBase64: generateRandomAes256KeyBase64(),
        environment: rotateEnv,
        purpose: 'reconciliation_authorization',
        status: 'active',
        createdAt,
      });
      persist();
      mem = createInMemoryAuthorizationAuthority(data.keys, env);
      return mem.verifyAuthorityKey(newKeyId, rotateEnv);
    },
    revokeKey(authorizationKeyId, reason) {
      mem.revokeKey(authorizationKeyId, reason);
      const nowIso = new Date().toISOString();
      data.keys = data.keys.map((k) =>
        k.authorizationKeyId === authorizationKeyId
          ? {
              ...k,
              status: 'revoked' as const,
              revokedAt: nowIso,
              revocationReason: reason ?? 'Revoked by Owner authority',
            }
          : k
      );
      persist();
    },
  };
}

