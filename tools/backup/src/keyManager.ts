import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  PathSafetyError,
  readFileNoFollow,
  writeFileExclusiveOrAtomic,
} from './pathSafety';
import type {
  AuthorizationKeyAlgorithm,
  AuthorizationKeyPurpose,
  RuntimeEnvironment,
} from './types';

export const ALLOWED_AUTH_KEY_PURPOSES: ReadonlySet<AuthorizationKeyPurpose> = new Set([
  'reconciliation_authorization',
  'provider_usage_evidence',
  'application_recovery_evidence',
  'reopening_authorization',
]);

export const MAX_KEYSTORE_BYTES = 1 * 1024 * 1024; // 1 MiB bounded keystore read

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
      `Key "${keyId}" must be exactly 32 bytes (256 bits); got ${buf.length} bytes.`
    );
  }
  return buf;
}

function constantTimeBufferMatches(a: Buffer, b: Buffer): boolean {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function assertExistingKeystoreFileSecurity(resolvedPath: string): void {
  assertNoSymlinksAlongPath(resolvedPath);
  const st = lstatIfExists(resolvedPath);
  if (!st) {
    return;
  }
  if (st.isSymbolicLink()) {
    throw new PathSafetyError(`Refusing symlinked keystore path: "${resolvedPath}".`, 'SYMLINK_REJECTED');
  }
  if (!st.isFile()) {
    throw new PathSafetyError(`Keystore path must be a regular file: "${resolvedPath}".`);
  }
  if (st.nlink > 1) {
    throw new PathSafetyError(
      `Refusing hard-linked keystore file (nlink=${st.nlink}): "${resolvedPath}".`,
      'HARDLINK_REJECTED'
    );
  }
  if (st.size > MAX_KEYSTORE_BYTES) {
    throw new PathSafetyError(
      `Keystore file "${resolvedPath}" size (${st.size} B) exceeds limit (${MAX_KEYSTORE_BYTES} B).`,
      'FILE_SIZE_LIMIT_EXCEEDED'
    );
  }
  if ((st.mode & 0o077) !== 0) {
    throw new BackupKeyError(
      'INSECURE_KEYSTORE_PERMISSIONS',
      `Keystore file "${resolvedPath}" has permissive mode 0o${(st.mode & 0o777).toString(8)}; require owner-only (0o600 or 0o400).`
    );
  }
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

export function generateEd25519AuthorizationKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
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
  options?: {
    createIfMissing?: boolean;
    activeKeyId?: string;
    vaultDirForCustodyCheck?: string;
    environment?: RuntimeEnvironment;
  }
): KeyManager {
  const resolved = path.resolve(keystorePath);
  if (options?.vaultDirForCustodyCheck) {
    assertKeystoreSeparateCustody(resolved, options.vaultDirForCustodyCheck);
  }
  assertNoSymlinksAlongPath(resolved);

  let data: KeystoreFileSchema;
  if (!fs.existsSync(resolved)) {
    if (options?.environment === 'production' && options?.createIfMissing) {
      throw new BackupKeyError(
        'PRODUCTION_KEY_AUTOGENERATION_FORBIDDEN',
        'Automatic generation of production backup encryption keys is forbidden; provision explicitly.'
      );
    }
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
    writeFileExclusiveOrAtomic(resolved, JSON.stringify(data, null, 2), 0o600);
  } else {
    assertExistingKeystoreFileSecurity(resolved);
    const raw = readFileNoFollow(resolved, MAX_KEYSTORE_BYTES).toString('utf8');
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
      writeFileExclusiveOrAtomic(resolved, JSON.stringify(data, null, 2), 0o600);
      return rotated;
    },
  };
}

export interface AuthorizationKeyRecord {
  authorizationKeyId: string;
  algorithm?: AuthorizationKeyAlgorithm;
  publicKeyPem?: string;
  privateKeyPem?: string;
  keyBase64?: string;
  environment: RuntimeEnvironment;
  purpose: AuthorizationKeyPurpose;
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
  algorithm: AuthorizationKeyAlgorithm;
  canSign: boolean;
  publicKeyPem?: string;
  privateKeyPem?: string;
  hmacKey?: Buffer;
  environment: RuntimeEnvironment;
  purpose: AuthorizationKeyPurpose;
  status: 'active' | 'retired' | 'revoked';
  createdAt: string;
  revokedAt?: string;
}

