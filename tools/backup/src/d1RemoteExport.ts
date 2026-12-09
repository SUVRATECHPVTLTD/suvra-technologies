import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupConfig } from './types';
import type { BackupLogger } from './logger';
import { computeRepoMigrationDigests, inspectSqliteSnapshotDatabase, type D1SnapshotResult } from './d1Snapshot';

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

export async function exportRemoteD1Database(params: {
  config: BackupConfig;
  stagingDir: string;
  repoMigrationsDir: string;
  logger: BackupLogger;
  fetchImpl?: typeof fetch;
  maxPolls?: number;
  pollIntervalMs?: number;
  apiBaseUrl?: string;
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

  const baseOrigin = params.apiBaseUrl ?? 'https://api.cloudflare.com';
  const exportEndpoint = `${baseOrigin}/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/export`;
  const fetchFn = params.fetchImpl ?? fetch;
  const maxPolls = params.maxPolls ?? 20;
  const pollIntervalMs = params.pollIntervalMs ?? 250;

  let currentBookmark: string | undefined;
  let signedUrl: string | undefined;

  for (let poll = 0; poll < maxPolls; poll += 1) {
    const response = await fetchFn(exportEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        output_format: 'polling',
        ...(currentBookmark ? { current_bookmark: currentBookmark } : {}),
      }),
    });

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

    const payload = (await response.json()) as CloudflareD1ExportResponse;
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

  // SECURITY: Never log signedUrl (query params contain temporary signed credentials).
  const parsedUrl = new URL(signedUrl);
  logger.info('D1_REMOTE_EXPORT_DOWNLOADING', {
    downloadHost: parsedUrl.hostname,
    bookmarkPresent: Boolean(currentBookmark),
  });

  const sqlRes = await fetchFn(signedUrl, { method: 'GET' });
  if (!sqlRes.ok) {
    throw new D1RemoteExportError(
      'CF_EXPORT_DOWNLOAD_FAILED',
      `Failed downloading exported D1 SQL artifact (${sqlRes.status}).`,
      sqlRes.status === 429 || sqlRes.status >= 500
    );
  }

  const sqlText = await sqlRes.text();
  if (Buffer.byteLength(sqlText, 'utf8') > config.maxRunBytes) {
    throw new D1RemoteExportError('CF_EXPORT_EXCEEDS_MAX_RUN_BYTES', 'Exported SQL exceeds BACKUP_MAX_RUN_BYTES.');
  }

  // Materialize the exported SQL into a clean SQLite database inside 0o700 staging dir for cryptographic integrity & table checks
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

  const inspected = inspectSqliteSnapshotDatabase(stagedSqlitePath, params.repoMigrationsDir);
  const snapshotBytes = fs.readFileSync(stagedSqlitePath);
  const fallbackDigests = computeRepoMigrationDigests(params.repoMigrationsDir);

  return {
    snapshotSqlitePath: stagedSqlitePath,
    databaseLabel: `cf-d1:${databaseId}`,
    snapshotBytes,
    ...inspected,
    migrations: inspected.migrations.length > 0 ? inspected.migrations : fallbackDigests,
  };
}
