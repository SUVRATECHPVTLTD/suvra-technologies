import type { AdminRole } from '../../types/api';
import type { MediaBucketScope } from '../../db/constants';
import { ApiError } from '../errors';

export interface MediaUploadTokenPayload {
  v: 1;
  purpose: 'upload_quarantine';
  sessionId: string;
  assetId: string;
  bucketScope: MediaBucketScope;
  expectedMimeType: string;
  maxBytes: number;
  actorEmail: string;
  nonce: string;
  iat: number;
  exp: number;
}

export interface MediaDownloadTokenPayload {
  v: 1;
  purpose: 'private_download';
  assetId: string;
  bucketScope: MediaBucketScope;
  objectKey: string;
  actorEmail: string;
  actorRole: AdminRole;
  nonce: string;
  iat: number;
  exp: number;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new Error('Malformed base64url segment');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signPayload(payload: object, secret: string): Promise<string> {
  const bodyB64 = encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyB64));
  const sigB64 = encodeBase64Url(new Uint8Array(sig));
  return `${bodyB64}.${sigB64}`;
}

async function verifySignedToken<T>(token: string, secret: string): Promise<T> {
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid or malformed media token.');
  }

  const [bodyB64, sigB64] = parts;
  let sigBytes: Uint8Array;
  try {
    sigBytes = decodeBase64Url(sigB64);
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid media token encoding.');
  }

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyB64))
  );

  if (!timingSafeEqual(sigBytes, expectedSig)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Media token signature verification failed.');
  }

  try {
    const rawJson = new TextDecoder().decode(decodeBase64Url(bodyB64));
    return JSON.parse(rawJson) as T;
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Malformed media token claims.');
  }
}

export async function issueMediaUploadToken(params: {
  sessionId: string;
  assetId: string;
  bucketScope: MediaBucketScope;
  expectedMimeType: string;
  maxBytes: number;
  actorEmail: string;
  nonce: string;
  ttlSeconds: number;
  secret: string;
  nowEpochSeconds?: number;
}): Promise<{ token: string; expiresAtIso: string }> {
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const exp = nowSec + params.ttlSeconds;
  const payload: MediaUploadTokenPayload = {
    v: 1,
    purpose: 'upload_quarantine',
    sessionId: params.sessionId,
    assetId: params.assetId,
    bucketScope: params.bucketScope,
    expectedMimeType: params.expectedMimeType,
    maxBytes: params.maxBytes,
    actorEmail: params.actorEmail.trim().toLowerCase(),
    nonce: params.nonce,
    iat: nowSec,
    exp,
  };
  const token = await signPayload(payload, params.secret);
  return {
    token,
    expiresAtIso: new Date(exp * 1000).toISOString(),
  };
}

export async function verifyMediaUploadToken(params: {
  token: string;
  expectedSessionId: string;
  expectedAssetId: string;
  expectedActorEmail: string;
  expectedNonce: string;
  secret: string;
  nowEpochSeconds?: number;
}): Promise<MediaUploadTokenPayload> {
  const payload = await verifySignedToken<MediaUploadTokenPayload>(params.token, params.secret);
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);

  if (
    payload.v !== 1 ||
    payload.purpose !== 'upload_quarantine' ||
    payload.sessionId !== params.expectedSessionId ||
    payload.assetId !== params.expectedAssetId ||
    payload.nonce !== params.expectedNonce ||
    payload.actorEmail !== params.expectedActorEmail.trim().toLowerCase()
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Media upload token does not match the active upload session or actor.');
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Media upload token has expired.');
  }

  return payload;
}

export async function issueMediaDownloadToken(params: {
  assetId: string;
  bucketScope: MediaBucketScope;
  objectKey: string;
  actorEmail: string;
  actorRole: AdminRole;
  nonce: string;
  ttlSeconds: number;
  secret: string;
  nowEpochSeconds?: number;
}): Promise<{ token: string; expiresAtIso: string }> {
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const exp = nowSec + params.ttlSeconds;
  const payload: MediaDownloadTokenPayload = {
    v: 1,
    purpose: 'private_download',
    assetId: params.assetId,
    bucketScope: params.bucketScope,
    objectKey: params.objectKey,
    actorEmail: params.actorEmail.trim().toLowerCase(),
    actorRole: params.actorRole,
    nonce: params.nonce,
    iat: nowSec,
    exp,
  };
  const token = await signPayload(payload, params.secret);
  return {
    token,
    expiresAtIso: new Date(exp * 1000).toISOString(),
  };
}

export async function verifyMediaDownloadToken(params: {
  token: string;
  expectedAssetId: string;
  expectedObjectKey: string;
  expectedActorEmail: string;
  secret: string;
  nowEpochSeconds?: number;
}): Promise<MediaDownloadTokenPayload> {
  const payload = await verifySignedToken<MediaDownloadTokenPayload>(params.token, params.secret);
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);

  if (
    payload.v !== 1 ||
    payload.purpose !== 'private_download' ||
    payload.assetId !== params.expectedAssetId ||
    payload.objectKey !== params.expectedObjectKey ||
    payload.actorEmail !== params.expectedActorEmail.trim().toLowerCase() ||
    payload.actorRole !== 'owner'
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Media download token does not match the authorized Owner or asset.');
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Media download token has expired.');
  }

  return payload;
}
