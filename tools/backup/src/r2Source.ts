import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { validateR2S3EndpointUrl } from './config';
import { sha256FileStreaming, sha256Hex } from './crypto';
import type { D1MediaAssetSnapshotRow } from './d1Snapshot';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  PathSafetyError,
  readFileNoFollow,
  resolveStrictlyInsideBase,
} from './pathSafety';
import type { ConsistencyIssue, R2BucketScope } from './types';

export interface R2ObjectMetadata {
  scope: R2BucketScope;
  objectKey: string;
  byteSize: number;
  contentType: string;
  sha256: string;
  mediaAssetId: string | null;
  lifecycleStatus: string | null;
}

export interface R2InventoryScanResult {
  objects: R2ObjectMetadata[];
  excludedQuarantinedCount: number;
  excludedDeletedOrRejectedCount: number;
  consistencyStatus: 'consistent' | 'inconsistent';
  consistencyIssues: ConsistencyIssue[];
  apiRequestsUsed: number;
  getObjectFilePath: (scope: R2BucketScope, objectKey: string) => string | null;
  readObjectBytes: (scope: R2BucketScope, objectKey: string) => Promise<Buffer>;
}

export class R2SourceError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'R2SourceError';
    this.code = code;
  }
}

const DEFAULT_MAX_RUN_BYTES = 268_435_456;
const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

function inferContentTypeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function assertSafeObjectKey(key: string): void {
  const normalized = key.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\0')) {
    throw new PathSafetyError(`Unsafe R2 object key rejected: "${key}".`);
  }
  const parts = normalized.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new PathSafetyError(`Path traversal rejected in R2 object key: "${key}".`);
  }
}

export function isQuarantinedOrExcludedKey(
  objectKey: string,
  asset?: D1MediaAssetSnapshotRow
): { excluded: boolean; reason: 'quarantined' | 'deleted_or_rejected' | null } {
  if (objectKey.startsWith('quarantine/') || objectKey.includes('/quarantine/')) {
    return { excluded: true, reason: 'quarantined' };
  }
  if (!asset) {
    return { excluded: false, reason: null };
  }
  if (asset.lifecycleStatus === 'quarantined') {
    return { excluded: true, reason: 'quarantined' };
  }
  if (
    asset.lifecycleStatus === 'deleted' ||
    asset.lifecycleStatus === 'delete_pending' ||
    asset.lifecycleStatus === 'rejected'
  ) {
    return { excluded: true, reason: 'deleted_or_rejected' };
  }
  return { excluded: false, reason: null };
}

function checkD1R2Consistency(params: {
  mediaAssets: D1MediaAssetSnapshotRow[];
  eligibleObjects: R2ObjectMetadata[];
}): ConsistencyIssue[] {
  const issues: ConsistencyIssue[] = [];
  const presentMap = new Map<string, R2ObjectMetadata>();
  for (const obj of params.eligibleObjects) {
    presentMap.set(`${obj.scope}:${obj.objectKey}`, obj);
  }

  for (const asset of params.mediaAssets) {
    if (
      asset.lifecycleStatus === 'quarantined' ||
      asset.lifecycleStatus === 'deleted' ||
      asset.lifecycleStatus === 'delete_pending' ||
      asset.lifecycleStatus === 'rejected'
    ) {
      continue;
    }

    const found = presentMap.get(`${asset.bucketScope}:${asset.objectKey}`);
    if (!found) {
      issues.push({
        code: 'D1_ASSET_MISSING_IN_R2',
        scope: asset.bucketScope,
        mediaAssetId: asset.id,
        detail: `Media asset ${asset.id} (${asset.lifecycleStatus}) missing from R2 ${asset.bucketScope}.`,
      });
      continue;
    }

    if (asset.byteSize > 0 && found.byteSize !== asset.byteSize) {
      issues.push({
        code: 'R2_BYTE_SIZE_MISMATCH',
        scope: asset.bucketScope,
        mediaAssetId: asset.id,
        detail: `Asset ${asset.id} byte size mismatch: D1=${asset.byteSize}, R2=${found.byteSize}.`,
      });
    }

    if (asset.sha256 && found.sha256 !== asset.sha256.toLowerCase()) {
      issues.push({
        code: 'R2_SHA256_MISMATCH',
        scope: asset.bucketScope,
        mediaAssetId: asset.id,
        detail: `Asset ${asset.id} SHA-256 mismatch between D1 metadata and actual R2 object bytes.`,
      });
    }
  }

  return issues;
}

