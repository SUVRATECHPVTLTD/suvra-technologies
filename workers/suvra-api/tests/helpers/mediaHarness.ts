import { env } from 'cloudflare:workers';
import { createApp } from '../../src/app';
import { createDatabaseClient } from '../../src/db/client';
import { createAdminIdentitiesRepository } from '../../src/db/repositories';
import { createZeroTrustJwtVerifier, type JwkKeyRecord } from '../../src/lib/auth/jwt';
import { computeSha256Hex } from '../../src/lib/media/fileValidation';
import type { WorkerBindings } from '../../src/types/api';

interface TestR2Env {
  PUBLIC_MEDIA_BUCKET?: R2Bucket;
  PRIVATE_ATTACHMENTS_BUCKET?: R2Bucket;
}

export function getTestR2Buckets(): {
  publicBucket: R2Bucket;
  privateBucket: R2Bucket;
} {
  const typed = env as unknown as TestR2Env;
  if (!typed.PUBLIC_MEDIA_BUCKET || !typed.PRIVATE_ATTACHMENTS_BUCKET) {
    throw new Error('Local R2 bucket bindings are unavailable in Vitest worker pool.');
  }
  return {
    publicBucket: typed.PUBLIC_MEDIA_BUCKET,
    privateBucket: typed.PRIVATE_ATTACHMENTS_BUCKET,
  };
}

