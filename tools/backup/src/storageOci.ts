import { validateBucketName, validateOciEndpointUrl, validateOciRegion } from './config';
import { sha256Hex } from './crypto';
import type { BackupLogger } from './logger';
import { buildAwsSigV4Headers } from './r2Source';
import type { BackupStorageDestination, StoredObjectStat } from './storageLocal';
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
      keys.push({
        key: keyMatch[1],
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

export function createOciObjectStorageDestination(params: {
  config: BackupConfig;
  logger: BackupLogger;
  fetchImpl?: typeof fetch;
  retryBaseDelayMs?: number;
}): BackupStorageDestination {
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

  async function requestWithRetry(
    method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
    url: URL,
    body?: Buffer
  ): Promise<{ response: Response; attempts: number }> {
    const payloadHash = sha256Hex(body ?? Buffer.alloc(0));
    let attempts = 0;

    for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
      attempts += 1;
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
          headers: {
            ...headers,
            ...(body ? { 'Content-Type': 'application/octet-stream' } : {}),
          },
          ...(body ? { body: new Uint8Array(body) } : {}),
        });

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
        throw err instanceof OciStorageError
          ? err
          : new OciStorageError('OCI_NETWORK_ERROR', (err as Error).message, true);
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

    async putObject(key, data) {
      const { response, attempts } = await requestWithRetry('PUT', buildObjectUrl(key), data);
      if (!response.ok) {
        throw new OciStorageError('OCI_PUT_FAILED', `OCI PUT failed (${response.status}).`, false, response.status);
      }
      return { requestsUsed: attempts, byteSize: data.length };
    },

    async getObject(key) {
      const { response, attempts } = await requestWithRetry('GET', buildObjectUrl(key));
      if (response.status === 404) {
        throw new OciStorageError('OCI_OBJECT_NOT_FOUND', `OCI object not found.`, false, 404);
      }
      if (!response.ok) {
        throw new OciStorageError('OCI_GET_FAILED', `OCI GET failed (${response.status}).`, false, response.status);
      }
      const buf = Buffer.from(await response.arrayBuffer());
      return { data: buf, requestsUsed: attempts };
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
        const xml = await response.text();
        const parsed = parseListObjectsXml(xml);
        keys.push(...parsed.keys);
        token = parsed.isTruncated ? parsed.nextToken : undefined;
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
