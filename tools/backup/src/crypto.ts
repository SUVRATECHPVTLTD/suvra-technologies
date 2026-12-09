import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { ResolvedBackupKey } from './keyManager';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  PathSafetyError,
} from './pathSafety';

export type EncryptionScope = 'd1' | 'public_cms' | 'private_attachments' | 'manifest_inventory';

const MAGIC = Buffer.from('SB09', 'ascii');
const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MiB bounded streaming chunks
const MIN_CHUNK_SIZE = 1024;
const MAX_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB hard chunk cap
const MAX_CHUNK_COUNT = 100_000;
export const DEFAULT_MAX_CRYPTO_BYTES = 268_435_456; // 256 MiB
const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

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
  maxInputBytes?: number;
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

export interface EncryptFileStreamingOptions {
  inputPath: string;
  outputPath: string;
  stagingDir: string;
  artifactId: string;
  scope: EncryptionScope;
  key: ResolvedBackupKey;
  compress?: boolean;
  chunkSizeBytes?: number;
  maxInputBytes?: number;
  signal?: AbortSignal;
}

export type EncryptFileStreamingResult = Omit<EncryptArtifactResult, 'envelopeBytes'> & {
  outputPath: string;
};

export interface DecryptArtifactOptions {
  expectedArtifactId: string;
  expectedScope: EncryptionScope;
  resolveKey: (keyId: string) => ResolvedBackupKey;
  maxOutputBytes?: number;
}

export interface DecryptArtifactResult {
  plaintext: Buffer;
  keyId: string;
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  chunkCount: number;
  plaintextSha256: string;
}

export interface DecryptFileStreamingOptions {
  inputPath: string;
  outputPath: string;
  expectedArtifactId: string;
  expectedScope: EncryptionScope;
  resolveKey: (keyId: string) => ResolvedBackupKey;
  maxOutputBytes?: number;
  signal?: AbortSignal;
}

export interface DecryptFileStreamingResult {
  outputPath: string;
  keyId: string;
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  chunkCount: number;
  plaintextBytes: number;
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
  chunkSizeBytes: number;
  chunkCount: number;
  chunkIndex: number;
  isFinal: boolean;
}): Buffer {
  return Buffer.from(
    `suvra-b09|${params.envelopeVersion}|${params.compression}|${params.keyId}|${params.artifactId}|${params.scope}|cs=${params.chunkSizeBytes}|cc=${params.chunkCount}|chunk=${params.chunkIndex}|final=${
      params.isFinal ? '1' : '0'
    }`,
    'utf8'
  );
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export async function sha256FileStreaming(filePath: string, maxBytes?: number): Promise<{ sha256: string; byteSize: number }> {
  assertNoSymlinksAlongPath(filePath);
  const st = lstatIfExists(filePath);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw new PathSafetyError(`Invalid regular file for streaming SHA-256: "${filePath}".`);
  }
  if (maxBytes !== undefined && st.size > maxBytes) {
    throw new BackupCryptoError(
      'OVERSIZED_INPUT',
      `Input file (${st.size} B) exceeds limit (${maxBytes} B).`
    );
  }
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
  let total = 0;
  try {
    const buf = Buffer.allocUnsafe(65_536);
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (maxBytes !== undefined && total > maxBytes) {
        throw new BackupCryptoError('OVERSIZED_INPUT', `Stream exceeded byte limit (${maxBytes} B).`);
      }
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return { sha256: hash.digest('hex'), byteSize: total };
}

function buildEnvelopeHeaderBytes(params: {
  envelopeVersion: 'v1' | 'v1-chunked';
  compression: 'gzip' | 'none';
  scope: EncryptionScope;
  keyId: string;
  artifactId: string;
  chunkSizeBytes: number;
  chunkCount: number;
}): Buffer {
  const keyIdBytes = Buffer.from(params.keyId, 'utf8');
  const artifactIdBytes = Buffer.from(params.artifactId, 'utf8');
  if (keyIdBytes.length === 0 || keyIdBytes.length > 255) {
    throw new BackupCryptoError('INVALID_KEY_ID', 'keyId length must be 1..255 bytes.');
  }
  if (artifactIdBytes.length === 0 || artifactIdBytes.length > 255) {
    throw new BackupCryptoError('INVALID_ARTIFACT_ID', 'artifactId length must be 1..255 bytes.');
  }

  const prefix = Buffer.alloc(8);
  MAGIC.copy(prefix, 0);
  prefix[4] = params.envelopeVersion === 'v1-chunked' ? 2 : 1;
  prefix[5] = params.compression === 'gzip' ? 1 : 0;
  prefix[6] = SCOPE_TO_BYTE[params.scope];
  prefix[7] = keyIdBytes.length;

  const artLenBuf = Buffer.alloc(1);
  artLenBuf[0] = artifactIdBytes.length;

  const countsBuf = Buffer.alloc(8);
  countsBuf.writeUInt32BE(params.chunkSizeBytes, 0);
  countsBuf.writeUInt32BE(params.chunkCount, 4);

  return Buffer.concat([prefix, keyIdBytes, artLenBuf, artifactIdBytes, countsBuf]);
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new BackupCryptoError('CRYPTO_ABORTED', 'Cryptographic streaming operation aborted.');
  }
}