export async function scanLocalR2Sources(params: {
  persistToDir?: string;
  fixtureR2Dir?: string;
  mediaAssets: D1MediaAssetSnapshotRow[];
  maxObjectsPerRun: number;
  maxRunBytes?: number;
}): Promise<R2InventoryScanResult> {
  const maxRunBytes = params.maxRunBytes ?? DEFAULT_MAX_RUN_BYTES;
  const assetByScopeAndKey = new Map<string, D1MediaAssetSnapshotRow>();
  for (const asset of params.mediaAssets) {
    assetByScopeAndKey.set(`${asset.bucketScope}:${asset.objectKey}`, asset);
  }

  const rawItems: Array<{
    scope: R2BucketScope;
    objectKey: string;
    byteSize: number;
    filePath: string;
  }> = [];

  if (params.fixtureR2Dir) {
    const root = path.resolve(params.fixtureR2Dir);
    assertNoSymlinksAlongPath(root);
    for (const scope of ['public_cms', 'private_attachments'] as const) {
      const scopeRoot = path.join(root, scope);
      const scopeStat = lstatIfExists(scopeRoot);
      if (!scopeStat) {
        continue;
      }
      if (scopeStat.isSymbolicLink() || !scopeStat.isDirectory()) {
        throw new PathSafetyError(`Refusing non-directory or symlink R2 scope dir: "${scopeRoot}".`);
      }
      function walk(current: string) {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          assertNoSymlinksAlongPath(full);
          const st = fs.lstatSync(full);
          if (st.isSymbolicLink()) {
            throw new PathSafetyError(`Refusing symlink in R2 fixture source: "${full}".`, 'SYMLINK_REJECTED');
          }
          if (st.isDirectory()) {
            walk(full);
          } else if (st.isFile()) {
            const rel = path.relative(scopeRoot, full).split(path.sep).join('/');
            assertSafeObjectKey(rel);
            rawItems.push({
              scope,
              objectKey: rel,
              byteSize: st.size,
              filePath: full,
            });
          }
        }
      }
      walk(scopeRoot);
    }
  } else if (params.persistToDir) {
    const persistRoot = path.resolve(params.persistToDir);
    assertNoSymlinksAlongPath(persistRoot);
    const r2Root = path.join(persistRoot, 'v3', 'r2');
    const sqliteDir = path.join(r2Root, 'miniflare-R2BucketObject');
    if (lstatIfExists(sqliteDir)) {
      const bucketNamesByScope: Record<R2BucketScope, string> = {
        public_cms: 'suvra-public-media-local',
        private_attachments: 'suvra-private-attachments-local',
      };
      for (const fname of fs.readdirSync(sqliteDir)) {
        if (!fname.endsWith('.sqlite') || fname === 'metadata.sqlite') {
          continue;
        }
        const dbPath = path.join(sqliteDir, fname);
        assertNoSymlinksAlongPath(dbPath);
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const tableExists = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_mf_objects'")
            .all();
          if (tableExists.length === 0) {
            continue;
          }
          const rows = db.prepare('SELECT key, blob_id, size FROM _mf_objects ORDER BY key ASC').all() as Array<{
            key: string;
            blob_id: string | null;
            size: number;
          }>;
          for (const row of rows) {
            if (!row.blob_id) continue;
            assertSafeObjectKey(row.key);
            let matchedScope: R2BucketScope | undefined;
            let matchedBlobPath: string | undefined;
            for (const scope of ['public_cms', 'private_attachments'] as const) {
              const candidate = path.join(r2Root, bucketNamesByScope[scope], 'blobs', row.blob_id);
              const cStat = lstatIfExists(candidate);
              if (cStat && !cStat.isSymbolicLink() && cStat.isFile()) {
                matchedScope = scope;
                matchedBlobPath = candidate;
                break;
              }
            }
            if (matchedScope && matchedBlobPath) {
              rawItems.push({
                scope: matchedScope,
                objectKey: row.key,
                byteSize: row.size,
                filePath: matchedBlobPath,
              });
            }
          }
        } finally {
          db.close();
        }
      }
    }
  }

  rawItems.sort((a, b) => `${a.scope}:${a.objectKey}`.localeCompare(`${a.scope}:${b.objectKey}`));

  if (rawItems.length > params.maxObjectsPerRun) {
    throw new R2SourceError(
      'MAX_OBJECTS_PER_RUN_EXCEEDED',
      `R2 object count (${rawItems.length}) exceeds BACKUP_MAX_OBJECTS_PER_RUN (${params.maxObjectsPerRun}).`
    );
  }

  const eligibleObjects: R2ObjectMetadata[] = [];
  const fileMap = new Map<string, string>();
  let excludedQuarantinedCount = 0;
  let excludedDeletedOrRejectedCount = 0;
  let cumulativeBytes = 0;

  for (const item of rawItems) {
    const asset = assetByScopeAndKey.get(`${item.scope}:${item.objectKey}`);
    const exclusion = isQuarantinedOrExcludedKey(item.objectKey, asset);
    if (exclusion.excluded) {
      if (exclusion.reason === 'quarantined') excludedQuarantinedCount += 1;
      else excludedDeletedOrRejectedCount += 1;
      continue;
    }

    // Enforce artifact size bounds BEFORE streaming SHA-256
    if (item.byteSize > maxRunBytes) {
      throw new R2SourceError(
        'MAX_RUN_BYTES_EXCEEDED',
        `R2 object "${item.objectKey}" (${item.byteSize} B) exceeds BACKUP_MAX_RUN_BYTES (${maxRunBytes} B).`
      );
    }
    cumulativeBytes += item.byteSize;
    if (cumulativeBytes > maxRunBytes) {
      throw new R2SourceError(
        'MAX_RUN_BYTES_EXCEEDED',
        `Cumulative R2 bytes (${cumulativeBytes} B) exceed BACKUP_MAX_RUN_BYTES (${maxRunBytes} B).`
      );
    }

    const digest = await sha256FileStreaming(item.filePath, maxRunBytes);
    fileMap.set(`${item.scope}:${item.objectKey}`, item.filePath);
    eligibleObjects.push({
      scope: item.scope,
      objectKey: item.objectKey,
      byteSize: digest.byteSize,
      contentType: inferContentTypeFromKey(item.objectKey),
      sha256: digest.sha256,
      mediaAssetId: asset?.id ?? null,
      lifecycleStatus: asset?.lifecycleStatus ?? null,
    });
  }

  const consistencyIssues = checkD1R2Consistency({
    mediaAssets: params.mediaAssets,
    eligibleObjects,
  });

  return {
    objects: eligibleObjects,
    excludedQuarantinedCount,
    excludedDeletedOrRejectedCount,
    consistencyStatus: consistencyIssues.length === 0 ? 'consistent' : 'inconsistent',
    consistencyIssues,
    apiRequestsUsed: 0,
    getObjectFilePath: (scope, objectKey) => fileMap.get(`${scope}:${objectKey}`) ?? null,
    readObjectBytes: async (scope, objectKey) => {
      const fPath = fileMap.get(`${scope}:${objectKey}`);
      if (!fPath) {
        throw new R2SourceError('OBJECT_NOT_FOUND', `Missing object file for ${scope}:${objectKey}`);
      }
      return readFileNoFollow(fPath, maxRunBytes);
    },
  };
}