export interface AuthorizationAuthority {
  getActiveSigningKey: (
    environment: RuntimeEnvironment,
    expectedKeyId?: string,
    expectedPurpose?: AuthorizationKeyPurpose
  ) => ResolvedAuthorizationKey;
  verifyAuthorityKey: (
    authorizationKeyId: string,
    expectedEnvironment: RuntimeEnvironment,
    expectedPurpose?: AuthorizationKeyPurpose
  ) => ResolvedAuthorizationKey;
  rotateKey: (
    newKeyId: string,
    environment: RuntimeEnvironment,
    purpose?: AuthorizationKeyPurpose
  ) => ResolvedAuthorizationKey;
  revokeKey: (authorizationKeyId: string, reason?: string) => void;
  exportVerifierKeyRecords: () => AuthorizationKeyRecord[];
  listKeyMetadata: () => Array<{
    authorizationKeyId: string;
    algorithm: AuthorizationKeyAlgorithm;
    canSign: boolean;
    publicKeyFingerprintSha256?: string;
    environment: RuntimeEnvironment;
    purpose: AuthorizationKeyPurpose;
    status: 'active' | 'retired' | 'revoked';
    createdAt: string;
    revokedAt?: string;
  }>;
}

function deriveAuthorizationMacKey(
  rawSecret: Buffer,
  environment: string,
  purpose: AuthorizationKeyPurpose = 'reconciliation_authorization'
): Buffer {
  const info =
    purpose === 'reconciliation_authorization'
      ? 'suvra-b10-reconciliation-authorization-hmac-sha256'
      : `suvra-b10-${purpose}-hmac-sha256`;
  const derived = crypto.hkdfSync(
    'sha256',
    rawSecret,
    Buffer.from(`suvra-b10-auth-salt-v1:${environment}`, 'utf8'),
    Buffer.from(info, 'utf8'),
    32
  );
  return Buffer.from(derived);
}

function inferAlgorithm(record: AuthorizationKeyRecord): AuthorizationKeyAlgorithm {
  if (record.algorithm === 'ed25519' || record.algorithm === 'hmac-sha256') {
    return record.algorithm;
  }
  if (record.publicKeyPem || record.privateKeyPem) {
    return 'ed25519';
  }
  return 'hmac-sha256';
}

function collectForbiddenBackupMaterial(options: {
  forbiddenBackupKeys?: ResolvedBackupKey[];
  backupKeyManager?: KeyManager;
  backupKeystorePathForCustodyCheck?: string;
}): Buffer[] {
  const materials: Buffer[] = [];
  const addBackupKey = (bk: ResolvedBackupKey) => {
    materials.push(bk.encryptionKey);
    materials.push(bk.manifestMacKey);
    materials.push(deriveMacKey(bk.encryptionKey));
  };

  for (const bk of options.forbiddenBackupKeys ?? []) {
    addBackupKey(bk);
  }
  if (options.backupKeyManager) {
    for (const meta of options.backupKeyManager.listKeyMetadata()) {
      addBackupKey(options.backupKeyManager.getKeyById(meta.keyId));
    }
  }
  if (options.backupKeystorePathForCustodyCheck) {
    const resolvedBk = path.resolve(options.backupKeystorePathForCustodyCheck);
    if (fs.existsSync(resolvedBk)) {
      const bkMgr = loadOrCreateFileKeyManager(resolvedBk, { createIfMissing: false });
      for (const meta of bkMgr.listKeyMetadata()) {
        addBackupKey(bkMgr.getKeyById(meta.keyId));
      }
    }
  }
  return materials;
}

export function assertAuthorizationKeyMaterialIsolated(
  record: AuthorizationKeyRecord,
  forbiddenBackupMaterials: Buffer[]
): void {
  if (!record.keyBase64) {
    return;
  }
  const raw = decodeKeyBytes(record.authorizationKeyId, record.keyBase64);
  const derivedAuth = deriveAuthorizationMacKey(raw, record.environment);
  const derivedAsBackupManifest = deriveMacKey(raw);
  for (const forbidden of forbiddenBackupMaterials) {
    if (
      constantTimeBufferMatches(raw, forbidden) ||
      constantTimeBufferMatches(derivedAuth, forbidden) ||
      constantTimeBufferMatches(derivedAsBackupManifest, forbidden)
    ) {
      throw new BackupKeyError(
        'KEY_MATERIAL_REUSE_REJECTED',
        `Authorization key "${record.authorizationKeyId}" reuses backup encryption or manifest authentication key material across file paths.`
      );
    }
  }
}

