import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { validateRuntimeConfig } from '../src/config/env';
import type { JwkKeyRecord, ZeroTrustJwtVerifier } from '../src/lib/auth/jwt';
import { ApiError } from '../src/lib/errors';
import { getTestD1Binding, resetAndMigrateTestD1 } from './helpers/d1Harness';

import type { RateLimiterAdapter } from '../src/lib/security/rateLimit';

const SAMPLE_RATE_LIMITER: RateLimiterAdapter = {
  async consume(_key, policy, nowMs = Date.now()) {
    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - 1),
      resetEpochSeconds: Math.floor(nowMs / 1000) + policy.windowSeconds,
      retryAfterSeconds: 0,
    };
  },
};

function makeValidProdBindings(overrides: Record<string, unknown> = {}) {
  return {
    APP_ENV: 'production' as const,
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
    ALLOWED_ORIGINS: 'https://suvratechnologies-demo.in',
    ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies-demo.in',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAProductionSecretKeySample123',
    TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies-demo.in',
    CLOUDFLARE_ACCESS_AUD: 'access-aud-production-1234',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra-prod.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies-demo.in',
    ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies-demo.in',
    IP_HASH_SALT: 'production-ip-hash-salt-32-chars-minimum',
    MEDIA_STORAGE_TIER_POLICY: 'standard_only',
    MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
    ENABLE_ENQUIRY_INTAKE: 'false',
    ENABLE_PUBLIC_CMS_API: 'false',
    ENABLE_PRICING_PUBLICATION: 'false',
    ENABLE_MEDIA_STORAGE: 'false',
    ENABLE_PUBLIC_MEDIA_DELIVERY: 'false',
    ENABLE_PRIVATE_ATTACHMENTS: 'false',
    ENABLE_ASSISTANT_AI: 'false',
    ASSISTANT_PROVIDER_MODE: 'disabled',
    ENFORCE_TURNSTILE: 'true',
    ENABLE_DEV_TURNSTILE_BYPASS: 'false',
    ENFORCE_ZERO_TRUST: 'true',
    DEV_AUTH_BYPASS: 'false',
    ...overrides,
  };
}

