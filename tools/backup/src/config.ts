import os from 'node:os';
import path from 'node:path';
import type { BackupConfig, BackupMode, StorageProvider } from './types';

export const INTERNAL_OCI_STORAGE_CEILING_BYTES = 10_000_000_000;
export const STORAGE_WARNING_RATIO = 0.7;
export const STORAGE_CRITICAL_RATIO = 0.9;
export const INTERNAL_MONTHLY_REQUEST_CEILING = 25_000;
export const DEFAULT_MAX_RUN_BYTES = 268_435_456;
export const DEFAULT_MAX_OBJECTS_PER_RUN = 2_000;
export const DEFAULT_MAX_CONCURRENT_TRANSFERS = 3;
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_RUN_TIMEOUT_MS = 600_000;

export class BackupConfigError extends Error {
  readonly code = 'BACKUP_CONFIG_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'BackupConfigError';
  }
}

function parseBoolEnv(raw: string | undefined, defaultValue: boolean, label: string): boolean {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new BackupConfigError(`Invalid boolean for ${label}: must be "true" or "false".`);
}

function parseBoundedIntEnv(
  raw: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
  label: string
): number {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new BackupConfigError(`Invalid integer for ${label}.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new BackupConfigError(`${label} out of safe bounds [${min}, ${max}].`);
  }
  return parsed;
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '169.254.169.254'
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number.parseInt(n, 10));
    const [a, b] = octets;
    if (a === undefined || b === undefined) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function validateOciEndpointUrl(rawUrl: string, allowSimulationLoopback = false): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BackupConfigError('Invalid OCI Object Storage endpoint URL.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new BackupConfigError('OCI endpoint URL must not contain credentials, query strings, or fragments.');
  }
  if (allowSimulationLoopback && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return parsed.origin;
  }
  if (parsed.protocol !== 'https:') {
    throw new BackupConfigError('OCI Object Storage endpoint must use HTTPS.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new BackupConfigError('OCI Object Storage endpoint cannot target private or loopback addresses.');
  }
  const host = parsed.hostname.toLowerCase();
  const isOfficialOciObjectHost =
    /^[a-z0-9-]+\.compat\.objectstorage\.[a-z0-9-]+\.oraclecloud\.com$/.test(host) ||
    /^objectstorage\.[a-z0-9-]+\.oraclecloud\.com$/.test(host);
  if (!isOfficialOciObjectHost) {
    throw new BackupConfigError(
      'OCI endpoint hostname rejected: must match official *.compat.objectstorage.<region>.oraclecloud.com or objectstorage.<region>.oraclecloud.com.'
    );
  }
  return parsed.origin;
}

export function validateR2S3EndpointUrl(rawUrl: string, allowSimulationLoopback = false): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BackupConfigError('Invalid R2 S3 endpoint URL.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new BackupConfigError('R2 S3 endpoint URL must not contain credentials, query strings, or fragments.');
  }
  if (allowSimulationLoopback && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return parsed.origin;
  }
  if (parsed.protocol !== 'https:') {
    throw new BackupConfigError('R2 S3 endpoint must use HTTPS.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new BackupConfigError('R2 S3 endpoint cannot target private or loopback addresses.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!/^[a-f0-9]{16,64}(\.[a-z0-9-]+)?\.r2\.cloudflarestorage\.com$/.test(host)) {
    throw new BackupConfigError('R2 S3 endpoint must match Cloudflare *.r2.cloudflarestorage.com.');
  }
  return parsed.origin;
}

export function validateOciRegion(region: string): string {
  const trimmed = region.trim().toLowerCase();
  if (!/^[a-z]{2}-[a-z0-9-]+-\d+$/.test(trimmed)) {
    throw new BackupConfigError(`Invalid OCI region format: "${region}".`);
  }
  return trimmed;
}

export function validateOciNamespace(namespace: string): string {
  const trimmed = namespace.trim();
  if (!/^[a-z0-9]{6,32}$/.test(trimmed)) {
    throw new BackupConfigError('Invalid OCI Object Storage namespace format.');
  }
  return trimmed;
}

export function validateBucketName(bucket: string, label: string): string {
  const trimmed = bucket.trim();
  if (!/^[a-z0-9][a-z0-9-]{2,61}[a-z0-9]$/.test(trimmed)) {
    throw new BackupConfigError(`Invalid ${label} bucket name.`);
  }
  return trimmed;
}

export function resolveSafeDefaultDirs(baseDir?: string): { localVaultDir: string; stateDir: string } {
  const root = baseDir ? path.resolve(baseDir) : path.resolve(os.tmpdir(), 'suvra-backup-local');
  return {
    localVaultDir: path.join(root, 'vault'),
    stateDir: path.join(root, 'state'),
  };
}

export function loadAndValidateBackupConfig(
  env: Record<string, string | undefined> = process.env,
  overrides?: Partial<BackupConfig>
): BackupConfig {
  const rawMode = (overrides?.mode ?? env.BACKUP_MODE?.trim() ?? 'local').toLowerCase();
  if (rawMode !== 'local' && rawMode !== 'simulation' && rawMode !== 'remote') {
    throw new BackupConfigError(`Unsupported BACKUP_MODE "${rawMode}".`);
  }
  const mode: BackupMode = rawMode;

  const remoteEnabled =
    overrides?.remoteEnabled ?? parseBoolEnv(env.BACKUP_REMOTE_ENABLED, false, 'BACKUP_REMOTE_ENABLED');
  const scheduleEnabled =
    overrides?.scheduleEnabled ?? parseBoolEnv(env.BACKUP_SCHEDULE_ENABLED, false, 'BACKUP_SCHEDULE_ENABLED');
  const retentionEnabled =
    overrides?.retentionEnabled ?? parseBoolEnv(env.BACKUP_RETENTION_ENABLED, false, 'BACKUP_RETENTION_ENABLED');

  const rawProvider = (overrides?.storageProvider ?? env.BACKUP_STORAGE_PROVIDER?.trim() ?? 'local').toLowerCase();
  if (rawProvider !== 'local' && rawProvider !== 'oci') {
    throw new BackupConfigError(`Unsupported BACKUP_STORAGE_PROVIDER "${rawProvider}".`);
  }
  const storageProvider: StorageProvider = rawProvider;

  const encryptionKeyId = (overrides?.encryptionKeyId ?? env.BACKUP_ENCRYPTION_KEY_ID?.trim() ?? 'suvra-backup-key-v1');
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(encryptionKeyId)) {
    throw new BackupConfigError('BACKUP_ENCRYPTION_KEY_ID must be 3-64 safe identifier characters.');
  }

  const maxStorageBytes =
    overrides?.maxStorageBytes ??
    parseBoundedIntEnv(
      env.BACKUP_MAX_STORAGE_BYTES,
      INTERNAL_OCI_STORAGE_CEILING_BYTES,
      1_024,
      INTERNAL_OCI_STORAGE_CEILING_BYTES,
      'BACKUP_MAX_STORAGE_BYTES'
    );

  const maxMonthlyRequests =
    overrides?.maxMonthlyRequests ??
    parseBoundedIntEnv(
      env.BACKUP_MAX_MONTHLY_REQUESTS,
      INTERNAL_MONTHLY_REQUEST_CEILING,
      10,
      INTERNAL_MONTHLY_REQUEST_CEILING,
      'BACKUP_MAX_MONTHLY_REQUESTS'
    );

  const maxRunBytes =
    overrides?.maxRunBytes ??
    parseBoundedIntEnv(
      env.BACKUP_MAX_RUN_BYTES,
      DEFAULT_MAX_RUN_BYTES,
      1_024,
      1_073_741_824,
      'BACKUP_MAX_RUN_BYTES'
    );

  const maxObjectsPerRun =
    overrides?.maxObjectsPerRun ??
    parseBoundedIntEnv(
      env.BACKUP_MAX_OBJECTS_PER_RUN,
      DEFAULT_MAX_OBJECTS_PER_RUN,
      1,
      20_000,
      'BACKUP_MAX_OBJECTS_PER_RUN'
    );

  const maxConcurrentTransfers =
    overrides?.maxConcurrentTransfers ??
    parseBoundedIntEnv(
      env.BACKUP_MAX_CONCURRENT_TRANSFERS,
      DEFAULT_MAX_CONCURRENT_TRANSFERS,
      1,
      10,
      'BACKUP_MAX_CONCURRENT_TRANSFERS'
    );

  const maxRetries =
    overrides?.maxRetries ??
    parseBoundedIntEnv(env.BACKUP_MAX_RETRIES, DEFAULT_MAX_RETRIES, 0, 5, 'BACKUP_MAX_RETRIES');

  const requestTimeoutMs =
    overrides?.requestTimeoutMs ??
    parseBoundedIntEnv(
      env.BACKUP_REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
      100,
      300_000,
      'BACKUP_REQUEST_TIMEOUT_MS'
    );

  const runTimeoutMs =
    overrides?.runTimeoutMs ??
    parseBoundedIntEnv(
      env.BACKUP_RUN_TIMEOUT_MS,
      DEFAULT_RUN_TIMEOUT_MS,
      500,
      3_600_000,
      'BACKUP_RUN_TIMEOUT_MS'
    );

  const defaults = resolveSafeDefaultDirs();
  const localVaultDir = path.resolve(
    overrides?.localVaultDir ?? (env.BACKUP_LOCAL_VAULT_DIR?.trim() || defaults.localVaultDir)
  );
  const stateDir = path.resolve(
    overrides?.stateDir ?? (env.BACKUP_STATE_DIR?.trim() || defaults.stateDir)
  );
  const keystorePath = overrides?.keystorePath ?? (env.BACKUP_KEYSTORE_PATH?.trim() || undefined);

  if (mode === 'local' && storageProvider === 'oci' && !remoteEnabled) {
    throw new BackupConfigError(
      'Storage provider "oci" requires simulation mode or explicit BACKUP_REMOTE_ENABLED=true.'
    );
  }

  if (mode === 'remote' && !remoteEnabled) {
    throw new BackupConfigError(
      'Fail-closed safeguard: BACKUP_MODE=remote is blocked while BACKUP_REMOTE_ENABLED is false.'
    );
  }

  const allowSimLoopback = mode === 'simulation';

  const ociRegionRaw = overrides?.ociRegion ?? env.BACKUP_OCI_REGION?.trim();
  const ociAccountIdRaw =
    overrides?.ociAccountId ??
    (env.BACKUP_OCI_TENANCY_OCID?.trim() || env.BACKUP_OCI_ACCOUNT_ID?.trim());
  const ociNamespaceRaw = overrides?.ociNamespace ?? env.BACKUP_OCI_NAMESPACE?.trim();
  const ociBucketRaw = overrides?.ociBucket ?? env.BACKUP_OCI_BUCKET?.trim();
  const ociEndpointRaw = overrides?.ociEndpoint ?? env.BACKUP_OCI_ENDPOINT?.trim();
  const r2EndpointRaw = overrides?.r2S3Endpoint ?? env.BACKUP_R2_S3_ENDPOINT?.trim();

  const ociRegion = ociRegionRaw ? validateOciRegion(ociRegionRaw) : undefined;
  const ociAccountId = ociAccountIdRaw ? ociAccountIdRaw : undefined;
  const ociNamespace = ociNamespaceRaw ? validateOciNamespace(ociNamespaceRaw) : undefined;
  const ociBucket = ociBucketRaw ? validateBucketName(ociBucketRaw, 'OCI backup') : undefined;
  const ociEndpoint = ociEndpointRaw ? validateOciEndpointUrl(ociEndpointRaw, allowSimLoopback) : undefined;
  const r2S3Endpoint = r2EndpointRaw ? validateR2S3EndpointUrl(r2EndpointRaw, allowSimLoopback) : undefined;

  const cloudflareAccountId = overrides?.cloudflareAccountId ?? env.BACKUP_CLOUDFLARE_ACCOUNT_ID?.trim();
  const cloudflareD1DatabaseId = overrides?.cloudflareD1DatabaseId ?? env.BACKUP_CLOUDFLARE_D1_DATABASE_ID?.trim();
  const cloudflareApiToken = overrides?.cloudflareApiToken ?? env.BACKUP_CLOUDFLARE_API_TOKEN?.trim();
  const r2PublicBucket = overrides?.r2PublicBucket ?? env.BACKUP_R2_PUBLIC_BUCKET?.trim();
  const r2PrivateBucket = overrides?.r2PrivateBucket ?? env.BACKUP_R2_PRIVATE_BUCKET?.trim();
  const r2AccessKeyId = overrides?.r2AccessKeyId ?? env.BACKUP_R2_ACCESS_KEY_ID?.trim();
  const r2SecretAccessKey = overrides?.r2SecretAccessKey ?? env.BACKUP_R2_SECRET_ACCESS_KEY?.trim();
  const ociAccessKeyId = overrides?.ociAccessKeyId ?? env.BACKUP_OCI_ACCESS_KEY_ID?.trim();
  const ociSecretAccessKey = overrides?.ociSecretAccessKey ?? env.BACKUP_OCI_SECRET_ACCESS_KEY?.trim();

  if (mode === 'remote') {
    if (storageProvider !== 'oci') {
      throw new BackupConfigError('Remote mode requires BACKUP_STORAGE_PROVIDER=oci.');
    }
    if (!cloudflareAccountId || !cloudflareD1DatabaseId || !cloudflareApiToken) {
      throw new BackupConfigError('Remote mode requires Cloudflare D1 account/database/token credentials.');
    }
    if (!ociRegion || !ociNamespace || !ociBucket || !ociEndpoint || !ociAccessKeyId || !ociSecretAccessKey) {
      throw new BackupConfigError(
        'Remote mode requires verified OCI region, namespace, bucket, HTTPS endpoint, and credentials.'
      );
    }
    if (r2PublicBucket) validateBucketName(r2PublicBucket, 'R2 public');
    if (r2PrivateBucket) validateBucketName(r2PrivateBucket, 'R2 private');
  }

  return {
    mode,
    remoteEnabled,
    scheduleEnabled,
    retentionEnabled,
    storageProvider,
    encryptionKeyId,
    maxStorageBytes,
    maxMonthlyRequests,
    maxRunBytes,
    maxObjectsPerRun,
    maxConcurrentTransfers,
    maxRetries,
    requestTimeoutMs,
    runTimeoutMs,
    localVaultDir,
    stateDir,
    ...(keystorePath ? { keystorePath: path.resolve(keystorePath) } : {}),
    ...(cloudflareAccountId ? { cloudflareAccountId } : {}),
    ...(cloudflareD1DatabaseId ? { cloudflareD1DatabaseId } : {}),
    ...(cloudflareApiToken ? { cloudflareApiToken } : {}),
    ...(r2S3Endpoint ? { r2S3Endpoint } : {}),
    ...(r2PublicBucket ? { r2PublicBucket } : {}),
    ...(r2PrivateBucket ? { r2PrivateBucket } : {}),
    ...(r2AccessKeyId ? { r2AccessKeyId } : {}),
    ...(r2SecretAccessKey ? { r2SecretAccessKey } : {}),
    ...(ociRegion ? { ociRegion } : {}),
    ...(ociAccountId ? { ociAccountId } : {}),
    ...(ociNamespace ? { ociNamespace } : {}),
    ...(ociBucket ? { ociBucket } : {}),
    ...(ociEndpoint ? { ociEndpoint } : {}),
    ...(ociAccessKeyId ? { ociAccessKeyId } : {}),
    ...(ociSecretAccessKey ? { ociSecretAccessKey } : {}),
  };
}