export async function encryptFileStreaming(
  options: EncryptFileStreamingOptions
): Promise<EncryptFileStreamingResult> {
  checkAborted(options.signal);
  if (options.key.encryptionKey.length !== 32) {
    throw new BackupCryptoError('INVALID_KEY_LENGTH', 'AES-256-GCM requires a 32-byte key.');
  }
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_CRYPTO_BYTES;
  const chunkSizeBytes = Math.max(
    MIN_CHUNK_SIZE,
    Math.min(MAX_CHUNK_SIZE, options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE)
  );
  const useCompression = options.compress ?? false;
  const compression: 'gzip' | 'none' = useCompression ? 'gzip' : 'none';

  assertNoSymlinksAlongPath(options.inputPath);
  assertNoSymlinksAlongPath(options.outputPath);
  assertNoSymlinksAlongPath(options.stagingDir);

  const inStat = lstatIfExists(options.inputPath);
  if (!inStat || inStat.isSymbolicLink() || !inStat.isFile()) {
    throw new PathSafetyError(`Invalid regular input file: "${options.inputPath}".`);
  }
  if (inStat.size > maxInputBytes) {
    throw new BackupCryptoError(
      'OVERSIZED_INPUT',
      `Input artifact (${inStat.size} B) exceeds limit (${maxInputBytes} B).`
    );
  }

  let plaintextSha256 = '';
  let plaintextBytes = 0;
  let sourceToChunkPath = options.inputPath;
  let tempGzPath: string | null = null;

  try {
    if (useCompression) {
      tempGzPath = `${options.stagingDir}/gz-${crypto.randomUUID()}.tmp`;
      const hash = crypto.createHash('sha256');
      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(options.inputPath, { highWaterMark: 65_536 });
        const gz = zlib.createGzip({ level: 6 });
        const ws = fs.createWriteStream(tempGzPath!, { mode: 0o600, flags: 'wx' });

        const cleanupStreams = (err: Error) => {
          rs.destroy();
          gz.destroy();
          ws.destroy();
          reject(err);
        };

        options.signal?.addEventListener(
          'abort',
          () => cleanupStreams(new BackupCryptoError('CRYPTO_ABORTED', 'Compression aborted.')),
          { once: true }
        );

        rs.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          plaintextBytes += buf.length;
          if (plaintextBytes > maxInputBytes) {
            cleanupStreams(
              new BackupCryptoError('OVERSIZED_INPUT', `Input exceeded maxInputBytes (${maxInputBytes} B).`)
            );
            return;
          }
          hash.update(buf);
        });
        rs.on('error', reject);
        gz.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        rs.pipe(gz).pipe(ws);
      });
      plaintextSha256 = hash.digest('hex');
      sourceToChunkPath = tempGzPath;
    } else {
      const digest = await sha256FileStreaming(options.inputPath, maxInputBytes);
      plaintextSha256 = digest.sha256;
      plaintextBytes = digest.byteSize;
    }

    checkAborted(options.signal);
    const payloadStat = fs.lstatSync(sourceToChunkPath);
    const payloadSize = payloadStat.size;
    if (payloadSize > maxInputBytes + 65_536) {
      throw new BackupCryptoError(
        'OVERSIZED_INPUT',
        `Prepared payload (${payloadSize} B) exceeds limit (${maxInputBytes} B).`
      );
    }

    const chunkCount = payloadSize === 0 ? 1 : Math.ceil(payloadSize / chunkSizeBytes);
    if (chunkCount > MAX_CHUNK_COUNT) {
      throw new BackupCryptoError('CHUNK_COUNT_EXCEEDED', `Chunk count ${chunkCount} exceeds maximum ${MAX_CHUNK_COUNT}.`);
    }
    const envelopeVersion: 'v1' | 'v1-chunked' =
      payloadSize > chunkSizeBytes ? 'v1-chunked' : 'v1';

    const headerBytes = buildEnvelopeHeaderBytes({
      envelopeVersion,
      compression,
      scope: options.scope,
      keyId: options.key.keyId,
      artifactId: options.artifactId,
      chunkSizeBytes,
      chunkCount,
    });

    const existingOut = lstatIfExists(options.outputPath);
    if (existingOut?.isSymbolicLink() || (existingOut && existingOut.nlink > 1)) {
      throw new PathSafetyError(`Refusing unsafe output path: "${options.outputPath}".`);
    }

    const outFd = fs.openSync(
      options.outputPath,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
      0o600
    );
    const inFd = fs.openSync(sourceToChunkPath, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
    const cipherHash = crypto.createHash('sha256');
    let ciphertextBytes = 0;

    try {
      fs.writeSync(outFd, headerBytes);
      cipherHash.update(headerBytes);
      ciphertextBytes += headerBytes.length;

      const chunkBuf = Buffer.allocUnsafe(chunkSizeBytes);
      for (let i = 0; i < chunkCount; i += 1) {
        checkAborted(options.signal);
        let readLen = 0;
        if (payloadSize > 0) {
          while (readLen < chunkSizeBytes) {
            const n = fs.readSync(inFd, chunkBuf, readLen, chunkSizeBytes - readLen, null);
            if (n === 0) break;
            readLen += n;
          }
        }
        const plainSlice = chunkBuf.subarray(0, readLen);
        const isFinal = i === chunkCount - 1;
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', options.key.encryptionKey, iv);
        cipher.setAAD(
          buildChunkAad({
            envelopeVersion,
            compression,
            keyId: options.key.keyId,
            artifactId: options.artifactId,
            scope: options.scope,
            chunkSizeBytes,
            chunkCount,
            chunkIndex: i,
            isFinal,
          })
        );
        const encrypted = Buffer.concat([cipher.update(plainSlice), cipher.final()]);
        const tag = cipher.getAuthTag();
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(encrypted.length, 0);

        for (const part of [iv, lenBuf, tag, encrypted]) {
          fs.writeSync(outFd, part);
          cipherHash.update(part);
          ciphertextBytes += part.length;
        }
      }
      fs.fsyncSync(outFd);
    } catch (err) {
      try {
        fs.unlinkSync(options.outputPath);
      } catch {
        // Ignore cleanup errors
      }
      throw err;
    } finally {
      fs.closeSync(inFd);
      fs.closeSync(outFd);
    }

    return {
      outputPath: options.outputPath,
      envelopeVersion,
      compression,
      chunkSizeBytes,
      chunkCount,
      plaintextBytes,
      ciphertextBytes,
      plaintextSha256,
      ciphertextSha256: cipherHash.digest('hex'),
    };
  } finally {
    if (tempGzPath) {
      try {
        const st = lstatIfExists(tempGzPath);
        if (st && st.isFile() && !st.isSymbolicLink() && st.nlink === 1) {
          fs.unlinkSync(tempGzPath);
        }
      } catch {
        // Ignore temp file cleanup errors
      }
    }
  }
}

