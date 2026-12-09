import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { isPrivateOrLoopbackHost } from './config';
import { computeRepoMigrationDigests, inspectSqliteSnapshotDatabase, type D1SnapshotResult } from './d1Snapshot';
import type { BackupLogger } from './logger';
import { assertNoSymlinksAlongPath } from './pathSafety';
import type { BackupConfig } from './types';

export class D1RemoteExportError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.name = 'D1RemoteExportError';
    this.code = code;
    this.retryable = retryable;
  }
}

interface CloudflareD1ExportResponse {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: {
    at_bookmark?: string;
    status?: 'active' | 'complete' | 'error';
    filename?: string;
    signed_url?: string;
    error?: string;
  };
}

function validateRemoteUrl(raw: string, allowLoopback: boolean, expectedHosts: string[], label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new D1RemoteExportError('INVALID_REMOTE_URL', `Invalid ${label} URL.`);
  }
  if (parsed.username || parsed.password) {
    throw new D1RemoteExportError('INVALID_REMOTE_URL', `${label} URL must not include embedded credentials.`);
  }
  if (allowLoopback && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return parsed;
  }
  if (parsed.protocol !== 'https:') {
    throw new D1RemoteExportError('HTTPS_REQUIRED', `${label} must use HTTPS.`);
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new D1RemoteExportError('SSRF_BLOCKED', `${label} cannot target private or loopback addresses.`);
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = expectedHosts.some((h) => host === h || host.endsWith(`.${h}`));
  if (!allowed) {
    throw new D1RemoteExportError('UNTRUSTED_REMOTE_HOST', `${label} host "${host}" is not an authorized Cloudflare host.`);
  }
  return parsed;
}

async function readBoundedText(res: Response, maxBytes: number, errorCode: string): Promise<string> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new D1RemoteExportError(errorCode, `Response Content-Length (${declared} B) exceeds ceiling (${maxBytes} B).`);
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new D1RemoteExportError(errorCode, `Response payload exceeds ceiling (${maxBytes} B).`);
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
        throw new D1RemoteExportError(errorCode, `Streamed response exceeded ceiling (${maxBytes} B).`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSig = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([timeoutSig, externalSignal]) : timeoutSig;
}

