import crypto from 'node:crypto';
import fs from 'node:fs';
import { validateBucketName, validateOciEndpointUrl, validateOciRegion } from './config';
import { sha256FileStreaming, sha256Hex } from './crypto';
import type { BackupLogger } from './logger';
import { assertNoSymlinksAlongPath, lstatIfExists, PathSafetyError } from './pathSafety';
import { buildAwsSigV4Headers } from './r2Source';
import type { HookableStorageDestination } from './state';
import type { StoredObjectStat } from './storageLocal';
import type { BackupConfig } from './types';

export class OciStorageError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly statusCode?: number;
  constructor(code: string, message: string, retryable = false, statusCode?: number) {
    super(message);
    this.name = 'OciStorageError';
    this.code = code;
    this.retryable = retryable;
    if (statusCode !== undefined) {
      this.statusCode = statusCode;
    }
  }
}

const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function normalizeSafeVaultKey(key: string): string {
  const clean = key.replace(/\\/g, '/').trim();
  if (!clean || clean.startsWith('/') || clean.includes('\0')) {
    throw new OciStorageError('INVALID_OBJECT_KEY', `Unsafe OCI object key: "${key}".`);
  }
  if (clean.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new OciStorageError('PATH_TRAVERSAL_KEY', `Path traversal rejected in OCI object key: "${key}".`);
  }
  return clean;
}

function parseListObjectsXml(xmlText: string): {
  keys: StoredObjectStat[];
  isTruncated: boolean;
  nextToken?: string;
} {
  const keys: StoredObjectStat[] = [];
  const regex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(xmlText)) !== null) {
    const block = m[1] ?? '';
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    if (keyMatch?.[1]) {
      const safeKey = normalizeSafeVaultKey(keyMatch[1]);
      keys.push({
        key: safeKey,
        byteSize: sizeMatch?.[1] ? Number.parseInt(sizeMatch[1], 10) : 0,
      });
    }
  }
  const truncated = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xmlText)?.[1]?.toLowerCase() === 'true';
  const nextToken = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xmlText)?.[1]?.trim();
  return {
    keys,
    isTruncated: truncated,
    ...(nextToken ? { nextToken } : {}),
  };
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const tSig = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([tSig, externalSignal]) : tSig;
}