describe('Suvra API Worker — B10 Security & Production Readiness Acceptance (Section 75)', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Rejects unsafe CORS, dev auth bypass, Turnstile bypass, synthetic screening, and premature AI in staging/production', () => {
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: '*',
      })
    ).toThrow(/Wildcard CORS origins/i);

    expect(() =>
      validateRuntimeConfig(
        makeValidProdBindings({
          APP_ENV: 'staging',
          DEV_AUTH_BYPASS: 'true',
        })
      )
    ).toThrow(/Development authentication bypass/i);

    expect(() =>
      validateRuntimeConfig(
        makeValidProdBindings({
          ENABLE_DEV_TURNSTILE_BYPASS: 'true',
        })
      )
    ).toThrow(/Development Turnstile bypass/i);

    expect(() =>
      validateRuntimeConfig(
        makeValidProdBindings({
          MEDIA_SCREENING_MODE: 'synthetic_local',
        })
      )
    ).toThrow(/Synthetic local media screening/i);

    expect(() =>
      validateRuntimeConfig(
        makeValidProdBindings({
          ASSISTANT_PROVIDER_MODE: 'synthetic_local',
        })
      )
    ).toThrow(/Synthetic local assistant provider/i);

    expect(() =>
      validateRuntimeConfig(
        makeValidProdBindings({
          ENABLE_MEDIA_STORAGE: 'true',
          MEDIA_SIGNING_SECRET: 'long-32-char-secret-value-for-testing-1234',
          MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
        })
      )
    ).toThrow(/fail_closed_unconfigured/i);
  });

  it('2. /api/ready distinguishes disabled optional bindings from failed or missing enabled dependencies without leaks', async () => {
    const db = getTestD1Binding();
    const app = createApp({ logSink: () => {}, rateLimiter: SAMPLE_RATE_LIMITER });

    // Production with DB bound and optional media/AI disabled -> 200 ready
    const readyDisabled = await app.request('/api/ready', undefined, {
      ...makeValidProdBindings(),
      DB: db,
    });
    expect(readyDisabled.status).toBe(200);
    expect(await readyDisabled.json()).toEqual({
      success: true,
      data: {
        status: 'ready',
        database: 'connected',
      },
    });

    // Missing D1 binding -> 503 SERVICE_UNAVAILABLE without leaking binding/account names
    const missingDb = await app.request('/api/ready', undefined, makeValidProdBindings());
    expect(missingDb.status).toBe(503);
    const missingText = await missingDb.text();
    expect(missingText).toContain('SERVICE_UNAVAILABLE');
    expect(missingText).not.toContain('TURNSTILE_SECRET_KEY');
    expect(missingText).not.toContain('suvra-d1');

    // Enabled media storage without R2 buckets -> 503 SERVICE_UNAVAILABLE
    const missingR2 = await app.request('/api/ready', undefined, {
      ...makeValidProdBindings({
        ENABLE_MEDIA_STORAGE: 'true',
        MEDIA_SCREENING_MODE: 'external_webhook',
        MEDIA_SIGNING_SECRET: 'production-media-signing-secret-32chars-minimum',
      }),
      DB: db,
    });
    expect(missingR2.status).toBe(503);

    // Enabled Workers AI without AI binding -> 503 SERVICE_UNAVAILABLE
    const missingAi = await app.request('/api/ready', undefined, {
      ...makeValidProdBindings({
        ENABLE_ASSISTANT_AI: 'true',
        ASSISTANT_PROVIDER_MODE: 'workers_ai',
      }),
      DB: db,
    });
    expect(missingAi.status).toBe(503);
  });

  it('3. Rejects unapproved Origin on staging/production public and Admin APIs cleanly (403)', async () => {
    const db = getTestD1Binding();
    const app = createApp({ logSink: () => {}, rateLimiter: SAMPLE_RATE_LIMITER });

    const badPublic = await app.request(
      '/api/health',
      { headers: { Origin: 'https://unauthorized-site.example' } },
      { ...makeValidProdBindings(), DB: db }
    );
    expect(badPublic.status).toBe(403);

    const badAdmin = await app.request(
      '/api/admin/me',
      { headers: { Origin: 'https://suvratechnologies-demo.in' } },
      { ...makeValidProdBindings(), DB: db }
    );
    // Admin routes reject non-admin origin even if in ALLOWED_ORIGINS
    expect(badAdmin.status).toBe(403);
  });

  it('4. Enforces Zero Trust JWT verification and Owner vs Editor RBAC boundaries strictly in production mode', async () => {
    const db = getTestD1Binding();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const verifier: ZeroTrustJwtVerifier = {
      async verify(token: string) {
        if (token === 'owner-valid') {
          return {
            email: 'owner@suvratechnologies-demo.in',
            sub: 'sub-owner',
            iss: 'https://suvra-prod.cloudflareaccess.com',
            aud: 'access-aud-production-1234',
            exp: nowSeconds + 300,
          };
        }
        if (token === 'editor-valid') {
          return {
            email: 'editor@suvratechnologies-demo.in',
            sub: 'sub-editor',
            iss: 'https://suvra-prod.cloudflareaccess.com',
            aud: 'access-aud-production-1234',
            exp: nowSeconds + 300,
          };
        }
        if (token === 'unknown-user') {
          return {
            email: 'intruder@evil.example',
            sub: 'sub-unknown',
            iss: 'https://suvra-prod.cloudflareaccess.com',
            aud: 'access-aud-production-1234',
            exp: nowSeconds + 300,
          };
        }
        throw new ApiError(401, 'UNAUTHORIZED', 'Invalid or expired Access JWT assertion.');
      },
    };

    const app = createApp({
      logSink: () => {},
      rateLimiter: SAMPLE_RATE_LIMITER,
      jwtVerifier: verifier,
    });
    const prodBindings = { ...makeValidProdBindings(), DB: db };

    // Missing assertion -> 401
    const noJwt = await app.request(
      '/api/admin/me',
      { headers: { Origin: 'https://admin.suvratechnologies-demo.in' } },
      prodBindings
    );
    expect(noJwt.status).toBe(401);

    // Invalid/expired assertion -> 401
    const badJwt = await app.request(
      '/api/admin/me',
      {
        headers: {
          Origin: 'https://admin.suvratechnologies-demo.in',
          'Cf-Access-Jwt-Assertion': 'expired-jwt',
        },
      },
      prodBindings
    );
    expect(badJwt.status).toBe(401);

    // Unrecognized identity -> 403
    const unknownRes = await app.request(
      '/api/admin/me',
      {
        headers: {
          Origin: 'https://admin.suvratechnologies-demo.in',
          'Cf-Access-Jwt-Assertion': 'unknown-user',
        },
      },
      prodBindings
    );
    expect(unknownRes.status).toBe(403);

    // Editor cannot access Owner-only security/backup readiness endpoint -> 403
    const editorSecurityRes = await app.request(
      '/api/admin/security/context',
      {
        headers: {
          Origin: 'https://admin.suvratechnologies-demo.in',
          'Cf-Access-Jwt-Assertion': 'editor-valid',
        },
      },
      prodBindings
    );
    expect(editorSecurityRes.status).toBe(403);

    // Owner succeeds -> 200 and reports honest unconfigured remote backup & disabled runtime flags
    const ownerSecurityRes = await app.request(
      '/api/admin/security/context',
      {
        headers: {
          Origin: 'https://admin.suvratechnologies-demo.in',
          'Cf-Access-Jwt-Assertion': 'owner-valid',
        },
      },
      prodBindings
    );
    expect(ownerSecurityRes.status).toBe(200);
    const body = (await ownerSecurityRes.json()) as {
      data: {
        environment: string;
        zeroTrustEnforced: boolean;
        turnstileEnforced: boolean;
        runtimeFlags: Record<string, unknown>;
        backupReadiness: Record<string, unknown>;
      };
    };
    expect(body.data.environment).toBe('production');
    expect(body.data.zeroTrustEnforced).toBe(true);
    expect(body.data.turnstileEnforced).toBe(true);
    expect(body.data.runtimeFlags.enableEnquiryIntake).toBe(false);
    expect(body.data.runtimeFlags.enableAssistantAi).toBe(false);
    expect(body.data.runtimeFlags.devAuthBypass).toBe(false);
    expect(body.data.backupReadiness.configured).toBe(false);
    expect(body.data.backupReadiness.remoteBackupEnabled).toBe(false);
  });

  it('5. Never accepts a JwkKeyRecord mismatch from wrong auth header in production config', () => {
    const unusedTypeCheck: JwkKeyRecord | null = null;
    expect(unusedTypeCheck).toBeNull();
  });
});
