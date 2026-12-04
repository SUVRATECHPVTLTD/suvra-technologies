import type { MediaBucketScope, MediaCategory } from '../../db/constants';
import { ApiError } from '../errors';
import type { RuntimeConfig, WorkerBindings } from '../../types/api';

export function isValidR2BucketBinding(binding: unknown): binding is R2Bucket {
  if (!binding || typeof binding !== 'object') {
    return false;
  }
  const candidate = binding as Partial<R2Bucket>;
  return (
    typeof candidate.get === 'function' &&
    typeof candidate.put === 'function' &&
    typeof candidate.head === 'function' &&
    typeof candidate.delete === 'function' &&
    typeof candidate.list === 'function'
  );
}

export function resolveR2BucketBinding(
  bindings: WorkerBindings | undefined,
  bucketScope: MediaBucketScope
): R2Bucket {
  const bucket =
    bucketScope === 'public_cms'
      ? bindings?.PUBLIC_MEDIA_BUCKET
      : bindings?.PRIVATE_ATTACHMENTS_BUCKET;

  if (!isValidR2BucketBinding(bucket)) {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      `Required R2 storage binding for '${bucketScope}' is not provisioned.`
    );
  }
  return bucket;
}

export function assertStandardStorageTierPolicy(config: RuntimeConfig): void {
  if (config.mediaStorageTierPolicy !== 'standard_only') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Only Standard R2 storage class is permitted to preserve free-tier cost boundaries.'
    );
  }
}

export function buildQuarantineObjectKey(params: {
  bucketScope: MediaBucketScope;
  assetId: string;
  uploadId: string;
  fileExtension: string;
  nowIso?: string;
}): string {
  const datePart = (params.nowIso ?? new Date().toISOString()).slice(0, 7).replace('-', '/');
  return `quarantine/${params.bucketScope}/${datePart}/${params.assetId}/${params.uploadId}.${params.fileExtension}`;
}

export function buildFinalMediaObjectKey(params: {
  bucketScope: MediaBucketScope;
  category: MediaCategory;
  assetId: string;
  fileExtension: string;
  nowIso?: string;
}): string {
  const datePart = (params.nowIso ?? new Date().toISOString()).slice(0, 7).replace('-', '/');
  const rootPrefix =
    params.bucketScope === 'public_cms' ? 'public-cms' : 'private-attachments';
  return `${rootPrefix}/${params.category}/${datePart}/${params.assetId}.${params.fileExtension}`;
}

/**
 * Abstract future S3-compatible direct-to-R2 presigned URL adapter (deferred).
 * B06 keeps all R2 uploads and downloads Worker-mediated using HMAC tokens without
 * creating remote S3 credentials or remote R2 buckets.
 */
export interface S3PresignRequest {
  bucketScope: MediaBucketScope;
  objectKey: string;
  contentType: string;
  maxBytes: number;
  sha256Hex?: string;
  ttlSeconds: number;
}

export interface S3PresignAdapter {
  readonly isProvisioned: boolean;
  createPresignedPutUrl(req: S3PresignRequest): Promise<{ url: string; headers: Record<string, string> }>;
  createPresignedGetUrl(req: { bucketScope: MediaBucketScope; objectKey: string; ttlSeconds: number }): Promise<string>;
}

export const unprovisionedS3PresignAdapter: S3PresignAdapter = {
  isProvisioned: false,
  async createPresignedPutUrl(): Promise<{ url: string; headers: Record<string, string> }> {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Direct R2 S3 presigning is not provisioned; use Worker-mediated upload sessions.'
    );
  },
  async createPresignedGetUrl(): Promise<string> {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Direct R2 S3 presigning is not provisioned; use Worker-mediated authorized downloads.'
    );
  },
};
