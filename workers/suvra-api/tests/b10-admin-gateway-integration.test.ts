import { describe, expect, it } from 'vitest';
import { handleAdminGatewayRequest } from '../../../apps/admin/worker/index';
import { createApp } from '../src/app';
import type { ZeroTrustJwtVerifier } from '../src/lib/auth/jwt';

describe('B10-B.4 Same-Origin Admin Worker Gateway -> Hono API Access & CSRF Integration', () => {
  it('permits same-origin staging Admin requests over Service Binding and blocks cross-origin workers.dev requests', async () => {
    const jwtVerifier: ZeroTrustJwtVerifier = {
      async verify(token: string) {
        if (token !== 'valid-owner-jwt') {
          throw new Error('Invalid token');
        }
        return {
          sub: 'sub-owner-1',
          email: 'thedreamjob11@gmail.com',
          aud: ['aud-staging-workers-dev-1234567890'],
          iss: 'https://suvratech.cloudflareaccess.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      },
    };

    const apiApp = createApp({
      allowTestAdaptersForTesting: true,
      jwtVerifier,
    });

    const apiEnvBindings = {
      APP_ENV: 'staging',
      APP_NAME: 'suvra-api',
      APP_VERSION: '0.10.0-b10',
      ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
      ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
      CLOUDFLARE_ACCESS_AUD: 'aud-staging-workers-dev-1234567890',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
      IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
      RATE_LIMITER: {
        limit: async () => ({ success: true }),
      },
    };

    const gatewayEnv = {
      ADMIN_GATEWAY_ENV: 'staging',
      API: {
        fetch: (input: Request | URL | string) => {
          const req = input instanceof Request ? input : new Request(String(input));
          return Promise.resolve(apiApp.fetch(req, apiEnvBindings));
        },
      },
      ASSETS: {
        fetch: async () => new Response('ok', { status: 200 }),
      },
    };

    // 1. Same-origin GET /api/admin/me via Admin gateway passes CORS + Zero Trust
    const meRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          'Sec-Fetch-Site': 'same-origin',
          Cookie: 'CF_Authorization=valid-owner-jwt',
          'X-Dev-Auth-Email': 'spoof@example.com',
        },
      }),
      gatewayEnv
    );
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(meRes.headers.get('Cache-Control')).toBe('no-store');
    const meJson = (await meRes.json()) as {
      success: boolean;
      data: { email: string; role: string; authMethod: string };
    };
    expect(meJson.success).toBe(true);
    expect(meJson.data.email).toBe('thedreamjob11@gmail.com');
    expect(meJson.data.role).toBe('owner');
    expect(meJson.data.authMethod).toBe('cloudflare_zero_trust');

    // 2. Same-origin mutation passes CORS & CSRF checks in Zero Trust middleware (returns 503 only because D1 is unbound)
    const sameOriginPatch = await handleAdminGatewayRequest(
      new Request(
        'https://suvra-admin-staging.suvratech.workers.dev/api/admin/enquiries/enq-12345678/status',
        {
          method: 'PATCH',
          headers: {
            Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
            'Sec-Fetch-Site': 'same-origin',
            Cookie: 'CF_Authorization=valid-owner-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'triaged', expectedVersion: 1 }),
        }
      ),
      gatewayEnv
    );
    expect(sameOriginPatch.status).toBe(503);

    // 3. Cross-site header on mutation is blocked 403 by CSRF defense even when Origin matches Admin
    const crossSitePatch = await handleAdminGatewayRequest(
      new Request(
        'https://suvra-admin-staging.suvratech.workers.dev/api/admin/enquiries/enq-12345678/status',
        {
          method: 'PATCH',
          headers: {
            Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
            'Sec-Fetch-Site': 'cross-site',
            Cookie: 'CF_Authorization=valid-owner-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'triaged', expectedVersion: 1 }),
        }
      ),
      gatewayEnv
    );
    expect(crossSitePatch.status).toBe(403);

    // 4. Non-admin public API routes are blocked with 404 on Admin origin before reaching Hono API
    const forbiddenPublicProxy = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      gatewayEnv
    );
    expect(forbiddenPublicProxy.status).toBe(404);

    // 5. Cross-origin Admin API calls from public live/staging/preview origins are rejected with 403
    for (const disallowedOrigin of [
      'https://www.suvratech.workers.dev',
      'https://suvra-staging.suvratech.workers.dev',
      'https://evil-preview.suvratech.workers.dev',
    ]) {
      const rejected = await apiApp.fetch(
        new Request('https://suvra-api-staging.suvratech.workers.dev/api/admin/me', {
          headers: {
            Origin: disallowedOrigin,
            Cookie: 'CF_Authorization=valid-owner-jwt',
          },
        }),
        apiEnvBindings
      );
      expect(rejected.status).toBe(403);
    }
  });

  it('enforces real ES256 Zero Trust JWT signature, issuer, aud, exp, nbf, RBAC, deactivated D1 identity, and unset gateway env fail-closed stripping', async () => {
    const {
      beforeEach,
      createDatabaseClient,
      createAdminIdentitiesRepository,
      createZeroTrustJwtVerifier,
      getTestD1Binding,
      resetAndMigrateTestD1,
    } = await (async () => {
      const vitestMod = await import('vitest');
      const clientMod = await import('../src/db/client');
      const repoMod = await import('../src/db/repositories');
      const jwtMod = await import('../src/lib/auth/jwt');
      const d1Mod = await import('./helpers/d1Harness');
      return {
        ...vitestMod,
        ...clientMod,
        ...repoMod,
        ...jwtMod,
        ...d1Mod,
      };
    })();
    void beforeEach;

    const toBase64Url = (bytes: Uint8Array): string => {
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]!);
      }
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    const generateEcSigner = async (kid: string) => {
      const pair = (await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
      )) as CryptoKeyPair;
      const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
      return {
        privateKey: pair.privateKey,
        publicJwk: {
          ...exported,
          kty: 'EC',
          crv: 'P-256',
          kid,
          alg: 'ES256',
          use: 'sig',
        },
      };
    };

    const signJwt = async (
      privateKey: CryptoKey,
      header: Record<string, unknown>,
      payload: Record<string, unknown>
    ) => {
      const headerSeg = toBase64Url(new TextEncoder().encode(JSON.stringify(header)));
      const payloadSeg = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
      const sig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        new TextEncoder().encode(`${headerSeg}.${payloadSeg}`)
      );
      return `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sig))}`;
    };

    await resetAndMigrateTestD1({ seed: false });
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const adminRepo = createAdminIdentitiesRepository(db);

    const trustedEc = await generateEcSigner('suvra-zt-ec-staging-1');
    const rogueEc = await generateEcSigner('suvra-zt-ec-staging-1');
    const realJwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [trustedEc.publicJwk] }));

    const apiApp = createApp({
      allowTestAdaptersForTesting: true,
      jwtVerifier: realJwtVerifier,
    });

    const stagingAud = 'aud-staging-workers-dev-real-verify-123456';
    const apiEnvBindings = {
      APP_ENV: 'staging',
      APP_NAME: 'suvra-api',
      APP_VERSION: '0.10.0-b10',
      ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
      ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
      CLOUDFLARE_ACCESS_AUD: stagingAud,
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com,deactivated.owner@suvratech.local',
      ADMIN_EDITOR_EMAILS: 'editor@suvratech.local',
      IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
      DB: d1,
      RATE_LIMITER: {
        limit: async () => ({ success: true }),
      },
    };

    // Unset ADMIN_GATEWAY_ENV must STILL fail-closed and strip X-Dev-Auth-Email!
    const gatewayUnsetEnv = {
      API: {
        fetch: (input: Request | URL | string) => {
          const req = input instanceof Request ? input : new Request(String(input));
          return Promise.resolve(apiApp.fetch(req, apiEnvBindings));
        },
      },
      ASSETS: {
        fetch: async () =>
          new Response('<!doctype html><html><body>Admin</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
      },
    };

    const now = Math.floor(Date.now() / 1000);
    const validHeader = { alg: 'ES256', kid: 'suvra-zt-ec-staging-1', typ: 'JWT' };
    const validOwnerPayload = {
      iss: 'https://suvratech.cloudflareaccess.com',
      aud: [stagingAud],
      sub: 'sub-owner-primary',
      email: 'thedreamjob11@gmail.com',
      iat: now - 10,
      exp: now + 600,
    };

    const validOwnerJwt = await signJwt(trustedEc.privateKey, validHeader, validOwnerPayload);

    // 1. Admin HTML assets get noindex, DENY, no-referrer, and no-store
    const htmlAssetRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/'),
      gatewayUnsetEnv
    );
    expect(htmlAssetRes.status).toBe(200);
    expect(htmlAssetRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(htmlAssetRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(htmlAssetRes.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(htmlAssetRes.headers.get('Cache-Control')).toBe('no-store');

    // 2. Owner real ES256 token passes /api/admin/me and Owner-only /api/admin/security/context
    const secCtxRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/security/context', {
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          'Sec-Fetch-Site': 'same-origin',
          'CF-Access-Jwt-Assertion': validOwnerJwt,
          'X-Dev-Auth-Email': 'rogue@example.com',
        },
      }),
      gatewayUnsetEnv
    );
    expect(secCtxRes.status).toBe(200);
    const secCtxJson = (await secCtxRes.json()) as {
      success: boolean;
      data: { environment: string; zeroTrustEnforced: boolean; runtimeFlags: { devAuthBypass: boolean } };
    };
    expect(secCtxJson.success).toBe(true);
    expect(secCtxJson.data.environment).toBe('staging');
    expect(secCtxJson.data.zeroTrustEnforced).toBe(true);
    expect(secCtxJson.data.runtimeFlags.devAuthBypass).toBe(false);

    // 3. Reject missing, malformed, expired, future-nbf, forged, alg=none, alg=HS256, wrong iss, cross-env aud
    const missingRes = await apiApp.fetch(
      new Request('https://suvra-api-staging.suvratech.workers.dev/api/admin/me'),
      apiEnvBindings
    );
    expect(missingRes.status).toBe(401);

    const unsignedAlgNone = `${toBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: 'none', kid: 'suvra-zt-ec-staging-1', typ: 'JWT' }))
    )}.${toBase64Url(new TextEncoder().encode(JSON.stringify(validOwnerPayload)))}.`;

    const hmacKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('super-secret-hs256-key-confusion'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const hsHeaderSeg = toBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: 'HS256', kid: 'suvra-zt-ec-staging-1', typ: 'JWT' }))
    );
    const hsPayloadSeg = toBase64Url(new TextEncoder().encode(JSON.stringify(validOwnerPayload)));
    const hsSig = await crypto.subtle.sign(
      'HMAC',
      hmacKey,
      new TextEncoder().encode(`${hsHeaderSeg}.${hsPayloadSeg}`)
    );
    const hsConfusionJwt = `${hsHeaderSeg}.${hsPayloadSeg}.${toBase64Url(new Uint8Array(hsSig))}`;

    const rejected401Tokens = [
      'not-even-three-segments',
      'a.b.c',
      await signJwt(trustedEc.privateKey, validHeader, { ...validOwnerPayload, exp: now - 120 }),
      await signJwt(trustedEc.privateKey, validHeader, { ...validOwnerPayload, nbf: now + 180 }),
      await signJwt(rogueEc.privateKey, validHeader, validOwnerPayload),
      unsignedAlgNone,
      hsConfusionJwt,
      await signJwt(trustedEc.privateKey, validHeader, {
        ...validOwnerPayload,
        iss: 'https://rogue-team.cloudflareaccess.com',
      }),
      await signJwt(trustedEc.privateKey, validHeader, {
        ...validOwnerPayload,
        aud: ['aud-production-workers-dev-cross-env-999'],
      }),
    ];

    for (const badToken of rejected401Tokens) {
      const res = await handleAdminGatewayRequest(
        new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
          headers: {
            Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
            'CF-Access-Jwt-Assertion': badToken,
          },
        }),
        gatewayUnsetEnv
      );
      expect(res.status).toBe(401);
    }

    // 4. Reject non-allowlisted authenticated email & deactivated persisted D1 identity (403)
    const unknownEmailJwt = await signJwt(trustedEc.privateKey, validHeader, {
      ...validOwnerPayload,
      sub: 'sub-stranger',
      email: 'stranger@gmail.com',
    });
    const strangerRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          'CF-Access-Jwt-Assertion': unknownEmailJwt,
        },
      }),
      gatewayUnsetEnv
    );
    expect(strangerRes.status).toBe(403);

    await adminRepo.registerExplicitIdentity({
      id: 'admin-deactivated-staging-1',
      provider: 'cloudflare_access',
      providerSubject: 'sub-deactivated-old',
      issuer: 'https://suvratech.cloudflareaccess.com',
      verifiedEmail: 'deactivated.owner@suvratech.local',
      role: 'owner',
      isActive: false,
    });
    const deactivatedJwt = await signJwt(trustedEc.privateKey, validHeader, {
      ...validOwnerPayload,
      sub: 'sub-deactivated-old',
      email: 'deactivated.owner@suvratech.local',
    });
    const deactivatedRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          'CF-Access-Jwt-Assertion': deactivatedJwt,
        },
      }),
      gatewayUnsetEnv
    );
    expect(deactivatedRes.status).toBe(403);

    // 5. RBAC strict enforcement: Editor allowed /api/admin/me, denied Owner-only security/audit/pricing approve
    const editorJwt = await signJwt(trustedEc.privateKey, validHeader, {
      ...validOwnerPayload,
      sub: 'sub-editor-1',
      email: 'editor@suvratech.local',
    });
    const editorMeRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
      }),
      gatewayUnsetEnv
    );
    expect(editorMeRes.status).toBe(200);
    const editorMeJson = (await editorMeRes.json()) as { data: { role: string } };
    expect(editorMeJson.data.role).toBe('editor');

    for (const ownerOnlyReq of [
      { path: '/api/admin/security/context', method: 'GET' },
      { path: '/api/admin/audit-logs', method: 'GET' },
      { path: '/api/admin/pricing/tier-001/approve', method: 'POST' },
    ]) {
      const deniedRes = await handleAdminGatewayRequest(
        new Request(`https://suvra-admin-staging.suvratech.workers.dev${ownerOnlyReq.path}`, {
          method: ownerOnlyReq.method,
          headers: {
            Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
            'Sec-Fetch-Site': 'same-origin',
            'CF-Access-Jwt-Assertion': editorJwt,
            ...(ownerOnlyReq.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(ownerOnlyReq.method === 'POST' ? { body: JSON.stringify({ expectedVersion: 1 }) } : {}),
        }),
        gatewayUnsetEnv
      );
      expect(deniedRes.status).toBe(403);
    }
  });

  it('enforces Turnstile server-side hostname isolation, action matching, replay protection, and fail-closed provider errors across staging and www', async () => {
    const { validateRuntimeConfig } = await import('../src/config/env');
    const { createTurnstileVerifier } = await import('../src/lib/security/turnstile');

    const stagingRuntimeConfig = validateRuntimeConfig({
      APP_ENV: 'staging',
      ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
      ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      CLOUDFLARE_ACCESS_AUD: 'aud-staging-workers-dev-1234567890',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
      IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
    });

    const prodRuntimeConfig = validateRuntimeConfig({
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
      ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-prod.suvratech.workers.dev',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_ALLOWED_HOSTNAMES: 'www.suvratech.workers.dev',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAProdTurnstileSecretSample',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      CLOUDFLARE_ACCESS_AUD: 'aud-prod-workers-dev-9876543210',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
      IP_HASH_SALT: 'prod-workers-dev-salt-entropy-over-16',
    });

    // Missing TURNSTILE_ALLOWED_HOSTNAMES or secret in staging/production must fail closed
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'staging',
        ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
        ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
        ENFORCE_TURNSTILE: 'true',
        TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
        CLOUDFLARE_ACCESS_AUD: 'aud-staging',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
        ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
        IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
      })
    ).toThrow(/allowed hostnames/i);

    const usedTokens = new Set<string>();
    const siteverifyVerifier = createTurnstileVerifier(async (_input, init) => {
      const form = new URLSearchParams(String(init?.body || ''));
      const token = form.get('response') || '';
      const secret = form.get('secret') || '';

      if (token === 'trigger-500-outage-token') {
        return new Response('upstream error', { status: 500 });
      }
      if (token === 'trigger-network-timeout') {
        throw new Error('ECONNRESET');
      }
      if (token === 'wrong-hostname-www-token') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'www.suvratech.workers.dev',
            action: 'enquiry_submit',
          }),
          { status: 200 }
        );
      }
      if (token === 'wrong-action-token') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'suvra-staging.suvratech.workers.dev',
            action: 'newsletter_signup',
          }),
          { status: 200 }
        );
      }
      if (usedTokens.has(token)) {
        return new Response(
          JSON.stringify({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
          { status: 200 }
        );
      }
      usedTokens.add(token);

      const expectedHost =
        secret === '0x4AAAAAAStagingTurnstileSecretSample'
          ? 'suvra-staging.suvratech.workers.dev'
          : 'www.suvratech.workers.dev';
      return new Response(
        JSON.stringify({
          success: true,
          hostname: expectedHost,
          action: 'enquiry_submit',
        }),
        { status: 200 }
      );
    });

    // Valid isolated staging & prod verifications
    const stagingOk = await siteverifyVerifier.verify(
      {
        token: 'valid-staging-token-001',
        expectedAction: 'enquiry_submit',
        idempotencyKey: 'idem-stg-1',
      },
      stagingRuntimeConfig
    );
    expect(stagingOk.verified).toBe(true);
    expect(stagingOk.hostname).toBe('suvra-staging.suvratech.workers.dev');

    // Replay of single-use staging token fails closed
    await expect(
      siteverifyVerifier.verify(
        {
          token: 'valid-staging-token-001',
          expectedAction: 'enquiry_submit',
          idempotencyKey: 'idem-stg-2',
        },
        stagingRuntimeConfig
      )
    ).rejects.toMatchObject({ status: 403, code: 'TURNSTILE_FAILED' });

    const prodOk = await siteverifyVerifier.verify(
      {
        token: 'valid-www-prod-token-001',
        expectedAction: 'enquiry_submit',
        idempotencyKey: 'idem-prod-1',
      },
      prodRuntimeConfig
    );
    expect(prodOk.verified).toBe(true);
    expect(prodOk.hostname).toBe('www.suvratech.workers.dev');

    // Missing/malformed, hostname mismatch, action mismatch, HTTP 500, and network error all fail closed (403)
    for (const badToken of [
      '',
      'short',
      'wrong-hostname-www-token',
      'wrong-action-token',
      'trigger-500-outage-token',
      'trigger-network-timeout',
    ]) {
      await expect(
        siteverifyVerifier.verify(
          {
            token: badToken,
            expectedAction: 'enquiry_submit',
            idempotencyKey: `idem-bad-${badToken || 'empty'}`,
          },
          stagingRuntimeConfig
        )
      ).rejects.toMatchObject({ status: 403, code: 'TURNSTILE_FAILED' });
    }
  });
});