export function createInMemoryAuthorizationAuthority(
  initialKeys?: AuthorizationKeyRecord[],
  defaultEnvironment: RuntimeEnvironment = 'local',
  options?: {
    mode?: 'verify-only' | 'sign-and-verify';
    defaultAlgorithm?: AuthorizationKeyAlgorithm;
    defaultPurpose?: AuthorizationKeyPurpose;
    forbiddenBackupKeys?: ResolvedBackupKey[];
    backupKeyManager?: KeyManager;
    forbiddenMaterials?: Buffer[];
  }
): AuthorizationAuthority {
  const map = new Map<string, { record: AuthorizationKeyRecord; resolved: ResolvedAuthorizationKey }>();
  const verifyOnlyMode = options?.mode === 'verify-only';
  const defaultAlgorithm: AuthorizationKeyAlgorithm = options?.defaultAlgorithm ?? 'ed25519';
  const defaultPurpose: AuthorizationKeyPurpose = options?.defaultPurpose ?? 'reconciliation_authorization';
  const forbiddenMaterials = [
    ...(options?.forbiddenMaterials ?? []),
    ...collectForbiddenBackupMaterial({
      ...(options?.forbiddenBackupKeys ? { forbiddenBackupKeys: options.forbiddenBackupKeys } : {}),
      ...(options?.backupKeyManager ? { backupKeyManager: options.backupKeyManager } : {}),
    }),
  ];

  function putRecord(record: AuthorizationKeyRecord) {
    if (!ALLOWED_AUTH_KEY_PURPOSES.has(record.purpose)) {
      throw new BackupKeyError(
        'INVALID_AUTH_KEY_PURPOSE',
        `Authorization key "${record.authorizationKeyId}" has invalid purpose.`
      );
    }
    const algorithm = inferAlgorithm(record);

    if (algorithm === 'ed25519') {
      if (!record.publicKeyPem || typeof record.publicKeyPem !== 'string') {
        throw new BackupKeyError(
          'INVALID_AUTH_KEY_SCHEMA',
          `Ed25519 authorization key "${record.authorizationKeyId}" must include publicKeyPem.`
        );
      }
      // Validate publicKeyPem parses as ed25519
      let pubKeyObj: crypto.KeyObject;
      try {
        pubKeyObj = crypto.createPublicKey(record.publicKeyPem);
      } catch {
        throw new BackupKeyError(
          'INVALID_AUTH_KEY_FORMAT',
          `Authorization key "${record.authorizationKeyId}" contains an invalid Ed25519 public key.`
        );
      }
      if (pubKeyObj.asymmetricKeyType !== 'ed25519') {
        throw new BackupKeyError(
          'INVALID_AUTH_KEY_ALGORITHM',
          `Authorization key "${record.authorizationKeyId}" must use Ed25519.`
        );
      }

      if (record.keyBase64) {
        assertAuthorizationKeyMaterialIsolated(record, forbiddenMaterials);
      }

      let privateKeyPem: string | undefined;
      if (!verifyOnlyMode && record.privateKeyPem) {
        let privObj: crypto.KeyObject;
        try {
          privObj = crypto.createPrivateKey(record.privateKeyPem);
        } catch {
          throw new BackupKeyError(
            'INVALID_AUTH_KEY_FORMAT',
            `Authorization key "${record.authorizationKeyId}" contains an invalid Ed25519 private key.`
          );
        }
        if (privObj.asymmetricKeyType !== 'ed25519') {
          throw new BackupKeyError(
            'INVALID_AUTH_KEY_ALGORITHM',
            `Private key for "${record.authorizationKeyId}" must use Ed25519.`
          );
        }
        const derivedPub = crypto.createPublicKey(privObj).export({ type: 'spki', format: 'der' });
        const declaredPub = pubKeyObj.export({ type: 'spki', format: 'der' });
        if (!constantTimeBufferMatches(Buffer.from(derivedPub), Buffer.from(declaredPub))) {
          throw new BackupKeyError(
            'KEYPAIR_MISMATCH',
            `Authorization key "${record.authorizationKeyId}" privateKeyPem does not match publicKeyPem.`
          );
        }
        privateKeyPem = record.privateKeyPem;
      }

      const sanitizedRecord: AuthorizationKeyRecord = {
        authorizationKeyId: record.authorizationKeyId,
        algorithm: 'ed25519',
        publicKeyPem: record.publicKeyPem,
        ...(privateKeyPem ? { privateKeyPem } : {}),
        environment: record.environment,
        purpose: record.purpose,
        status: record.status,
        createdAt: record.createdAt,
        ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
        ...(record.revocationReason ? { revocationReason: record.revocationReason } : {}),
      };

      map.set(record.authorizationKeyId, {
        record: sanitizedRecord,
        resolved: {
          authorizationKeyId: record.authorizationKeyId,
          algorithm: 'ed25519',
          canSign: Boolean(privateKeyPem) && !verifyOnlyMode && record.status === 'active',
          publicKeyPem: record.publicKeyPem,
          ...(privateKeyPem ? { privateKeyPem } : {}),
          environment: record.environment,
          purpose: record.purpose,
          status: record.status,
          createdAt: record.createdAt,
          ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
        },
      });
      return;
    }

    // Isolated HMAC-SHA256 custody
    if (!record.keyBase64) {
      throw new BackupKeyError(
        'INVALID_AUTH_KEY_SCHEMA',
        `HMAC authorization key "${record.authorizationKeyId}" must include keyBase64.`
      );
    }
    assertAuthorizationKeyMaterialIsolated(record, forbiddenMaterials);
    const raw = decodeKeyBytes(record.authorizationKeyId, record.keyBase64);
    const hmacKey = deriveAuthorizationMacKey(raw, record.environment, record.purpose);

    map.set(record.authorizationKeyId, {
      record: { ...record, algorithm: 'hmac-sha256' },
      resolved: {
        authorizationKeyId: record.authorizationKeyId,
        algorithm: 'hmac-sha256',
        canSign: !verifyOnlyMode && record.status === 'active',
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
    if (defaultAlgorithm === 'ed25519') {
      const pair = generateEd25519AuthorizationKeyPair();
      putRecord({
        authorizationKeyId: `suvra-auth-${defaultEnvironment}-v1`,
        algorithm: 'ed25519',
        publicKeyPem: pair.publicKeyPem,
        ...(verifyOnlyMode ? {} : { privateKeyPem: pair.privateKeyPem }),
        environment: defaultEnvironment,
        purpose: defaultPurpose,
        status: 'active',
        createdAt: new Date().toISOString(),
      });
    } else {
      putRecord({
        authorizationKeyId: `suvra-auth-${defaultEnvironment}-v1`,
        algorithm: 'hmac-sha256',
        keyBase64: generateRandomAes256KeyBase64(),
        environment: defaultEnvironment,
        purpose: defaultPurpose,
        status: 'active',
        createdAt: new Date().toISOString(),
      });
    }
  }

  return {
    getActiveSigningKey(environment, expectedKeyId, expectedPurpose = defaultPurpose) {
      if (verifyOnlyMode) {
        throw new BackupKeyError(
          'SIGNING_CAPABILITY_UNAVAILABLE',
          'Verification-only authorization boundary cannot access signing keys.'
        );
      }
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
        if (found.record.purpose !== expectedPurpose) {
          throw new BackupKeyError(
            'INVALID_AUTH_KEY_PURPOSE',
            `Authorization key "${expectedKeyId}" has purpose "${found.record.purpose}", expected "${expectedPurpose}".`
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
        if (!found.resolved.canSign) {
          throw new BackupKeyError(
            'SIGNING_CAPABILITY_UNAVAILABLE',
            `Authorization key "${expectedKeyId}" contains verification material only and cannot sign.`
          );
        }
        return found.resolved;
      }
      for (const item of map.values()) {
        if (
          item.record.status === 'active' &&
          item.record.environment === environment &&
          item.record.purpose === expectedPurpose
        ) {
          if (!item.resolved.canSign) {
            throw new BackupKeyError(
              'SIGNING_CAPABILITY_UNAVAILABLE',
              `Active key "${item.record.authorizationKeyId}" contains verification material only and cannot sign.`
            );
          }
          return item.resolved;
        }
      }
      throw new BackupKeyError(
        'NO_ACTIVE_AUTH_KEY',
        `No active authorization key with purpose "${expectedPurpose}" exists for environment "${environment}".`
      );
    },
    verifyAuthorityKey(
      authorizationKeyId,
      expectedEnvironment,
      expectedPurpose = 'reconciliation_authorization'
    ) {
      const found = map.get(authorizationKeyId);
      if (!found) {
        throw new BackupKeyError(
          'AUTH_KEY_NOT_FOUND',
          `Authorization key "${authorizationKeyId}" is not recognized by trusted signing authority.`
        );
      }
      if (found.record.purpose !== expectedPurpose) {
        throw new BackupKeyError(
          'INVALID_AUTH_KEY_PURPOSE',
          `Key "${authorizationKeyId}" has purpose "${found.record.purpose}", expected "${expectedPurpose}".`
        );
      }
      if (found.record.status === 'revoked') {
        throw new BackupKeyError(
          'AUTH_KEY_REVOKED',
          `Authorization key "${authorizationKeyId}" has been revoked and cannot verify recovery artifacts.`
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
    rotateKey(newKeyId, environment, purpose = defaultPurpose) {
      if (verifyOnlyMode) {
        throw new BackupKeyError(
          'SIGNING_CAPABILITY_UNAVAILABLE',
          'Verification-only authorization boundary cannot generate/rotate signing keys.'
        );
      }
      if (!ALLOWED_AUTH_KEY_PURPOSES.has(purpose)) {
        throw new BackupKeyError('INVALID_AUTH_KEY_PURPOSE', `Invalid key purpose "${purpose}".`);
      }
      if (!/^[a-zA-Z0-9._-]{3,64}$/.test(newKeyId)) {
        throw new BackupKeyError('INVALID_KEY_ID', `Invalid rotated authorizationKeyId "${newKeyId}".`);
      }
      if (map.has(newKeyId)) {
        throw new BackupKeyError('DUPLICATE_KEY_ID', `Authorization key "${newKeyId}" already exists.`);
      }
      for (const entry of map.values()) {
        if (
          entry.record.environment === environment &&
          entry.record.purpose === purpose &&
          entry.record.status === 'active'
        ) {
          entry.record.status = 'retired';
          entry.resolved.status = 'retired';
          entry.resolved.canSign = false;
        }
      }
      if (defaultAlgorithm === 'ed25519') {
        const pair = generateEd25519AuthorizationKeyPair();
        putRecord({
          authorizationKeyId: newKeyId,
          algorithm: 'ed25519',
          publicKeyPem: pair.publicKeyPem,
          privateKeyPem: pair.privateKeyPem,
          environment,
          purpose,
          status: 'active',
          createdAt: new Date().toISOString(),
        });
      } else {
        putRecord({
          authorizationKeyId: newKeyId,
          algorithm: 'hmac-sha256',
          keyBase64: generateRandomAes256KeyBase64(),
          environment,
          purpose,
          status: 'active',
          createdAt: new Date().toISOString(),
        });
      }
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
      found.resolved.canSign = false;
    },
    exportVerifierKeyRecords() {
      return Array.from(map.values()).map(({ record, resolved }) => {
        if (resolved.algorithm === 'ed25519') {
          return {
            authorizationKeyId: record.authorizationKeyId,
            algorithm: 'ed25519' as const,
            ...(record.publicKeyPem ? { publicKeyPem: record.publicKeyPem } : {}),
            environment: record.environment,
            purpose: record.purpose,
            status: record.status,
            createdAt: record.createdAt,
            ...(record.revokedAt ? { revokedAt: record.revokedAt } : {}),
            ...(record.revocationReason ? { revocationReason: record.revocationReason } : {}),
          };
        }
        throw new BackupKeyError(
          'VERIFIER_EXPORT_REQUIRES_ASYMMETRIC',
          `Key "${record.authorizationKeyId}" uses symmetric HMAC and cannot be exported as a public verifier-only key.`
        );
      });
    },
    listKeyMetadata() {
      return Array.from(map.values()).map(({ record, resolved }) => ({
        authorizationKeyId: record.authorizationKeyId,
        algorithm: resolved.algorithm,
        canSign: resolved.canSign,
        ...(resolved.publicKeyPem
          ? {
              publicKeyFingerprintSha256: crypto
                .createHash('sha256')
                .update(crypto.createPublicKey(resolved.publicKeyPem).export({ type: 'spki', format: 'der' }))
                .digest('hex'),
            }
          : {}),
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

export function writeVerifierOnlyAuthorizationKeystore(
  verifierKeystorePath: string,
  authority: AuthorizationAuthority,
  options?: { vaultDirForCustodyCheck?: string; backupKeystorePathForCustodyCheck?: string }
): void {
  const resolved = path.resolve(verifierKeystorePath);
  assertAuthKeystoreSeparateCustody(resolved, {
    ...(options?.vaultDirForCustodyCheck ? { vaultDir: options.vaultDirForCustodyCheck } : {}),
    ...(options?.backupKeystorePathForCustodyCheck
      ? { backupKeystorePath: options.backupKeystorePathForCustodyCheck }
      : {}),
  });
  assertNoSymlinksAlongPath(resolved);
  const verifierRecords = authority.exportVerifierKeyRecords();
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const schema: AuthorizationKeystoreSchema = {
    version: '1.0.0',
    keys: verifierRecords,
  };
  writeFileExclusiveOrAtomic(resolved, JSON.stringify(schema, null, 2), 0o600);
}

export function loadOrCreateAuthorizationKeystore(
  authKeystorePath: string,
  options: {
    createIfMissing?: boolean;
    environment?: RuntimeEnvironment;
    activeKeyId?: string;
    algorithm?: AuthorizationKeyAlgorithm;
    purpose?: AuthorizationKeyPurpose;
    mode?: 'verify-only' | 'sign-and-verify';
    vaultDirForCustodyCheck?: string;
    backupKeystorePathForCustodyCheck?: string;
    backupKeyManagerForCustodyCheck?: KeyManager;
    forbiddenBackupKeys?: ResolvedBackupKey[];
  } = {}
): AuthorizationAuthority {
  const resolved = path.resolve(authKeystorePath);
  const env = options.environment ?? 'local';
  const algorithm = options.algorithm ?? 'ed25519';
  const defaultPurpose: AuthorizationKeyPurpose = options.purpose ?? 'reconciliation_authorization';

  assertAuthKeystoreSeparateCustody(resolved, {
    ...(options.vaultDirForCustodyCheck ? { vaultDir: options.vaultDirForCustodyCheck } : {}),
    ...(options.backupKeystorePathForCustodyCheck
      ? { backupKeystorePath: options.backupKeystorePathForCustodyCheck }
      : {}),
  });
  assertNoSymlinksAlongPath(resolved);

  const forbiddenMaterials = collectForbiddenBackupMaterial({
    ...(options.forbiddenBackupKeys ? { forbiddenBackupKeys: options.forbiddenBackupKeys } : {}),
    ...(options.backupKeyManagerForCustodyCheck ? { backupKeyManager: options.backupKeyManagerForCustodyCheck } : {}),
    ...(options.backupKeystorePathForCustodyCheck
      ? { backupKeystorePathForCustodyCheck: options.backupKeystorePathForCustodyCheck }
      : {}),
  });

  let data: AuthorizationKeystoreSchema;
  if (!fs.existsSync(resolved)) {
    if (env === 'production' && options.createIfMissing) {
      throw new BackupKeyError(
        'PRODUCTION_KEY_AUTOGENERATION_FORBIDDEN',
        'Automatic generation of production authorization keys is forbidden; provision keys explicitly in separate Owner custody.'
      );
    }
    if (options.mode === 'verify-only' && options.createIfMissing) {
      throw new BackupKeyError(
        'VERIFIER_KEYSTORE_NOT_FOUND',
        `Verification-only keystore cannot be auto-created on missing file "${resolved}".`
      );
    }
    if (!options.createIfMissing) {
      throw new BackupKeyError(
        'AUTH_KEYSTORE_NOT_FOUND',
        `Authorization keystore file not found: "${resolved}".`
      );
    }
    const parent = path.dirname(resolved);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    if (algorithm === 'ed25519') {
      const pair = generateEd25519AuthorizationKeyPair();
      data = {
        version: '1.0.0',
        keys: [
          {
            authorizationKeyId: options.activeKeyId ?? `suvra-auth-${env}-v1`,
            algorithm: 'ed25519',
            publicKeyPem: pair.publicKeyPem,
            privateKeyPem: pair.privateKeyPem,
            environment: env,
            purpose: defaultPurpose,
            status: 'active',
            createdAt: new Date().toISOString(),
          },
        ],
      };
    } else {
      data = {
        version: '1.0.0',
        keys: [
          {
            authorizationKeyId: options.activeKeyId ?? `suvra-auth-${env}-v1`,
            algorithm: 'hmac-sha256',
            keyBase64: generateRandomAes256KeyBase64(),
            environment: env,
            purpose: defaultPurpose,
            status: 'active',
            createdAt: new Date().toISOString(),
          },
        ],
      };
    }
    writeFileExclusiveOrAtomic(resolved, JSON.stringify(data, null, 2), 0o600);
  } else {
    assertExistingKeystoreFileSecurity(resolved);
    const raw = readFileNoFollow(resolved, MAX_KEYSTORE_BYTES).toString('utf8');
    data = JSON.parse(raw) as AuthorizationKeystoreSchema;
    if (data.version !== '1.0.0' || !Array.isArray(data.keys) || data.keys.length === 0) {
      throw new BackupKeyError('INVALID_AUTH_KEYSTORE', 'Malformed authorization keystore schema.');
    }
  }

  let mem = createInMemoryAuthorizationAuthority(data.keys, env, {
    ...(options.mode ? { mode: options.mode } : {}),
    defaultAlgorithm: algorithm,
    defaultPurpose,
    forbiddenMaterials,
  });

  const persist = () => {
    writeFileExclusiveOrAtomic(resolved, JSON.stringify(data, null, 2), 0o600);
  };

  return {
    getActiveSigningKey: (targetEnv, expectedKeyId, expectedPurpose) =>
      mem.getActiveSigningKey(targetEnv, expectedKeyId, expectedPurpose),
    verifyAuthorityKey: (authorizationKeyId, expectedEnvironment, expectedPurpose) =>
      mem.verifyAuthorityKey(authorizationKeyId, expectedEnvironment, expectedPurpose),
    exportVerifierKeyRecords: () => mem.exportVerifierKeyRecords(),
    listKeyMetadata: () => mem.listKeyMetadata(),
    rotateKey(newKeyId, rotateEnv, rotatePurpose = defaultPurpose) {
      if (options.mode === 'verify-only') {
        throw new BackupKeyError(
          'SIGNING_CAPABILITY_UNAVAILABLE',
          'Verification-only keystore boundary cannot rotate or generate signing keys.'
        );
      }
      if (!ALLOWED_AUTH_KEY_PURPOSES.has(rotatePurpose)) {
        throw new BackupKeyError('INVALID_AUTH_KEY_PURPOSE', `Invalid key purpose "${rotatePurpose}".`);
      }
      if (!/^[a-zA-Z0-9._-]{3,64}$/.test(newKeyId)) {
        throw new BackupKeyError('INVALID_KEY_ID', `Invalid rotated authorizationKeyId "${newKeyId}".`);
      }
      if (data.keys.some((k) => k.authorizationKeyId === newKeyId)) {
        throw new BackupKeyError('DUPLICATE_KEY_ID', `Authorization key "${newKeyId}" already exists.`);
      }
      data.keys = data.keys.map((k) =>
        k.environment === rotateEnv && k.purpose === rotatePurpose && k.status === 'active'
          ? { ...k, status: 'retired' as const }
          : k
      );
      const createdAt = new Date().toISOString();
      if (algorithm === 'ed25519') {
        const pair = generateEd25519AuthorizationKeyPair();
        data.keys.push({
          authorizationKeyId: newKeyId,
          algorithm: 'ed25519',
          publicKeyPem: pair.publicKeyPem,
          privateKeyPem: pair.privateKeyPem,
          environment: rotateEnv,
          purpose: rotatePurpose,
          status: 'active',
          createdAt,
        });
      } else {
        data.keys.push({
          authorizationKeyId: newKeyId,
          algorithm: 'hmac-sha256',
          keyBase64: generateRandomAes256KeyBase64(),
          environment: rotateEnv,
          purpose: rotatePurpose,
          status: 'active',
          createdAt,
        });
      }
      persist();
      mem = createInMemoryAuthorizationAuthority(data.keys, env, {
        ...(options.mode ? { mode: options.mode } : {}),
        defaultAlgorithm: algorithm,
        defaultPurpose,
        forbiddenMaterials,
      });
      return mem.verifyAuthorityKey(newKeyId, rotateEnv, rotatePurpose);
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