async function readBoundedResponseBuffer(res: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI response Content-Length (${declared} B) exceeds limit (${maxBytes} B).`);
    }
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI response (${buf.length} B) exceeds limit (${maxBytes} B).`);
    }
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI streamed response exceeded limit (${maxBytes} B).`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks, total);
}

export function createOciObjectStorageDestination(params: {
  config: BackupConfig;
  logger: BackupLogger;
  fetchImpl?: typeof fetch;
  retryBaseDelayMs?: number;
  onRequestAttempt?: () => void;
  signal?: AbortSignal;
}): HookableStorageDestination {
  const { config, logger } = params;
  if (config.mode === 'remote' && !config.remoteEnabled) {
    throw new OciStorageError(
      'REMOTE_DISABLED',
      'OCI Object Storage remote mode is disabled while BACKUP_REMOTE_ENABLED=false.'
    );
  }
  if (config.mode === 'local') {
    throw new OciStorageError(
      'INVALID_MODE',
      'OCI Object Storage destination cannot be used in local mode.'
    );
  }

  const endpoint = validateOciEndpointUrl(
    config.ociEndpoint ?? '',
    config.mode === 'simulation'
  );
  const region = validateOciRegion(config.ociRegion ?? 'ap-mumbai-1');
  const bucket = validateBucketName(config.ociBucket ?? 'suvra-encrypted-backups', 'OCI backup');
  const accessKeyId = config.ociAccessKeyId;
  const secretAccessKey = config.ociSecretAccessKey;
  if (!accessKeyId || !secretAccessKey) {
    throw new OciStorageError('MISSING_OCI_CREDENTIALS', 'Missing OCI S3-compatible access credentials.');
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const retryBaseDelayMs = params.retryBaseDelayMs ?? 15;
  const requestTimeoutMs = config.requestTimeoutMs ?? 30_000;
  let dynamicPreDispatchHook: (() => void) | undefined;

  async function requestWithRetry(
    method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
    url: URL,
    options?: { body?: Buffer; payloadHash?: string; externalSignal?: AbortSignal }
  ): Promise<{ response: Response; attempts: number }> {
    const payloadHash = options?.payloadHash ?? sha256Hex(options?.body ?? Buffer.alloc(0));
    const effSignal = options?.externalSignal ?? params.signal;
    let attempts = 0;

    for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
      if (effSignal?.aborted) {
        throw new OciStorageError('OCI_ABORTED', `OCI ${method} operation cancelled.`, false);
      }
      dynamicPreDispatchHook?.();
      attempts += 1;
      params.onRequestAttempt?.();
      const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
      const headers = buildAwsSigV4Headers({
        method,
        url,
        accessKeyId: accessKeyId!,
        secretAccessKey: secretAccessKey!,
        region,
        service: 's3',
        payloadHashHex: payloadHash,
        amzDate,
      });

      try {
        const res = await fetchFn(url.toString(), {
          method,
          redirect: 'manual',
          signal: combineSignals(requestTimeoutMs, effSignal),
          headers: {
            ...headers,
            ...(options?.body ? { 'Content-Type': 'application/octet-stream' } : {}),
          },
          ...(options?.body ? { body: new Uint8Array(options.body) } : {}),
        });

        if (res.status >= 300 && res.status < 400) {
          throw new OciStorageError(
            'OCI_REDIRECT_BLOCKED',
            `Disallowed redirect HTTP ${res.status} on OCI ${method}; refusing credential forwarding.`,
            false,
            res.status
          );
        }

        if (res.status === 401 || res.status === 403 || res.status === 400) {
          throw new OciStorageError(
            'OCI_PERMANENT_HTTP_ERROR',
            `OCI request ${method} denied with permanent HTTP ${res.status}.`,
            false,
            res.status
          );
        }

        if (isRetryableHttpStatus(res.status)) {
          if (attempt < config.maxRetries) {
            const jitter = Math.floor(Math.random() * 10);
            const delay = retryBaseDelayMs * Math.pow(2, attempt) + jitter;
            logger.warn('OCI_TRANSIENT_RETRY', { method, status: res.status, attempt: attempt + 1, delayMs: delay });
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
          throw new OciStorageError(
            'OCI_RETRIES_EXHAUSTED',
            `OCI request ${method} failed after ${attempts} attempts (HTTP ${res.status}).`,
            true,
            res.status
          );
        }

        return { response: res, attempts };
      } catch (err) {
        if (err instanceof OciStorageError && !err.retryable) {
          throw err;
        }
        if (attempt < config.maxRetries && !(err instanceof OciStorageError)) {
          const delay = retryBaseDelayMs * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        if (err instanceof OciStorageError) {
          throw err;
        }
        if (method === 'PUT') {
          throw new OciStorageError(
            'OCI_UPLOAD_UNCERTAIN',
            `OCI PUT terminated unexpectedly (${(err as Error).message}); remote object state is uncertain until verified.`,
            true
          );
        }
        throw new OciStorageError('OCI_NETWORK_ERROR', (err as Error).message, true);
      }
    }

    throw new OciStorageError('OCI_RETRIES_EXHAUSTED', 'OCI operation failed.');
  }

  function buildObjectUrl(key: string): URL {
    const safeKey = normalizeSafeVaultKey(key);
    const encodedPath = safeKey
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/');
    return new URL(`${endpoint}/${encodeURIComponent(bucket)}/${encodedPath}`);
  }

  return {
    provider: 'oci',
    vaultLabel: `oci://${region}/${bucket}`,
    attachPreDispatchAccounting(hook: () => void): () => void {
      const prev = dynamicPreDispatchHook;
      dynamicPreDispatchHook = hook;
      return () => {
        if (dynamicPreDispatchHook === hook) {
          dynamicPreDispatchHook = prev;
        }
      };
    },

    async putObject(key, data) {
      if (data.length > config.maxRunBytes) {
        throw new OciStorageError('OCI_PAYLOAD_TOO_LARGE', `Object (${data.length} B) exceeds BACKUP_MAX_RUN_BYTES.`);
      }
      const { response, attempts } = await requestWithRetry('PUT', buildObjectUrl(key), { body: data });
      if (!response.ok) {
        throw new OciStorageError('OCI_PUT_FAILED', `OCI PUT failed (${response.status}).`, false, response.status);
      }
      return { requestsUsed: attempts, byteSize: data.length };
    },

    async putObjectFromFile(key, filePath, signal) {
      const digest = await sha256FileStreaming(filePath, config.maxRunBytes);
      assertNoSymlinksAlongPath(filePath);
      const body = fs.readFileSync(filePath);
      const { response, attempts } = await requestWithRetry('PUT', buildObjectUrl(key), {
        body,
        payloadHash: digest.sha256,
        ...(signal ? { externalSignal: signal } : {}),
      });
      if (!response.ok) {
        throw new OciStorageError('OCI_PUT_FAILED', `OCI PUT failed (${response.status}).`, false, response.status);
      }
      return { requestsUsed: attempts, byteSize: digest.byteSize };
    },

    async getObject(key) {
      const { response, attempts } = await requestWithRetry('GET', buildObjectUrl(key));
      if (response.status === 404) {
        throw new OciStorageError('OCI_OBJECT_NOT_FOUND', `OCI object not found.`, false, 404);
      }
      if (!response.ok) {
        throw new OciStorageError('OCI_GET_FAILED', `OCI GET failed (${response.status}).`, false, response.status);
      }
      const buf = await readBoundedResponseBuffer(response, config.maxRunBytes + 4 * 1024 * 1024);
      return { data: buf, requestsUsed: attempts };
    },

    async getObjectToFile(key, outPath, options) {
      const maxBytes = options?.maxBytes ?? config.maxRunBytes + 4 * 1024 * 1024;
      const { response, attempts } = await requestWithRetry('GET', buildObjectUrl(key), {
        ...(options?.signal ? { externalSignal: options.signal } : {}),
      });
      if (response.status === 404) {
        throw new OciStorageError('OCI_OBJECT_NOT_FOUND', `OCI object not found.`, false, 404);
      }
      if (!response.ok) {
        throw new OciStorageError('OCI_GET_FAILED', `OCI GET failed (${response.status}).`, false, response.status);
      }

      const lenHeader = response.headers.get('content-length');
      if (lenHeader) {
        const declared = Number.parseInt(lenHeader, 10);
        if (Number.isFinite(declared) && declared > maxBytes) {
          throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI object exceeds limit (${maxBytes} B).`);
        }
      }

      assertNoSymlinksAlongPath(outPath);
      const existing = lstatIfExists(outPath);
      if (existing?.isSymbolicLink() || (existing && existing.nlink > 1)) {
        throw new PathSafetyError(`Refusing unsafe output path: "${outPath}".`);
      }

      const fd = fs.openSync(
        outPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
        0o600
      );
      const hash = crypto.createHash('sha256');
      let byteSize = 0;

      try {
        if (!response.body) {
          const buf = Buffer.from(await response.arrayBuffer());
          if (buf.length > maxBytes) {
            throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI object exceeded limit (${maxBytes} B).`);
          }
          hash.update(buf);
          byteSize = buf.length;
          if (buf.length > 0) fs.writeSync(fd, buf);
        } else {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              byteSize += value.byteLength;
              if (byteSize > maxBytes) {
                await reader.cancel();
                throw new OciStorageError('OCI_RESPONSE_TOO_LARGE', `OCI object stream exceeded limit (${maxBytes} B).`);
              }
              const chunk = Buffer.from(value);
              hash.update(chunk);
              let off = 0;
              while (off < chunk.length) {
                off += fs.writeSync(fd, chunk, off, chunk.length - off);
              }
            }
          }
        }
        fs.fsyncSync(fd);
      } catch (err) {
        try {
          fs.unlinkSync(outPath);
        } catch {
          // Ignore cleanup
        }
        throw err;
      } finally {
        fs.closeSync(fd);
      }

      return {
        byteSize,
        requestsUsed: attempts,
        sha256: hash.digest('hex'),
      };
    },

    async headObject(key) {
      const { response, attempts } = await requestWithRetry('HEAD', buildObjectUrl(key));
      if (response.status === 404) {
        return { exists: false, byteSize: 0, requestsUsed: attempts };
      }
      if (!response.ok) {
        throw new OciStorageError('OCI_HEAD_FAILED', `OCI HEAD failed (${response.status}).`, false, response.status);
      }
      const len = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
      return { exists: true, byteSize: Number.isFinite(len) ? len : 0, requestsUsed: attempts };
    },

    async deleteObject(key) {
      const { response, attempts } = await requestWithRetry('DELETE', buildObjectUrl(key));
      if (response.status === 404) {
        return { deleted: false, requestsUsed: attempts };
      }
      if (!response.ok && response.status !== 204) {
        throw new OciStorageError('OCI_DELETE_FAILED', `OCI DELETE failed (${response.status}).`, false, response.status);
      }
      return { deleted: true, requestsUsed: attempts };
    },

    async listObjects(prefix = '') {
      const keys: StoredObjectStat[] = [];
      let requestsUsed = 0;
      let token: string | undefined;
      const seenTokens = new Set<string>();
      let pages = 0;
      do {
        pages += 1;
        if (pages > 500) {
          throw new OciStorageError('OCI_LIST_PAGINATION_LIMIT', 'Exceeded max list pages.');
        }
        const url = new URL(`${endpoint}/${encodeURIComponent(bucket)}`);
        url.searchParams.set('list-type', '2');
        url.searchParams.set('max-keys', '200');
        if (prefix) url.searchParams.set('prefix', prefix);
        if (token) url.searchParams.set('continuation-token', token);
        const { response, attempts } = await requestWithRetry('GET', url);
        requestsUsed += attempts;
        if (!response.ok) {
          throw new OciStorageError('OCI_LIST_FAILED', `OCI ListObjectsV2 failed (${response.status}).`);
        }
        const xmlBuf = await readBoundedResponseBuffer(response, 4 * 1024 * 1024);
        const parsed = parseListObjectsXml(xmlBuf.toString('utf8'));
        keys.push(...parsed.keys);
        if (parsed.isTruncated && parsed.nextToken) {
          if (seenTokens.has(parsed.nextToken)) {
            throw new OciStorageError(
              'OCI_REPEATED_CONTINUATION_TOKEN',
              'OCI ListObjectsV2 returned repeated NextContinuationToken.'
            );
          }
          seenTokens.add(parsed.nextToken);
          token = parsed.nextToken;
        } else {
          token = undefined;
        }
      } while (token);

      return { keys, requestsUsed };
    },

    async getTotalUsageBytes() {
      const listed = await this.listObjects('');
      const totalBytes = listed.keys.reduce((acc, item) => acc + item.byteSize, 0);
      return { totalBytes, requestsUsed: listed.requestsUsed };
    },
  };
}
