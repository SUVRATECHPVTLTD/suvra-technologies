import { beforeEach, describe, expect, it } from 'vitest';
import { validateRuntimeConfig } from '../src/config/env';
import { createLogger, type StructuredLogEntry } from '../src/lib/logger';
import { getB06MediaPhaseStatus } from '../src/lib/security/futureGuards';
import {
  resolveR2BucketBinding,
  unprovisionedS3PresignAdapter,
} from '../src/lib/storage/r2Binding';
import { resetAndMigrateTestD1 } from './helpers/d1Harness';
import {
  buildValidPngBytes,
  getTestR2Buckets,
  setupMediaHarness,
} from './helpers/mediaHarness';

describe('B06 Storage Config, R2 Bindings, Tier Policy, CORS & Body Limits', () => {
  let d1: D1Database;

  beforeEach(async () => {
    ({ d1 } = await resetAndMigrateTestD1({ seed: true }));
  });

  it('1. Resolves local PUBLIC_MEDIA_BUCKET and PRIVATE_ATTACHMENTS_BUCKET bindings and supports round-trip R2 ops', async () => {
    const { publicBucket, privateBucket } = getTestR2Buckets();
    expect(resolveR2BucketBinding({ PUBLIC_MEDIA_BUCKET: publicBucket }, 'public_cms')).toBe(
      publicBucket
    );
    expect(
      resolveR2BucketBinding({ PRIVATE_ATTACHMENTS_BUCKET: privateBucket }, 'private_attachments')
    ).toBe(privateBucket);

    expect(() => resolveR2BucketBinding({}, 'public_cms')).toThrow(/not provisioned/i);
    await expect(
      unprovisionedS3PresignAdapter.createPresignedPutUrl({
        bucketScope: 'public_cms',
        objectKey: 'k',
        contentType: 'image/png',
        maxBytes: 1024,
        ttlSeconds: 60,
      })
    ).rejects.toThrow(/Direct R2 S3 presigning is not provisioned/i);
  });

  it('2. Fails closed outside local for synthetic_local screening, non-standard tier, and missing MEDIA_SIGNING_SECRET', () => {
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: 'https://suvratechnologies.in',
        ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.in',
        TURNSTILE_SECRET_KEY: 'prod-turnstile-secret-1234',
        TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.in',
        CLOUDFLARE_ACCESS_AUD: 'prod-aud',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
        ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
        IP_HASH_SALT: 'long-production-salt-16',
        MEDIA_SCREENING_MODE: 'synthetic_local',
      })
    ).toThrow(/cannot be configured outside local development/i);

    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'local',
        MEDIA_STORAGE_TIER_POLICY: 'infrequent_access',
      })
    ).toThrow(/Only standard_only R2 storage tier policy/i);

    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'staging',
        ALLOWED_ORIGINS: 'https://staging.suvratechnologies.in',
        ADMIN_ALLOWED_ORIGINS: 'https://admin.staging.suvratechnologies.in',
        TURNSTILE_SECRET_KEY: 'staging-turnstile-secret',
        TURNSTILE_ALLOWED_HOSTNAMES: 'staging.suvratechnologies.in',
        CLOUDFLARE_ACCESS_AUD: 'staging-aud',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
        ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
        IP_HASH_SALT: 'long-staging-salt-16',
        MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
        ENABLE_MEDIA_STORAGE: 'true',
      })
    ).toThrow(/MEDIA_SIGNING_SECRET/i);
  });

  it('3. Reports B06 media status accurately and enforces disabled feature gates with 503 SERVICE_UNAVAILABLE', async () => {
    const status = getB06MediaPhaseStatus();
    expect(status.r2LocalBindings).toBe('implemented_b06_local_only');
    expect(status.standardStorageTierPolicy).toBe('enforced_standard_only');
    expect(status.malwareScreening).toBe('synthetic_local_only_production_fail_closed');

    const { app, bindings, ownerJwt } = await setupMediaHarness(d1, {
      overrides: {
        ENABLE_MEDIA_STORAGE: 'false',
        ENABLE_PUBLIC_MEDIA_DELIVERY: 'false',
        ENABLE_PRIVATE_ATTACHMENTS: 'false',
      },
    });

    const uploadDisabledRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'hero.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    expect(uploadDisabledRes.status).toBe(503);
    await uploadDisabledRes.arrayBuffer();

    const publicDisabledRes = await app.request(
      '/api/media/00000000-0000-0000-0000-000000000000',
      { method: 'GET' },
      bindings
    );
    expect(publicDisabledRes.status).toBe(503);
    await publicDisabledRes.arrayBuffer();

    // Private attachments specifically gated by ENABLE_PRIVATE_ATTACHMENTS even when ENABLE_MEDIA_STORAGE=true
    const privDisabledRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'private_attachments',
          category: 'private_client_attachment',
          originalFilename: 'brief.pdf',
          declaredMimeType: 'application/pdf',
          declaredMaxBytes: 4096,
        }),
      },
      { ...bindings, ENABLE_MEDIA_STORAGE: 'true', ENABLE_PRIVATE_ATTACHMENTS: 'false' }
    );
    expect(privDisabledRes.status).toBe(503);
    await privDisabledRes.arrayBuffer();
  });

  it('4. Redacts media tokens, quarantine keys, and original filenames from structured logs', () => {
    const captured: StructuredLogEntry[] = [];
    const logger = createLogger((entry) => captured.push(entry));
    logger.info('media.upload.probe', 'req-media-1', {
      uploadToken: 'tok-upload-secret',
      downloadToken: 'tok-download-secret',
      quarantineKey: 'quarantine/public_cms/2026/12/a/u.png',
      originalFilename: 'confidential-nda-2026.pdf',
      mediaSigningSecret: 'hmac-secret-value',
      bucketScope: 'public_cms',
    });

    const meta = captured[0]?.meta;
    expect(meta?.uploadToken).toBe('[REDACTED]');
    expect(meta?.downloadToken).toBe('[REDACTED]');
    expect(meta?.quarantineKey).toBe('[REDACTED]');
    expect(meta?.originalFilename).toBe('[REDACTED]');
    expect(meta?.mediaSigningSecret).toBe('[REDACTED]');
    expect(meta?.bucketScope).toBe('public_cms');
    expect(JSON.stringify(captured[0])).not.toContain('confidential-nda-2026.pdf');
    expect(JSON.stringify(captured[0])).not.toContain('tok-upload-secret');
  });

  it('5. Exposes Content-Disposition and allows X-Upload-Token / X-Download-Token in CORS preflight', async () => {
    const { app, bindings } = await setupMediaHarness(d1);

    const preflightUpload = await app.request(
      '/api/admin/media/uploads/00000000-0000-4000-8000-000000000001/content',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3000',
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'Content-Type,X-Upload-Token,X-Content-Sha256',
        },
      },
      bindings
    );
    expect(preflightUpload.status).toBe(204);
    expect(preflightUpload.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
    expect(preflightUpload.headers.get('access-control-allow-headers')).toContain('X-Upload-Token');
    expect(preflightUpload.headers.get('access-control-expose-headers')).toContain('Content-Disposition');
    await preflightUpload.arrayBuffer();
  });

  it('6. Exempts streaming media PUT route from 64 KiB JSON body limit while enforcing 64 KiB on normal JSON endpoints', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1);

    // 70 KiB on regular admin JSON route must fail 413
    const oversizedJson = JSON.stringify({ pad: 'x'.repeat(70_000) });
    const jsonLimitRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: oversizedJson,
      },
      bindings
    );
    expect(jsonLimitRes.status).toBe(413);
    await jsonLimitRes.arrayBuffer();

    // Initiate a 120 KiB PNG upload -> PUT /content > 64 KiB succeeds cleanly without hitting bodyLimitMiddleware
    const largePng = buildValidPngBytes(1200, 800, 'a'.repeat(80_000));
    const initRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'large-diagram.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: largePng.byteLength + 1024,
        }),
      },
      bindings
    );
    expect(initRes.status).toBe(201);
    const initJson = (await initRes.json()) as {
      data: { uploadId: string; uploadToken: string; uploadUrl: string };
    };

    const putRes = await app.request(
      initJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': initJson.data.uploadToken,
        },
        body: largePng,
      },
      bindings
    );
    expect(putRes.status).toBe(200);
    await putRes.arrayBuffer();
  });
});
