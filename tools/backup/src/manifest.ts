import crypto from 'node:crypto';
import type { ResolvedBackupKey } from './keyManager';
import type { BackupManifest, SensitiveR2Entry, SignedManifestDocument } from './types';

export class ManifestAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ManifestAuthError';
    this.code = code;
  }
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSortJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalManifestPayload(manifest: BackupManifest): string {
  return JSON.stringify(stableSortJson(manifest));
}

export function computeManifestSha256(doc: SignedManifestDocument): string {
  const canonical = JSON.stringify(stableSortJson({ manifest: doc.manifest, auth: doc.auth }));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function signManifestDocument(
  manifest: BackupManifest,
  key: ResolvedBackupKey
): SignedManifestDocument {
  const canonical = canonicalManifestPayload(manifest);
  const macHex = crypto
    .createHmac('sha256', key.manifestMacKey)
    .update(canonical, 'utf8')
    .digest('hex');

  return {
    manifest,
    auth: {
      algorithm: 'hmac-sha256',
      keyId: key.keyId,
      macHex,
    },
  };
}

export function verifyManifestSignature(
  doc: SignedManifestDocument,
  resolveKey: (keyId: string) => ResolvedBackupKey
): BackupManifest {
  if (!doc || typeof doc !== 'object' || !doc.manifest || !doc.auth) {
    throw new ManifestAuthError('MALFORMED_MANIFEST', 'Signed manifest envelope is incomplete.');
  }
  if (doc.manifest.manifestFormatVersion !== '1.0.0') {
    throw new ManifestAuthError(
      'UNSUPPORTED_MANIFEST_VERSION',
      `Unsupported manifestFormatVersion "${String(doc.manifest.manifestFormatVersion)}".`
    );
  }
  if (doc.auth.algorithm !== 'hmac-sha256' || !/^[a-f0-9]{64}$/.test(doc.auth.macHex)) {
    throw new ManifestAuthError('INVALID_MANIFEST_AUTH', 'Invalid manifest authentication metadata.');
  }

  const key = resolveKey(doc.auth.keyId);
  const canonical = canonicalManifestPayload(doc.manifest);
  const expectedMacHex = crypto
    .createHmac('sha256', key.manifestMacKey)
    .update(canonical, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(doc.auth.macHex, 'hex');
  const expectedBuf = Buffer.from(expectedMacHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new ManifestAuthError(
      'MANIFEST_TAMPER_DETECTED',
      'Manifest HMAC-SHA256 authentication failed (manifest was modified or signed with a different key).'
    );
  }

  return doc.manifest;
}

export interface EncryptedInventoryPayload {
  backupId: string;
  createdAt: string;
  entries: SensitiveR2Entry[];
}