function hmacSha256Raw(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

export function buildAwsSigV4Headers(params: {
  method: string;
  url: URL;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
  payloadHashHex: string;
  amzDate: string;
}): Record<string, string> {
  const dateStamp = params.amzDate.slice(0, 8);
  const canonicalUri = params.url.pathname || '/';
  const sortedParams = Array.from(params.url.searchParams.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])
  );
  const canonicalQuery = sortedParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalHeaders =
    `host:${params.url.host}\n` +
    `x-amz-content-sha256:${params.payloadHashHex}\n` +
    `x-amz-date:${params.amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    params.payloadHashHex,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    params.amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256Raw(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256Raw(kDate, params.region);
  const kService = hmacSha256Raw(kRegion, params.service);
  const kSigning = hmacSha256Raw(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    'x-amz-date': params.amzDate,
    'x-amz-content-sha256': params.payloadHashHex,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function parseS3ListObjectsXml(xmlText: string): {
  keys: Array<{ key: string; size: number }>;
  isTruncated: boolean;
  nextContinuationToken?: string;
} {
  const keys: Array<{ key: string; size: number }> = [];
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null;
  while ((match = contentsRegex.exec(xmlText)) !== null) {
    const block = match[1] ?? '';
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    if (keyMatch?.[1]) {
      const key = keyMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      keys.push({
        key,
        size: sizeMatch?.[1] ? Number.parseInt(sizeMatch[1], 10) : 0,
      });
    }
  }
  const truncatedMatch = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xmlText);
  const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xmlText);
  const nextContinuationToken = tokenMatch?.[1]?.trim();
  return {
    keys,
    isTruncated: truncatedMatch?.[1]?.toLowerCase() === 'true',
    ...(nextContinuationToken ? { nextContinuationToken } : {}),
  };
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const tSig = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([tSig, externalSignal]) : tSig;
}

async function readBoundedXml(res: Response, maxBytes: number): Promise<string> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new R2SourceError('R2_LIST_TOO_LARGE', `R2 ListObjectsV2 XML exceeded ceiling (${maxBytes} B).`);
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new R2SourceError('R2_LIST_TOO_LARGE', `R2 ListObjectsV2 XML exceeded ceiling (${maxBytes} B).`);
    }
    return text;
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
        throw new R2SourceError('R2_LIST_TOO_LARGE', `R2 ListObjectsV2 XML exceeded ceiling (${maxBytes} B).`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

async function streamResponseToTempFile(params: {
  res: Response;
  outPath: string;
  maxBytes: number;
  errorPrefix: string;
}): Promise<{ sha256: string; byteSize: number }> {
  const lenHeader = params.res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(declared) && declared > params.maxBytes) {
      throw new R2SourceError(
        'MAX_RUN_BYTES_EXCEEDED',
        `${params.errorPrefix} Content-Length (${declared} B) exceeds ceiling (${params.maxBytes} B).`
      );
    }
  }

  assertNoSymlinksAlongPath(params.outPath);
  const fd = fs.openSync(
    params.outPath,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
    0o600
  );
  const hash = crypto.createHash('sha256');
  let byteSize = 0;

  try {
    if (!params.res.body) {
      const buf = Buffer.from(await params.res.arrayBuffer());
      if (buf.length > params.maxBytes) {
        throw new R2SourceError('MAX_RUN_BYTES_EXCEEDED', `${params.errorPrefix} exceeds ceiling (${params.maxBytes} B).`);
      }
      hash.update(buf);
      byteSize = buf.length;
      if (buf.length > 0) {
        fs.writeSync(fd, buf);
      }
    } else {
      const reader = params.res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          byteSize += value.byteLength;
          if (byteSize > params.maxBytes) {
            await reader.cancel();
            throw new R2SourceError('MAX_RUN_BYTES_EXCEEDED', `${params.errorPrefix} stream exceeds ceiling (${params.maxBytes} B).`);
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
    return { sha256: hash.digest('hex'), byteSize };
  } catch (err) {
    try {
      fs.unlinkSync(params.outPath);
    } catch {
      // Ignore cleanup
    }
    throw err;
  } finally {
    fs.closeSync(fd);
  }
}

export async function scanRemoteS3R2Sources(params: {
  endpoint: string;
  buckets: Array<{ scope: R2BucketScope; bucketName: string }>;
  accessKeyId: string;
  secretAccessKey: string;
  mediaAssets: D1MediaAssetSnapshotRow[];
  maxObjectsPerRun: number;
  maxRunBytes?: number;
  maxKeysPerPage?: number;
  allowSimulationLoopback?: boolean;
  stagingDir?: string;
  requestTimeoutMs?: number;
  signal?: AbortSignal;
  onRequestAttempt?: () => void;
  fetchImpl?: typeof fetch;
}): Promise<R2InventoryScanResult> {
  const validatedEndpoint = validateR2S3EndpointUrl(
    params.endpoint,
    params.allowSimulationLoopback ?? false
  );
  const maxRunBytes = params.maxRunBytes ?? DEFAULT_MAX_RUN_BYTES;
  const requestTimeoutMs = params.requestTimeoutMs ?? 30_000;
  const fetchFn = params.fetchImpl ?? fetch;
  const maxKeys = Math.min(250, Math.max(1, params.maxKeysPerPage ?? 100));
  const emptyHash = sha256Hex('');

  const assetByScopeAndKey = new Map<string, D1MediaAssetSnapshotRow>();
  for (const a of params.mediaAssets) {
    assetByScopeAndKey.set(`${a.bucketScope}:${a.objectKey}`, a);
  }

  let apiRequestsUsed = 0;
  const eligibleObjects: R2ObjectMetadata[] = [];
  const cachedBytes = new Map<string, Buffer>();
  const stagedFiles = new Map<string, string>();
  let excludedQuarantinedCount = 0;
  let excludedDeletedOrRejectedCount = 0;
  let cumulativeBytes = 0;

  if (params.stagingDir) {
    assertNoSymlinksAlongPath(params.stagingDir);
    fs.mkdirSync(path.join(params.stagingDir, 'r2-dl'), { recursive: true, mode: 0o700 });
  }

  for (const { scope, bucketName } of params.buckets) {
    let continuationToken: string | undefined;
    const seenTokens = new Set<string>();
    let guardPages = 0;

    do {
      if (params.signal?.aborted) {
        throw new R2SourceError('R2_SCAN_ABORTED', 'Remote R2 scan aborted.');
      }
      guardPages += 1;
      if (guardPages > 1000) {
        throw new R2SourceError('R2_PAGINATION_LIMIT', 'Exceeded safe R2 pagination cap.');
      }
      const url = new URL(`${validatedEndpoint}/${encodeURIComponent(bucketName)}`);
      url.searchParams.set('list-type', '2');
      url.searchParams.set('max-keys', String(maxKeys));
      if (continuationToken) {
        url.searchParams.set('continuation-token', continuationToken);
      }
      const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
      const headers = buildAwsSigV4Headers({
        method: 'GET',
        url,
        accessKeyId: params.accessKeyId,
        secretAccessKey: params.secretAccessKey,
        region: 'auto',
        service: 's3',
        payloadHashHex: emptyHash,
        amzDate,
      });
      apiRequestsUsed += 1;
      params.onRequestAttempt?.();
      const res = await fetchFn(url.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: combineSignals(requestTimeoutMs, params.signal),
      });
      if (res.status >= 300 && res.status < 400) {
        throw new R2SourceError('R2_REDIRECT_BLOCKED', `Disallowed redirect (${res.status}) on R2 ListObjectsV2.`);
      }
      if (!res.ok) {
        throw new R2SourceError('R2_LIST_FAILED', `R2 ListObjectsV2 failed with HTTP ${res.status}.`);
      }
      const xml = await readBoundedXml(res, 4 * 1024 * 1024);
      const page = parseS3ListObjectsXml(xml);

      for (const item of page.keys) {
        assertSafeObjectKey(item.key);
        if (eligibleObjects.length >= params.maxObjectsPerRun) {
          throw new R2SourceError('MAX_OBJECTS_PER_RUN_EXCEEDED', 'R2 object limit reached during pagination.');
        }
        const asset = assetByScopeAndKey.get(`${scope}:${item.key}`);
        const exclusion = isQuarantinedOrExcludedKey(item.key, asset);
        if (exclusion.excluded) {
          if (exclusion.reason === 'quarantined') excludedQuarantinedCount += 1;
          else excludedDeletedOrRejectedCount += 1;
          continue;
        }

        if (item.size > maxRunBytes || cumulativeBytes + item.size > maxRunBytes) {
          throw new R2SourceError(
            'MAX_RUN_BYTES_EXCEEDED',
            `R2 object "${item.key}" exceeds BACKUP_MAX_RUN_BYTES (${maxRunBytes} B).`
          );
        }

        const objUrl = new URL(
          `${validatedEndpoint}/${encodeURIComponent(bucketName)}/${item.key
            .split('/')
            .map((s) => encodeURIComponent(s))
            .join('/')}`
        );
        const objDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
        const objHeaders = buildAwsSigV4Headers({
          method: 'GET',
          url: objUrl,
          accessKeyId: params.accessKeyId,
          secretAccessKey: params.secretAccessKey,
          region: 'auto',
          service: 's3',
          payloadHashHex: emptyHash,
          amzDate: objDate,
        });
        apiRequestsUsed += 1;
        params.onRequestAttempt?.();
        const objRes = await fetchFn(objUrl.toString(), {
          method: 'GET',
          headers: objHeaders,
          redirect: 'manual',
          signal: combineSignals(requestTimeoutMs, params.signal),
        });
        if (objRes.status >= 300 && objRes.status < 400) {
          throw new R2SourceError('R2_REDIRECT_BLOCKED', `Disallowed redirect (${objRes.status}) on R2 GET object.`);
        }
        if (!objRes.ok) {
          throw new R2SourceError('R2_GET_FAILED', `R2 GET object failed (${objRes.status}) for ${scope}.`);
        }

        const remainingAllowed = maxRunBytes - cumulativeBytes;
        let objectSha256 = '';
        let objectSize = 0;

        if (params.stagingDir) {
          const tempOutPath = path.join(params.stagingDir, 'r2-dl', `${scope}-${crypto.randomUUID()}.bin`);
          const dl = await streamResponseToTempFile({
            res: objRes,
            outPath: tempOutPath,
            maxBytes: remainingAllowed,
            errorPrefix: `R2 object "${item.key}"`,
          });
          objectSha256 = dl.sha256;
          objectSize = dl.byteSize;
          stagedFiles.set(`${scope}:${item.key}`, tempOutPath);
        } else {
          const buf = Buffer.from(await objRes.arrayBuffer());
          if (buf.length > remainingAllowed) {
            throw new R2SourceError('MAX_RUN_BYTES_EXCEEDED', `R2 object exceeds BACKUP_MAX_RUN_BYTES (${maxRunBytes} B).`);
          }
          objectSha256 = sha256Hex(buf);
          objectSize = buf.length;
          cachedBytes.set(`${scope}:${item.key}`, buf);
        }

        cumulativeBytes += objectSize;
        eligibleObjects.push({
          scope,
          objectKey: item.key,
          byteSize: objectSize,
          contentType: objRes.headers.get('content-type') || inferContentTypeFromKey(item.key),
          sha256: objectSha256,
          mediaAssetId: asset?.id ?? null,
          lifecycleStatus: asset?.lifecycleStatus ?? null,
        });
      }

      if (page.isTruncated && page.nextContinuationToken) {
        if (seenTokens.has(page.nextContinuationToken)) {
          throw new R2SourceError(
            'R2_REPEATED_CONTINUATION_TOKEN',
            'R2 pagination returned a repeated NextContinuationToken.'
          );
        }
        seenTokens.add(page.nextContinuationToken);
        continuationToken = page.nextContinuationToken;
      } else {
        continuationToken = undefined;
      }
    } while (continuationToken);
  }

  const consistencyIssues = checkD1R2Consistency({
    mediaAssets: params.mediaAssets,
    eligibleObjects,
  });

  return {
    objects: eligibleObjects,
    excludedQuarantinedCount,
    excludedDeletedOrRejectedCount,
    consistencyStatus: consistencyIssues.length === 0 ? 'consistent' : 'inconsistent',
    consistencyIssues,
    apiRequestsUsed,
    getObjectFilePath: (scope, objectKey) => stagedFiles.get(`${scope}:${objectKey}`) ?? null,
    readObjectBytes: async (scope, objectKey) => {
      const fPath = stagedFiles.get(`${scope}:${objectKey}`);
      if (fPath) {
        return readFileNoFollow(fPath, maxRunBytes);
      }
      const found = cachedBytes.get(`${scope}:${objectKey}`);
      if (!found) {
        throw new R2SourceError('OBJECT_NOT_FOUND', `Cached object bytes missing for ${scope}:${objectKey}`);
      }
      return found;
    },
  };
}

export { resolveStrictlyInsideBase };