export async function clearBucketObjects(bucket: R2Bucket): Promise<void> {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list(cursor ? { cursor, limit: 100 } : { limit: 100 });
    for (const obj of listed.objects) {
      await bucket.delete(obj.key);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

export async function clearTestR2Buckets(): Promise<void> {
  const { publicBucket, privateBucket } = getTestR2Buckets();
  await clearBucketObjects(publicBucket);
  await clearBucketObjects(privateBucket);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generateEcSigner(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const publicJwk: JwkKeyRecord = {
    ...exported,
    kty: 'EC',
    crv: 'P-256',
    kid,
    alg: 'ES256',
    use: 'sig',
  };
  return { privateKey: pair.privateKey, publicJwk };
}

async function signEcJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>
): Promise<string> {
  const headerSeg = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }))
  );
  const payloadSeg = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const input = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, input);
  return `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function setupMediaHarness(
  d1: D1Database,
  options?: {
    overrides?: Partial<WorkerBindings>;
    captureLogs?: boolean;
  }
) {
  await clearTestR2Buckets();
  const { publicBucket, privateBucket } = getTestR2Buckets();
  const db = createDatabaseClient(d1);
  const adminRepo = createAdminIdentitiesRepository(db);

  await adminRepo.registerExplicitIdentity({
    id: 'b06-media-owner',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b06-owner',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'owner@suvratechnologies.in',
    role: 'owner',
    isActive: true,
  });
  await adminRepo.registerExplicitIdentity({
    id: 'b06-media-editor',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b06-editor',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'editor@suvratechnologies.in',
    role: 'editor',
    isActive: true,
  });

  const logs: unknown[] = [];
  const ec = await generateEcSigner('ec-b06-media');
  const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
  const app = createApp({
    logSink: (entry) => {
      if (options?.captureLogs) logs.push(entry);
    },
    jwtVerifier,
    allowTestAdaptersForTesting: true,
  });

  const now = Math.floor(Date.now() / 1_000);
  const ownerJwt = await signEcJwt(ec.privateKey, 'ec-b06-media', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b06-owner',
    email: 'owner@suvratechnologies.in',
    exp: now + 600,
  });
  const editorJwt = await signEcJwt(ec.privateKey, 'ec-b06-media', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b06-editor',
    email: 'editor@suvratechnologies.in',
    exp: now + 600,
  });

  const bindings: WorkerBindings = {
    APP_ENV: 'local',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    ADMIN_ALLOWED_ORIGINS: 'http://localhost:3000',
    ENABLE_PUBLIC_CMS_API: 'true',
    ENABLE_PRICING_PUBLICATION: 'true',
    ENABLE_MEDIA_STORAGE: 'true',
    ENABLE_PUBLIC_MEDIA_DELIVERY: 'true',
    ENABLE_PRIVATE_ATTACHMENTS: 'true',
    ENFORCE_ZERO_TRUST: 'true',
    CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies.in',
    IP_HASH_SALT: 'b06-local-media-salt-16chars',
    MEDIA_SIGNING_SECRET: 'b06-local-hmac-signing-secret-at-least-32-chars!!',
    MEDIA_STORAGE_TIER_POLICY: 'standard_only',
    MEDIA_SCREENING_MODE: 'synthetic_local',
    DB: d1,
    PUBLIC_MEDIA_BUCKET: publicBucket,
    PRIVATE_ATTACHMENTS_BUCKET: privateBucket,
    ...options?.overrides,
  };

  return { app, bindings, ownerJwt, editorJwt, publicBucket, privateBucket, logs };
}

export function buildValidPngBytes(width = 1280, height = 720, extraPayload = ''): Uint8Array<ArrayBuffer> {
  const extra = new TextEncoder().encode(extraPayload);
  const ihdrAndData = 8 + 25 + extra.byteLength + 12;
  const bytes = new Uint8Array(ihdrAndData);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  bytes.set(sig, 0);

  // IHDR length = 13
  bytes[8] = 0;
  bytes[9] = 0;
  bytes[10] = 0;
  bytes[11] = 13;
  // 'IHDR'
  bytes[12] = 0x49;
  bytes[13] = 0x48;
  bytes[14] = 0x44;
  bytes[15] = 0x52;
  // width BE
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  // height BE
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  // bit depth 8, color type 6
  bytes[24] = 8;
  bytes[25] = 6;

  if (extra.byteLength > 0) {
    bytes.set(extra, 33);
  }

  // IEND chunk near tail (length 0 + 'IEND' + 4-byte CRC)
  const tailOffset = 33 + extra.byteLength;
  bytes[tailOffset + 4] = 0x49;
  bytes[tailOffset + 5] = 0x45;
  bytes[tailOffset + 6] = 0x4e;
  bytes[tailOffset + 7] = 0x44;
  return bytes;
}

export function buildValidJpegBytes(width = 800, height = 600): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(26);
  // SOI
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  // SOF0 marker
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  // segment length = 11
  bytes[4] = 0x00;
  bytes[5] = 0x0b;
  // precision = 8
  bytes[6] = 0x08;
  // height BE
  bytes[7] = (height >>> 8) & 0xff;
  bytes[8] = height & 0xff;
  // width BE
  bytes[9] = (width >>> 8) & 0xff;
  bytes[10] = width & 0xff;
  // EOI
  bytes[24] = 0xff;
  bytes[25] = 0xd9;
  return bytes;
}

export function buildValidWebpBytes(width = 1200, height = 630): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(32);
  const enc = new TextEncoder();
  bytes.set(enc.encode('RIFF'), 0);
  const riffSize = bytes.byteLength - 8;
  bytes[4] = riffSize & 0xff;
  bytes[5] = (riffSize >>> 8) & 0xff;
  bytes[6] = (riffSize >>> 16) & 0xff;
  bytes[7] = (riffSize >>> 24) & 0xff;
  bytes.set(enc.encode('WEBP'), 8);
  bytes.set(enc.encode('VP8X'), 12);
  bytes[16] = 10;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  bytes[24] = wMinus1 & 0xff;
  bytes[25] = (wMinus1 >>> 8) & 0xff;
  bytes[26] = (wMinus1 >>> 16) & 0xff;
  bytes[27] = hMinus1 & 0xff;
  bytes[28] = (hMinus1 >>> 8) & 0xff;
  bytes[29] = (hMinus1 >>> 16) & 0xff;
  return bytes;
}

export function buildValidPdfBytes(extraText = 'Suvra NDA Brief'): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    `%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${extraText}\n%%EOF\n`
  );
}

export async function uploadCompleteMediaAsset(params: {
  app: ReturnType<typeof createApp>;
  bindings: WorkerBindings;
  jwt: string;
  bucketScope: 'public_cms' | 'private_attachments';
  category:
    | 'cms_article_cover'
    | 'cms_case_study_visual'
    | 'cms_portfolio_asset'
    | 'client_authorization_evidence'
    | 'private_client_attachment'
    | 'private_admin_document';
  filename: string;
  mimeType: string;
  bytes: Uint8Array<ArrayBuffer>;
  altText?: string;
  approveWithJwt?: string;
  isClientAuthorizedProject?: boolean;
  clientAuthorizationId?: string;
  legalHold?: boolean;
}) {
  const sha256 = await computeSha256Hex(params.bytes);
  const initRes = await params.app.request(
    '/api/admin/media/uploads',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cf-Access-Jwt-Assertion': params.jwt,
      },
      body: JSON.stringify({
        bucketScope: params.bucketScope,
        category: params.category,
        originalFilename: params.filename,
        declaredMimeType: params.mimeType,
        declaredMaxBytes: Math.max(2048, params.bytes.byteLength + 512),
        declaredSha256: sha256,
        ...(params.altText ? { altText: params.altText } : {}),
        ...(params.isClientAuthorizedProject !== undefined
          ? { isClientAuthorizedProject: params.isClientAuthorizedProject }
          : {}),
        ...(params.clientAuthorizationId ? { clientAuthorizationId: params.clientAuthorizationId } : {}),
        ...(params.legalHold !== undefined ? { legalHold: params.legalHold } : {}),
      }),
    },
    params.bindings
  );
  if (initRes.status !== 201) {
    throw new Error(`Expected 201 initiate, got ${initRes.status}: ${await initRes.text()}`);
  }
  const initJson = (await initRes.json()) as {
    data: { uploadId: string; assetId: string; uploadToken: string; uploadUrl: string };
  };

  const putRes = await params.app.request(
    initJson.data.uploadUrl,
    {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        'Cf-Access-Jwt-Assertion': params.jwt,
        'X-Upload-Token': initJson.data.uploadToken,
        'X-Content-Sha256': sha256,
      },
      body: params.bytes,
    },
    params.bindings
  );
  if (putRes.status !== 200) {
    throw new Error(`Expected 200 quarantine put, got ${putRes.status}: ${await putRes.text()}`);
  }
  await putRes.arrayBuffer();

  const completeRes = await params.app.request(
    `/api/admin/media/uploads/${initJson.data.uploadId}/complete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cf-Access-Jwt-Assertion': params.jwt,
      },
      body: JSON.stringify({}),
    },
    params.bindings
  );
  if (completeRes.status !== 200) {
    throw new Error(`Expected 200 complete, got ${completeRes.status}: ${await completeRes.text()}`);
  }
  const completeJson = (await completeRes.json()) as {
    data: {
      uploadId: string;
      asset: { id: string; version: number; lifecycleStatus: string; objectKey: string; byteSize: number };
    };
  };

  let currentAsset = completeJson.data.asset;
  if (params.approveWithJwt) {
    const subRes = await params.app.request(
      `/api/admin/media/${currentAsset.id}/submit-review`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': params.jwt,
        },
        body: JSON.stringify({ expectedVersion: currentAsset.version }),
      },
      params.bindings
    );
    if (subRes.status !== 200) {
      throw new Error(`Expected 200 submit-review, got ${subRes.status}: ${await subRes.text()}`);
    }
    const subJson = (await subRes.json()) as { data: { asset: typeof currentAsset } };

    const appRes = await params.app.request(
      `/api/admin/media/${currentAsset.id}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': params.approveWithJwt,
        },
        body: JSON.stringify({ expectedVersion: subJson.data.asset.version }),
      },
      params.bindings
    );
    if (appRes.status !== 200) {
      throw new Error(`Expected 200 approve, got ${appRes.status}: ${await appRes.text()}`);
    }
    const appJson = (await appRes.json()) as { data: { asset: typeof currentAsset } };
    currentAsset = appJson.data.asset;
  }

  return { uploadId: initJson.data.uploadId, asset: currentAsset, sha256 };
}