export async function decryptFileStreaming(
  options: DecryptFileStreamingOptions
): Promise<DecryptFileStreamingResult> {
  checkAborted(options.signal);
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_CRYPTO_BYTES;

  assertNoSymlinksAlongPath(options.inputPath);
  assertNoSymlinksAlongPath(options.outputPath);

  const inStat = lstatIfExists(options.inputPath);
  if (!inStat || inStat.isSymbolicLink() || !inStat.isFile()) {
    throw new PathSafetyError(`Invalid encrypted input file: "${options.inputPath}".`);
  }
  if (inStat.size < 20) {
    throw new BackupCryptoError('INVALID_ENVELOPE_MAGIC', 'Corrupt or unrecognized backup envelope header.');
  }
  const maxAllowedEnvelope = maxOutputBytes + MAX_CHUNK_COUNT * 32 + 4096;
  if (inStat.size > maxAllowedEnvelope) {
    throw new BackupCryptoError(
      'OVERSIZED_ENVELOPE',
      `Encrypted envelope (${inStat.size} B) exceeds maximum permitted bounds.`
    );
  }

  const inFd = fs.openSync(options.inputPath, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
  const outExisting = lstatIfExists(options.outputPath);
  if (outExisting?.isSymbolicLink() || (outExisting && outExisting.nlink > 1)) {
    fs.closeSync(inFd);
    throw new PathSafetyError(`Refusing unsafe decryption output path: "${options.outputPath}".`);
  }

  let outFd: number | null = null;
  let gunzipStream: zlib.Gunzip | null = null;
  let writeStream: fs.WriteStream | null = null;

  try {
    // Read bounded envelope header prefix (max 8 + 255 + 1 + 255 + 8 = 527 bytes)
    const headBuf = Buffer.alloc(Math.min(inStat.size, 600));
    const headRead = fs.readSync(inFd, headBuf, 0, headBuf.length, 0);
    if (headRead < 20 || !headBuf.subarray(0, 4).equals(MAGIC)) {
      throw new BackupCryptoError('INVALID_ENVELOPE_MAGIC', 'Corrupt or unrecognized backup envelope header.');
    }

    let offset = 4;
    const envByte = headBuf[offset++];
    const compByte = headBuf[offset++];
    const scopeByte = headBuf[offset++];
    const keyIdLen = headBuf[offset++] ?? 0;

    const envelopeVersion: 'v1' | 'v1-chunked' | undefined =
      envByte === 1 ? 'v1' : envByte === 2 ? 'v1-chunked' : undefined;
    const compression: 'gzip' | 'none' | undefined =
      compByte === 0 ? 'none' : compByte === 1 ? 'gzip' : undefined;
    const scope = scopeByte !== undefined ? BYTE_TO_SCOPE[scopeByte] : undefined;

    if (!envelopeVersion || !compression || !scope || keyIdLen === 0 || offset + keyIdLen + 9 > headRead) {
      throw new BackupCryptoError('MALFORMED_ENVELOPE_HEADER', 'Malformed encrypted backup envelope header.');
    }
    if (scope !== options.expectedScope) {
      throw new BackupCryptoError(
        'SCOPE_MISMATCH',
        `Scope mismatch: envelope is "${scope}", expected "${options.expectedScope}".`
      );
    }

    const keyId = headBuf.subarray(offset, offset + keyIdLen).toString('utf8');
    offset += keyIdLen;

    const artIdLen = headBuf[offset++] ?? 0;
    if (artIdLen === 0 || offset + artIdLen + 8 > headRead) {
      throw new BackupCryptoError('MALFORMED_ENVELOPE_HEADER', 'Malformed artifact ID in encrypted header.');
    }
    const artifactId = headBuf.subarray(offset, offset + artIdLen).toString('utf8');
    offset += artIdLen;
    if (artifactId !== options.expectedArtifactId) {
      throw new BackupCryptoError(
        'ARTIFACT_SUBSTITUTION_DETECTED',
        `Artifact ID mismatch: envelope "${artifactId}" != expected "${options.expectedArtifactId}".`
      );
    }

    const chunkSizeBytes = headBuf.readUInt32BE(offset);
    offset += 4;
    const chunkCount = headBuf.readUInt32BE(offset);
    offset += 4;

    if (
      chunkSizeBytes < MIN_CHUNK_SIZE ||
      chunkSizeBytes > MAX_CHUNK_SIZE ||
      chunkCount === 0 ||
      chunkCount > MAX_CHUNK_COUNT
    ) {
      throw new BackupCryptoError('INVALID_CHUNK_METADATA', 'Invalid chunk size or count in encrypted envelope.');
    }
    if (envelopeVersion === 'v1' && chunkCount !== 1) {
      throw new BackupCryptoError('INVALID_CHUNK_METADATA', 'Single-chunk envelope cannot declare multiple chunks.');
    }

    const key = options.resolveKey(keyId);
    const plaintextHash = crypto.createHash('sha256');
    let plaintextBytes = 0;

    let finishPromise: Promise<void> | null = null;
    if (compression === 'gzip') {
      gunzipStream = zlib.createGunzip({ maxOutputLength: maxOutputBytes });
      writeStream = fs.createWriteStream(options.outputPath, { flags: 'wx', mode: 0o600 });
      const activeGunzip = gunzipStream;
      const activeWrite = writeStream;
      finishPromise = new Promise<void>((resolve, reject) => {
        activeGunzip.on('error', (err) => {
          if (err instanceof BackupCryptoError) {
            reject(err);
            return;
          }
          const msg = err.message || '';
          if (msg.includes('maxOutputLength') || (err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
            reject(
              new BackupCryptoError(
                'DECOMPRESSION_LIMIT_EXCEEDED',
                `Decompressed stream exceeded limit (${maxOutputBytes} B).`
              )
            );
          } else {
            reject(new BackupCryptoError('CORRUPT_COMPRESSED_PAYLOAD', msg));
          }
        });
        activeWrite.on('error', reject);
        activeGunzip.on('data', (outChunk: Buffer) => {
          plaintextBytes += outChunk.length;
          if (plaintextBytes > maxOutputBytes) {
            activeGunzip.destroy(
              new BackupCryptoError(
                'DECOMPRESSION_LIMIT_EXCEEDED',
                `Decompressed output exceeded limit (${maxOutputBytes} B).`
              )
            );
            return;
          }
          plaintextHash.update(outChunk);
          if (!activeWrite.write(outChunk)) {
            activeGunzip.pause();
            activeWrite.once('drain', () => activeGunzip.resume());
          }
        });
        activeGunzip.on('end', () => {
          activeWrite.end();
        });
        activeWrite.on('finish', resolve);
      });
    } else {
      outFd = fs.openSync(
        options.outputPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
        0o600
      );
    }

    let totalRawDecrypted = 0;
    const metaBuf = Buffer.allocUnsafe(32);

    for (let i = 0; i < chunkCount; i += 1) {
      checkAborted(options.signal);
      if (offset + 32 > inStat.size) {
        throw new BackupCryptoError('TRUNCATED_ENVELOPE', `Envelope truncated before chunk ${i} header completed.`);
      }
      const mRead = fs.readSync(inFd, metaBuf, 0, 32, offset);
      if (mRead !== 32) {
        throw new BackupCryptoError('TRUNCATED_ENVELOPE', `Envelope truncated inside chunk ${i} header.`);
      }
      offset += 32;

      const iv = Buffer.from(metaBuf.subarray(0, 12));
      const cipherLen = metaBuf.readUInt32BE(12);
      const tag = Buffer.from(metaBuf.subarray(16, 32));

      if (cipherLen > chunkSizeBytes) {
        throw new BackupCryptoError(
          'INVALID_CHUNK_METADATA',
          `Chunk ${i} ciphertext length (${cipherLen}) exceeds declared chunkSizeBytes (${chunkSizeBytes}).`
        );
      }
      if (offset + cipherLen > inStat.size) {
        throw new BackupCryptoError(
          'TRUNCATED_CHUNK_PAYLOAD',
          `Envelope truncated inside chunk ${i} ciphertext payload.`
        );
      }

      const ciphertext = Buffer.allocUnsafe(cipherLen);
      let cOff = 0;
      while (cOff < cipherLen) {
        const n = fs.readSync(inFd, ciphertext, cOff, cipherLen - cOff, offset + cOff);
        if (n === 0) break;
        cOff += n;
      }
      if (cOff !== cipherLen) {
        throw new BackupCryptoError('TRUNCATED_CHUNK_PAYLOAD', `Unexpected EOF reading chunk ${i}.`);
      }
      offset += cipherLen;

      const isFinal = i === chunkCount - 1;
      const aad = buildChunkAad({
        envelopeVersion,
        compression,
        keyId,
        artifactId,
        scope,
        chunkSizeBytes,
        chunkCount,
        chunkIndex: i,
        isFinal,
      });

      let plainChunk: Buffer;
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key.encryptionKey, iv);
        decipher.setAAD(aad);
        decipher.setAuthTag(tag);
        plainChunk = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      } catch {
        throw new BackupCryptoError(
          'AUTH_VERIFICATION_FAILED',
          `AES-256-GCM authentication failed at chunk ${i} (tampered data, wrong key, or chunk order/finality violation).`
        );
      }

      totalRawDecrypted += plainChunk.length;
      if (totalRawDecrypted > maxOutputBytes) {
        throw new BackupCryptoError(
          'DECRYPTED_LIMIT_EXCEEDED',
          `Decrypted stream exceeded maximum permitted bytes (${maxOutputBytes} B).`
        );
      }

      if (compression === 'gzip' && gunzipStream) {
        const streamRef = gunzipStream;
        if (!streamRef.write(plainChunk)) {
          await new Promise<void>((resolve) => streamRef.once('drain', resolve));
        }
      } else if (outFd !== null) {
        plaintextBytes += plainChunk.length;
        plaintextHash.update(plainChunk);
        let wOff = 0;
        while (wOff < plainChunk.length) {
          wOff += fs.writeSync(outFd, plainChunk, wOff, plainChunk.length - wOff);
        }
      }
    }

    if (offset !== inStat.size) {
      throw new BackupCryptoError('TRAILING_UNAUTHENTICATED_BYTES', 'Unexpected trailing bytes after final chunk.');
    }

    if (gunzipStream && finishPromise) {
      gunzipStream.end();
      await finishPromise;
    }
    if (outFd !== null) {
      fs.fsyncSync(outFd);
    }

    return {
      outputPath: options.outputPath,
      keyId,
      envelopeVersion,
      compression,
      chunkCount,
      plaintextBytes,
      plaintextSha256: plaintextHash.digest('hex'),
    };
  } catch (err) {
    if (gunzipStream) gunzipStream.destroy();
    if (writeStream) writeStream.destroy();
    if (outFd !== null) {
      try {
        fs.closeSync(outFd);
      } catch {
        // Ignore close error
      }
      outFd = null;
    }
    try {
      const st = lstatIfExists(options.outputPath);
      if (st && st.isFile() && !st.isSymbolicLink() && st.nlink === 1) {
        fs.unlinkSync(options.outputPath);
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  } finally {
    fs.closeSync(inFd);
    if (outFd !== null) {
      try {
        fs.closeSync(outFd);
      } catch {
        // Ignore
      }
    }
  }
}

export function encryptArtifact(plaintextInput: Buffer, options: EncryptArtifactOptions): EncryptArtifactResult {
  if (options.key.encryptionKey.length !== 32) {
    throw new BackupCryptoError('INVALID_KEY_LENGTH', 'AES-256-GCM requires a 32-byte key.');
  }
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_CRYPTO_BYTES;
  if (plaintextInput.length > maxInputBytes) {
    throw new BackupCryptoError(
      'OVERSIZED_INPUT',
      `Input payload (${plaintextInput.length} B) exceeds maximum limit (${maxInputBytes} B).`
    );
  }
  const chunkSizeBytes = Math.max(
    MIN_CHUNK_SIZE,
    Math.min(MAX_CHUNK_SIZE, options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE)
  );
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

  if (chunks.length > MAX_CHUNK_COUNT) {
    throw new BackupCryptoError('CHUNK_COUNT_EXCEEDED', `Chunk count ${chunks.length} exceeds limit.`);
  }

  const headerBuf = buildEnvelopeHeaderBytes({
    envelopeVersion,
    compression,
    scope: options.scope,
    keyId: options.key.keyId,
    artifactId: options.artifactId,
    chunkSizeBytes,
    chunkCount: chunks.length,
  });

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
      chunkSizeBytes,
      chunkCount: chunks.length,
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

  const envelopeBytes = Buffer.concat([headerBuf, ...encryptedChunks]);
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
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_CRYPTO_BYTES;
  if (envelopeBytes.length < 20 || !envelopeBytes.subarray(0, 4).equals(MAGIC)) {
    throw new BackupCryptoError('INVALID_ENVELOPE_MAGIC', 'Corrupt or unrecognized backup envelope header.');
  }
  const maxAllowedEnvelope = maxOutputBytes + MAX_CHUNK_COUNT * 32 + 4096;
  if (envelopeBytes.length > maxAllowedEnvelope) {
    throw new BackupCryptoError(
      'OVERSIZED_ENVELOPE',
      `Encrypted envelope (${envelopeBytes.length} B) exceeds maximum permitted bounds.`
    );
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

  if (
    chunkSizeBytes < MIN_CHUNK_SIZE ||
    chunkSizeBytes > MAX_CHUNK_SIZE ||
    chunkCount === 0 ||
    chunkCount > MAX_CHUNK_COUNT
  ) {
    throw new BackupCryptoError('INVALID_CHUNK_METADATA', 'Invalid chunk size or count in encrypted envelope.');
  }
  if (envelopeVersion === 'v1' && chunkCount !== 1) {
    throw new BackupCryptoError('INVALID_CHUNK_METADATA', 'Single-chunk envelope cannot declare multiple chunks.');
  }

  const key = options.resolveKey(keyId);
  const decryptedParts: Buffer[] = [];
  let totalDecrypted = 0;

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

    if (cipherLen > chunkSizeBytes) {
      throw new BackupCryptoError(
        'INVALID_CHUNK_METADATA',
        `Chunk ${i} ciphertext length (${cipherLen}) exceeds declared chunkSizeBytes (${chunkSizeBytes}).`
      );
    }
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
      chunkSizeBytes,
      chunkCount,
      chunkIndex: i,
      isFinal,
    });

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key.encryptionKey, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const plainChunk = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      totalDecrypted += plainChunk.length;
      if (totalDecrypted > maxOutputBytes) {
        throw new BackupCryptoError(
          'DECRYPTED_LIMIT_EXCEEDED',
          `Decrypted payload exceeded limit (${maxOutputBytes} B).`
        );
      }
      decryptedParts.push(plainChunk);
    } catch (err) {
      if (err instanceof BackupCryptoError) {
        throw err;
      }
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
  let plaintext: Buffer;
  if (compression === 'gzip') {
    try {
      plaintext = zlib.gunzipSync(assembled, { maxOutputLength: maxOutputBytes });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ERR_BUFFER_TOO_LARGE' || (err as Error).message?.includes('maxOutputLength')) {
        throw new BackupCryptoError(
          'DECOMPRESSION_LIMIT_EXCEEDED',
          `Decompressed payload exceeded safety limit (${maxOutputBytes} B).`
        );
      }
      throw new BackupCryptoError('CORRUPT_COMPRESSED_PAYLOAD', (err as Error).message);
    }
  } else {
    plaintext = assembled;
  }

  return {
    plaintext,
    keyId,
    envelopeVersion,
    compression,
    chunkCount,
    plaintextSha256: sha256Hex(plaintext),
  };
}
