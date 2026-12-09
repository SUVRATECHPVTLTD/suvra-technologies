import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { ResolvedBackupKey } from './keyManager';

export type EncryptionScope = 'd1' | 'public_cms' | 'private_attachments' | 'manifest_inventory';

const MAGIC = Buffer.from('SB09', 'ascii');
const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MiB bounded streaming chunks

export class BackupCryptoError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupCryptoError';
    this.code = code;
  }
}

export interface EncryptArtifactOptions {
  artifactId: string;
  scope: EncryptionScope;
  key: ResolvedBackupKey;
  compress?: boolean;
  chunkSizeBytes?: number;
}

export interface EncryptArtifactResult {
  envelopeBytes: Buffer;
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  chunkSizeBytes: number;
  chunkCount: number;
  plaintextBytes: number;
  ciphertextBytes: number;
  plaintextSha256: string;
  ciphertextSha256: string;
}

export interface DecryptArtifactOptions {
  expectedArtifactId: string;
  expectedScope: EncryptionScope;
  resolveKey: (keyId: string) => ResolvedBackupKey;
}

export interface DecryptArtifactResult {
  plaintext: Buffer;
  keyId: string;
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  chunkCount: number;
  plaintextSha256: string;
}

const SCOPE_TO_BYTE: Record<EncryptionScope, number> = {
  d1: 1,
  public_cms: 2,
  private_attachments: 3,
  manifest_inventory: 4,
};

const BYTE_TO_SCOPE: Record<number, EncryptionScope> = {
  1: 'd1',
  2: 'public_cms',
  3: 'private_attachments',
  4: 'manifest_inventory',
};

function buildChunkAad(params: {
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  keyId: string;
  artifactId: string;
  scope: EncryptionScope;
  chunkIndex: number;
  isFinal: boolean;
}): Buffer {
  return Buffer.from(
    `suvra-b09|${params.envelopeVersion}|${params.compression}|${params.keyId}|${params.artifactId}|${params.scope}|chunk=${params.chunkIndex}|final=${
      params.isFinal ? '1' : '0'
    }`,
    'utf8'
  );
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function encryptArtifact(plaintextInput: Buffer, options: EncryptArtifactOptions): EncryptArtifactResult {
  if (options.key.encryptionKey.length !== 32) {
    throw new BackupCryptoError('INVALID_KEY_LENGTH', 'AES-256-GCM requires a 32-byte key.');
  }
  const chunkSizeBytes = Math.max(1024, Math.min(4 * 1024 * 1024, options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE));
  const useCompression = options.compress ?? false;
  const compression: 'gzip' | 'none' = useCompression ? 'gzip' : 'none';

  const plaintextSha256 = sha256Hex(plaintextInput);
  const payloadToEncrypt = useCompression ? zlib.gzipSync(plaintextInput, { level: 6 }) : plaintextInput;

  const envelopeVersion: 'v1' | 'v1-chunked' =
    payloadToEncrypt.length > chunkSizeBytes ? 'v1-chunked' : 'v1';

  const chunks: Buffer[] = [];
  if (payloadToEncrypt.length === 0) {
    chunks.push(Buffer.alloc(0));
  } else {
    for (let offset = 0; offset < payloadToEncrypt.length; offset += chunkSizeBytes) {
      chunks.push(payloadToEncrypt.subarray(offset, Math.min(payloadToEncrypt.length, offset + chunkSizeBytes)));
    }
  }

  const keyIdBytes = Buffer.from(options.key.keyId, 'utf8');
  const artifactIdBytes = Buffer.from(options.artifactId, 'utf8');
  if (keyIdBytes.length === 0 || keyIdBytes.length > 255) {
    throw new BackupCryptoError('INVALID_KEY_ID', 'keyId length must be 1..255 bytes.');
  }
  if (artifactIdBytes.length === 0 || artifactIdBytes.length > 255) {
    throw new BackupCryptoError('INVALID_ARTIFACT_ID', 'artifactId length must be 1..255 bytes.');
  }

  const headerParts: Buffer[] = [];
  const prefix = Buffer.alloc(4 + 1 + 1 + 1 + 1);
  MAGIC.copy(prefix, 0);
  prefix[4] = envelopeVersion === 'v1-chunked' ? 2 : 1;
  prefix[5] = compression === 'gzip' ? 1 : 0;
  prefix[6] = SCOPE_TO_BYTE[options.scope];
  prefix[7] = keyIdBytes.length;
  headerParts.push(prefix, keyIdBytes);

  const artLenBuf = Buffer.alloc(1);
  artLenBuf[0] = artifactIdBytes.length;
  headerParts.push(artLenBuf, artifactIdBytes);

  const countsBuf = Buffer.alloc(8);
  countsBuf.writeUInt32BE(chunkSizeBytes, 0);
  countsBuf.writeUInt32BE(chunks.length, 4);
  headerParts.push(countsBuf);

  const encryptedChunks: Buffer[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    const isFinal = i === chunks.length - 1;
    const iv = crypto.randomBytes(12); // CSPRNG unique 96-bit nonce per chunk
    const cipher = crypto.createCipheriv('aes-256-gcm', options.key.encryptionKey, iv);
    const aad = buildChunkAad({
      envelopeVersion,
      compression,
      keyId: options.key.keyId,
      artifactId: options.artifactId,
      scope: options.scope,
      chunkIndex: i,
      isFinal,
    });
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(chunk), cipher.final()]);
    const tag = cipher.getAuthTag();

    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(encrypted.length, 0);
    encryptedChunks.push(iv, lenBuf, tag, encrypted);
  }

  const envelopeBytes = Buffer.concat([...headerParts, ...encryptedChunks]);
  return {
    envelopeBytes,
    envelopeVersion,
    compression,
    chunkSizeBytes,
    chunkCount: chunks.length,
    plaintextBytes: plaintextInput.length,
    ciphertextBytes: envelopeBytes.length,
    plaintextSha256,
    ciphertextSha256: sha256Hex(envelopeBytes),
  };
}