export async function exportRemoteD1Database(params: {
  config: BackupConfig;
  stagingDir: string;
  repoMigrationsDir: string;
  logger: BackupLogger;
  fetchImpl?: typeof fetch;
  maxPolls?: number;
  pollIntervalMs?: number;
  apiBaseUrl?: string;
  requestTimeoutMs?: number;
  signal?: AbortSignal;
  onRequestAttempt?: () => void;
}): Promise<D1SnapshotResult> {
  const { config, stagingDir, logger } = params;
  if (config.mode === 'remote' && !config.remoteEnabled) {
    throw new D1RemoteExportError(
      'REMOTE_DISABLED',
      'Refusing remote D1 export while BACKUP_REMOTE_ENABLED is false.'
    );
  }
  if (config.mode === 'local') {
    throw new D1RemoteExportError(
      'INVALID_MODE',
      'Remote D1 export adapter cannot run in local mode.'
    );
  }

  const accountId = config.cloudflareAccountId;
  const databaseId = config.cloudflareD1DatabaseId;
  const apiToken = config.cloudflareApiToken;
  if (!accountId || !databaseId || !apiToken) {
    throw new D1RemoteExportError(
      'MISSING_CF_CREDENTIALS',
      'Missing Cloudflare account ID, D1 database ID, or API token for D1 export.'
    );
  }

  const allowLoopback = config.mode === 'simulation';
  const baseOriginUrl = validateRemoteUrl(
    params.apiBaseUrl ?? 'https://api.cloudflare.com',
    allowLoopback,
    ['api.cloudflare.com'],
    'Cloudflare API endpoint'
  );
  const exportEndpoint = `${baseOriginUrl.origin}/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/export`;
  const fetchFn = params.fetchImpl ?? fetch;
  const maxPolls = params.maxPolls ?? 20;
  const pollIntervalMs = params.pollIntervalMs ?? 250;
  const requestTimeoutMs = params.requestTimeoutMs ?? config.requestTimeoutMs ?? 30_000;

  let currentBookmark: string | undefined;
  let signedUrl: string | undefined;
  let apiRequestsUsed = 0;

  for (let poll = 0; poll < maxPolls; poll += 1) {
    if (params.signal?.aborted) {
      throw new D1RemoteExportError('CF_EXPORT_ABORTED', 'Remote D1 export cancelled.');
    }
    apiRequestsUsed += 1;
    params.onRequestAttempt?.();
    const response = await fetchFn(exportEndpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: combineSignals(requestTimeoutMs, params.signal),
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        output_format: 'polling',
        ...(currentBookmark ? { current_bookmark: currentBookmark } : {}),
      }),
    });

    if (response.status >= 300 && response.status < 400) {
      throw new D1RemoteExportError(
        'CF_UNEXPECTED_REDIRECT',
        `Cloudflare D1 API returned disallowed redirect HTTP ${response.status}.`,
        false
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new D1RemoteExportError('CF_AUTH_FAILED', `Cloudflare D1 export denied (${response.status}).`, false);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new D1RemoteExportError(
        'CF_EXPORT_TRANSIENT',
        `Cloudflare D1 export returned HTTP ${response.status}.`,
        true
      );
    }
    if (!response.ok) {
      throw new D1RemoteExportError('CF_EXPORT_FAILED', `Cloudflare D1 export failed (${response.status}).`, false);
    }

    const rawJson = await readBoundedText(response, 1024 * 1024, 'CF_EXPORT_RESPONSE_TOO_LARGE');
    let payload: CloudflareD1ExportResponse;
    try {
      payload = JSON.parse(rawJson) as CloudflareD1ExportResponse;
    } catch {
      throw new D1RemoteExportError('CF_EXPORT_INVALID_JSON', 'Cloudflare D1 export API returned invalid JSON.');
    }
    if (!payload.success || !payload.result) {
      throw new D1RemoteExportError('CF_EXPORT_REJECTED', 'Cloudflare D1 export API returned unsuccessful response.');
    }

    if (payload.result.at_bookmark) {
      currentBookmark = payload.result.at_bookmark;
    }

    if (payload.result.status === 'complete') {
      signedUrl = payload.result.signed_url;
      break;
    }
    if (payload.result.status === 'error') {
      throw new D1RemoteExportError(
        'CF_EXPORT_TASK_ERROR',
        `Cloudflare D1 export task error: ${payload.result.error ?? 'unknown'}`
      );
    }

    logger.info('D1_REMOTE_EXPORT_POLLING', {
      pollAttempt: poll + 1,
      status: payload.result.status ?? 'active',
    });

    if (pollIntervalMs > 0) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
  }

  if (!signedUrl) {
    throw new D1RemoteExportError('CF_EXPORT_TIMEOUT', 'Cloudflare D1 export polling timed out without signed URL.');
  }

  // SECURITY: Validate signed URL origin (Cloudflare R2/API hosts or simulation loopback) and never log query parameters.
  const parsedUrl = validateRemoteUrl(
    signedUrl,
    allowLoopback,
    ['r2.cloudflarestorage.com', 'api.cloudflare.com'],
    'D1 export signed download URL'
  );
  logger.info('D1_REMOTE_EXPORT_DOWNLOADING', {
    downloadHost: parsedUrl.hostname,
    bookmarkPresent: Boolean(currentBookmark),
  });

  apiRequestsUsed += 1;
  params.onRequestAttempt?.();
  const sqlRes = await fetchFn(signedUrl, {
    method: 'GET',
    redirect: 'manual',
    signal: combineSignals(requestTimeoutMs, params.signal),
  });
  if (sqlRes.status >= 300 && sqlRes.status < 400) {
    throw new D1RemoteExportError(
      'CF_EXPORT_REDIRECT_BLOCKED',
      `Disallowed redirect (${sqlRes.status}) on D1 export signed download URL.`,
      false
    );
  }
  if (!sqlRes.ok) {
    throw new D1RemoteExportError(
      'CF_EXPORT_DOWNLOAD_FAILED',
      `Failed downloading exported D1 SQL artifact (${sqlRes.status}).`,
      sqlRes.status === 429 || sqlRes.status >= 500
    );
  }

  const sqlText = await readBoundedText(sqlRes, config.maxRunBytes, 'CF_EXPORT_EXCEEDS_MAX_RUN_BYTES');

  // Materialize the exported SQL into a clean SQLite database inside 0o700 staging dir
  assertNoSymlinksAlongPath(stagingDir);
  const stagedSqlitePath = path.join(stagingDir, 'd1-remote-export.sqlite');
  if (fs.existsSync(stagedSqlitePath)) {
    fs.unlinkSync(stagedSqlitePath);
  }

  const db = new DatabaseSync(stagedSqlitePath);
  try {
    db.exec(sqlText);
  } finally {
    db.close();
  }
  fs.chmodSync(stagedSqlitePath, 0o600);
  const snapStat = fs.lstatSync(stagedSqlitePath);

  const inspected = inspectSqliteSnapshotDatabase(stagedSqlitePath, params.repoMigrationsDir);
  const fallbackDigests = computeRepoMigrationDigests(params.repoMigrationsDir);

  return {
    snapshotSqlitePath: stagedSqlitePath,
    databaseLabel: `cf-d1:${databaseId}`,
    snapshotByteSize: snapStat.size,
    ...inspected,
    migrations: inspected.migrations.length > 0 ? inspected.migrations : fallbackDigests,
    apiRequestsUsed,
  };
}