export function decryptArtifact(envelopeBytes: Buffer, options: DecryptArtifactOptions): DecryptArtifactResult {
  if (envelopeBytes.length < 20 || !envelopeBytes.subarray(0, 4).equals(MAGIC)) {
    throw new BackupCryptoError('INVALID_ENVELOPE_MAGIC', 'Corrupt or unrecognized backup envelope header.');
  }

  let offset = 4;
  const envByte = envelopeBytes[offset++];
  const compByte = envelopeBytes[offset++];
  const scopeByte = envelopeBytes[offset++];
  const keyIdLen = envelopeBytes[offset++] ?? 0;

  const envelopeVersion: 'v1' | 'v1-chunked' | undefined =
    envByte === 1 ? 'v1' : envByte === 2 ? 'v1-chunked' : undefined;
  const compression: 'gzip' | 'none' | undefined =
    compByte === 0 ? 'none' : compByte === 1 ? 'gzip' : undefined;
  const scope = scopeByte !== undefined ? BYTE_TO_SCOPE[scopeByte] : undefined;

  if (!envelopeVersion || !compression || !scope || keyIdLen === 0 || offset + keyIdLen + 9 > envelopeBytes.length) {
    throw new BackupCryptoError('MALFORMED_ENVELOPE_HEADER', 'Malformed encrypted backup envelope header.');
  }

  if (scope !== options.expectedScope) {
    throw new BackupCryptoError(
      'SCOPE_MISMATCH',
      `Scope mismatch: envelope is "${scope}", expected "${options.expectedScope}".`
    );
  }

  const keyId = envelopeBytes.subarray(offset, offset + keyIdLen).toString('utf8');
  offset += keyIdLen;

  const artIdLen = envelopeBytes[offset++] ?? 0;
  if (artIdLen === 0 || offset + artIdLen + 8 > envelopeBytes.length) {
    throw new BackupCryptoError('MALFORMED_ENVELOPE_HEADER', 'Malformed artifact ID in encrypted header.');
  }
  const artifactId = envelopeBytes.subarray(offset, offset + artIdLen).toString('utf8');
  offset += artIdLen;

  if (artifactId !== options.expectedArtifactId) {
    throw new BackupCryptoError(
      'ARTIFACT_SUBSTITUTION_DETECTED',
      `Artifact ID mismatch: envelope "${artifactId}" != expected "${options.expectedArtifactId}".`
    );
  }

  const chunkSizeBytes = envelopeBytes.readUInt32BE(offset);
  offset += 4;
  const chunkCount = envelopeBytes.readUInt32BE(offset);
  offset += 4;

  if (chunkSizeBytes < 1024 || chunkCount === 0 || chunkCount > 100_000) {
    throw new BackupCryptoError('INVALID_CHUNK_METADATA', 'Invalid chunk size or count in encrypted envelope.');
  }

  const key = options.resolveKey(keyId);
  const decryptedParts: Buffer[] = [];

  for (let i = 0; i < chunkCount; i += 1) {
    if (offset + 12 + 4 + 16 > envelopeBytes.length) {
      throw new BackupCryptoError(
        'TRUNCATED_ENVELOPE',
        `Envelope truncated before chunk ${i} header completed.`
      );
    }
    const iv = envelopeBytes.subarray(offset, offset + 12);
    offset += 12;
    const cipherLen = envelopeBytes.readUInt32BE(offset);
    offset += 4;
    const tag = envelopeBytes.subarray(offset, offset + 16);
    offset += 16;

    if (offset + cipherLen > envelopeBytes.length) {
      throw new BackupCryptoError(
        'TRUNCATED_CHUNK_PAYLOAD',
        `Envelope truncated inside chunk ${i} ciphertext payload.`
      );
    }
    const ciphertext = envelopeBytes.subarray(offset, offset + cipherLen);
    offset += cipherLen;

    const isFinal = i === chunkCount - 1;
    const aad = buildChunkAad({
      envelopeVersion,
      compression,
      keyId,
      artifactId,
      scope,
      chunkIndex: i,
      isFinal,
    });

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key.encryptionKey, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const plainChunk = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      decryptedParts.push(plainChunk);
    } catch {
      throw new BackupCryptoError(
        'AUTH_VERIFICATION_FAILED',
        `AES-256-GCM authentication failed at chunk ${i} (tampered data, wrong key, or chunk order/finality violation).`
      );
    }
  }

  if (offset !== envelopeBytes.length) {
    throw new BackupCryptoError('TRAILING_UNAUTHENTICATED_BYTES', 'Unexpected trailing bytes after final chunk.');
  }

  const assembled = Buffer.concat(decryptedParts);
  const plaintext = compression === 'gzip' ? zlib.gunzipSync(assembled) : assembled;

  return {
    plaintext,
    keyId,
    envelopeVersion,
    compression,
    chunkCount,
    plaintextSha256: sha256Hex(plaintext),
  };
}
