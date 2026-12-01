import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { validateRuntimeConfig } from '../src/config/env';
import { createZeroTrustJwtVerifier, type JwkKeyRecord } from '../src/lib/auth/jwt';
import { createLogger, type StructuredLogEntry } from '../src/lib/logger';
import {
  InMemorySecurityAuditSink,
  maskEmailForAudit,
  type SecurityAuditEvent,
} from '../src/lib/security/audit';
import { InMemoryIdempotencyAdapter } from '../src/lib/security/idempotency';
import {
  CloudflareBindingRateLimiter,
  InMemorySlidingWindowRateLimiter,
  deriveClientIpHash,
} from '../src/lib/security/rateLimit';
import { createTurnstileVerifier } from '../src/lib/security/turnstile';
import type { WorkerBindings } from '../src/types/api';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeJsonBase64Url(value: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function generateRsaTestKeyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;

  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const publicJwk: JwkKeyRecord = {
    ...exported,
    kty: 'RSA',
    kid,
    alg: 'RS256',
    use: 'sig',
  };
  return { privateKey: pair.privateKey, publicJwk };
}

async function generateEcTestKeyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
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

async function signTestJwt(options: {
  privateKey: CryptoKey;
  alg: 'RS256' | 'ES256';
  kid: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  const headerSegment = encodeJsonBase64Url({
    alg: options.alg,
    kid: options.kid,
    typ: 'JWT',
  });
  const payloadSegment = encodeJsonBase64Url(options.payload);
  const signingInput = new TextEncoder().encode(`${headerSegment}.${payloadSegment}`);

  const signatureBuffer =
    options.alg === 'RS256'
      ? await crypto.subtle.sign('RSASSA-PKCS1-v1_5', options.privateKey, signingInput)
      : await crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          options.privateKey,
          signingInput
        );

  return `${headerSegment}.${payloadSegment}.${toBase64Url(new Uint8Array(signatureBuffer))}`;
}

function buildProductionBindings(overrides?: Partial<WorkerBindings>): WorkerBindings {
  return {
    APP_ENV: 'production',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.2.0-b02',
    ALLOWED_ORIGINS: 'https://suvratechnologies.in,https://www.suvratechnologies.in',
    ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.in',
    ENABLE_ASSISTANT_AI: 'false',
    ENFORCE_TURNSTILE: 'true',
    ENABLE_DEV_TURNSTILE_BYPASS: 'false',
    TURNSTILE_SECRET_KEY: 'turnstile-prod-secret-key',
    TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.in,www.suvratechnologies.in',
    ENFORCE_ZERO_TRUST: 'true',
    DEV_AUTH_BYPASS: 'false',
    CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud-prod-01',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'ravi.owner@suvratechnologies.in',
    ADMIN_EDITOR_EMAILS: 'editor.ops@suvratechnologies.in',
    IP_HASH_SALT: 'suvra-prod-rotating-salt-32chars',
    ...overrides,
  };
}

describe('Suvra API Worker — B02 Security, Auth, RBAC & Request Integrity', () => {
  it('1. Enforces route-specific CORS isolation between public and admin origins', async () => {
    const auditSink = new InMemorySecurityAuditSink();
    const app = createApp({
      logSink: () => {},
      auditSink,
      allowTestAdaptersForTesting: true,
    });
    const env = buildProductionBindings({
      ENFORCE_ZERO_TRUST: 'true',
    });

    // Public origin allowed on /api/health without credentials header
    const publicRes = await app.request(
      '/api/health',
      { headers: { Origin: 'https://suvratechnologies.in' } },
      env
    );
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers.get('access-control-allow-origin')).toBe('https://suvratechnologies.in');
    expect(publicRes.headers.get('access-control-allow-credentials')).toBeNull();

    // Public origin REJECTED on /api/admin/me because it is not in ADMIN_ALLOWED_ORIGINS
    const crossOriginAdminProbe = await app.request(
      '/api/admin/me',
      { headers: { Origin: 'https://suvratechnologies.in' } },
      env
    );
    expect(crossOriginAdminProbe.status).toBe(403);
    expect(
      auditSink
        .getEvents()
        .some((event) => event.eventType === 'CORS_REJECTED' && event.target === 'admin.me')
    ).toBe(true);

    // Admin origin gets exact origin + credentials on preflight for /api/admin/me
    const adminPreflight = await app.request(
      '/api/admin/me',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://admin.suvratechnologies.in',
          'Access-Control-Request-Method': 'GET',
        },
      },
      env
    );
    expect(adminPreflight.status).toBe(204);
    expect(adminPreflight.headers.get('access-control-allow-origin')).toBe(
      'https://admin.suvratechnologies.in'
    );
    expect(adminPreflight.headers.get('access-control-allow-credentials')).toBe('true');

    // Unsupported preflight method & disallowed request header rejected
    const badPreflightMethod = await app.request(
      '/api/health',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://suvratechnologies.in',
          'Access-Control-Request-Method': 'DELETE',
        },
      },
      env
    );
    expect(badPreflightMethod.status).toBe(405);

    const badPreflightHeader = await app.request(
      '/api/health',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://suvratechnologies.in',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'X-Evil-Header',
        },
      },
      env
    );
    expect(badPreflightHeader.status).toBe(403);

    // Unknown route preflight rejected with 404
    const unknownRoutePreflight = await app.request(
      '/api/non-existent-route',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://suvratechnologies.in',
          'Access-Control-Request-Method': 'POST',
        },
      },
      env
    );
    expect(unknownRoutePreflight.status).toBe(404);
  });

  it('2. Scrubs nested PII, JWTs, and emails from structured logs across route scopes', async () => {
    const logs: StructuredLogEntry[] = [];
    const logger = createLogger((entry) => logs.push(entry));

    logger.info('security.probe', 'req-safe-uuid', {
      routeScope: 'public_intake',
      nested: {
        email: 'client@example.com',
        tokenString: 'eyJhbGciOiJSUzI1NiIsImtpZCI6InIxIn0.eyJlbWFpbCI6InVzZXJAZXhhbXBsZS5jb20ifQ.sig12345',
        freeformNote: 'Contact ofclsuvratech@gmail.com for details',
      },
    });

    const serialized = JSON.stringify(logs[0]);
    expect(serialized).not.toContain('client@example.com');
    expect(serialized).not.toContain('ofclsuvratech@gmail.com');
    expect(serialized).not.toContain('eyJhbGci');
    expect(serialized).toContain('[REDACTED_JWT]');
    expect(serialized).toContain('[REDACTED_EMAIL]');
  });

  it('3. Enforces strict Content-Type, UTF-8, prototype-pollution protection, depth limits, and Zod schema on POST /api/security/verify-request', async () => {
    const auditSink = new InMemorySecurityAuditSink();
    const app = createApp({ logSink: () => {}, auditSink });
    const localEnv: WorkerBindings = {
      APP_ENV: 'local',
      ALLOWED_ORIGINS: 'http://localhost:3000',
      ENFORCE_TURNSTILE: 'false',
      ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    };

    // Wrong Content-Type -> 415
    const wrongType = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ probe: 'ok' }),
      },
      localEnv
    );
    expect(wrongType.status).toBe(415);

    // Invalid UTF-8 bytes -> 400
    const badUtf8 = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: new Uint8Array([0xff, 0xfe, 0xfd]),
      },
      localEnv
    );
    expect(badUtf8.status).toBe(400);

    // Prototype-pollution key -> 400
    const protoPollute = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"probe":"ok","__proto__":{"admin":true}}',
      },
      localEnv
    );
    expect(protoPollute.status).toBe(400);

    // Unknown strict field -> 400
    const extraField = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'ok', injectedRole: 'owner' }),
      },
      localEnv
    );
    expect(extraField.status).toBe(400);

    // Excessive nesting depth (>12) -> 400
    let nested = '{"leaf":1}';
    for (let i = 0; i < 15; i += 1) {
      nested = `{"n":${nested}}`;
    }
    const deepPayload = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: nested,
      },
      localEnv
    );
    expect(deepPayload.status).toBe(400);
    expect(auditSink.getEvents().some((e) => e.eventType === 'JSON_REJECTED')).toBe(true);
  });

  it('4. Enforces rate limits with Retry-After, daily salted IP hashes, Cloudflare binding adapter, and fail-closed adapter errors', async () => {
    const rawIp = '203.0.113.42';
    const ipHash = await deriveClientIpHash(rawIp, 'super-secret-salt-value', '2026-11-30');
    expect(ipHash).toHaveLength(64);
    expect(ipHash).not.toContain('203.0.113.42');

    // Different days rotate hash
    const nextDayHash = await deriveClientIpHash(
      rawIp,
      'super-secret-salt-value',
      '2026-12-01'
    );
    expect(nextDayHash).not.toBe(ipHash);

    // CloudflareBindingRateLimiter unit test
    const cfAdapter = new CloudflareBindingRateLimiter({
      limit: async ({ key }) => ({ success: key.includes('ok') }),
    });
    const cfAllow = await cfAdapter.consume('ok-bucket', {
      routeGroup: 'security_check',
      limit: 5,
      windowSeconds: 60,
    });
    expect(cfAllow.allowed).toBe(true);

    const auditSink = new InMemorySecurityAuditSink();
    const rateLimiter = new InMemorySlidingWindowRateLimiter();
    const app = createApp({ logSink: () => {}, auditSink, rateLimiter });
    const localEnv: WorkerBindings = {
      APP_ENV: 'local',
      ENFORCE_TURNSTILE: 'false',
      ENABLE_DEV_TURNSTILE_BYPASS: 'true',
      IP_HASH_SALT: 'test-rate-limit-salt-16ch',
    };

    // Policy limit for securityCheck is 10/min
    for (let i = 0; i < 10; i += 1) {
      const okRes = await app.request(
        '/api/security/verify-request',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': rawIp,
          },
          body: JSON.stringify({ probe: `run-${i}` }),
        },
        localEnv
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('x-ratelimit-limit')).toBe('10');
    }

    const blockedRes = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': rawIp,
        },
        body: JSON.stringify({ probe: 'run-overflow' }),
      },
      localEnv
    );
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('retry-after')).toBeTruthy();
    expect(
      auditSink.getEvents().some((e) => e.eventType === 'RATE_LIMIT_EXCEEDED' && e.outcome === 'deny')
    ).toBe(true);

    // Broken adapter fails closed (503)
    const failingApp = createApp({
      logSink: () => {},
      rateLimiter: {
        consume: async () => {
          throw new Error('rate limiter storage down');
        },
      },
    });
    const failedLimiterRes = await failingApp.request('/api/health', undefined, localEnv);
    expect(failedLimiterRes.status).toBe(503);
  });

  it('5. Verifies Turnstile siteverify hostname pinning & action checks and rejects invalid tokens', async () => {
    const prodEnv = buildProductionBindings();
    const auditSink = new InMemorySecurityAuditSink();

    let lastPostedBody = '';
    const turnstileVerifier = createTurnstileVerifier(async (_url, init) => {
      lastPostedBody = String(init?.body ?? '');
      const params = new URLSearchParams(lastPostedBody);
      const token = params.get('response');
      if (token === 'valid-token-host-ok') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'suvratechnologies.in',
            action: 'security_verify',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (token === 'wrong-hostname-token') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'phishing-clone.example',
            action: 'security_verify',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (token === 'wrong-action-token') {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: 'suvratechnologies.in',
            action: 'login_other',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const app = createApp({
      logSink: () => {},
      auditSink,
      turnstileVerifier,
      allowDiagnosticRoutesInIsolatedTest: true,
      allowTestAdaptersForTesting: true,
    });

    // Missing token -> 403 TURNSTILE_FAILED
    const missingToken = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'no-token' }),
      },
      prodEnv
    );
    expect(missingToken.status).toBe(403);
    const missingJson = (await missingToken.json()) as { error: { code: string } };
    expect(missingJson.error.code).toBe('TURNSTILE_FAILED');

    // Wrong hostname -> 403 TURNSTILE_FAILED
    const wrongHost = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'host-check', turnstileToken: 'wrong-hostname-token' }),
      },
      prodEnv
    );
    expect(wrongHost.status).toBe(403);

    // Wrong action -> 403 TURNSTILE_FAILED
    const wrongAction = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'action-check', turnstileToken: 'wrong-action-token' }),
      },
      prodEnv
    );
    expect(wrongAction.status).toBe(403);

    // Valid token -> 200 + verified siteverify payload includes secret
    const validRes = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'ok-check', turnstileToken: 'valid-token-host-ok' }),
      },
      prodEnv
    );
    expect(validRes.status).toBe(200);
    expect(lastPostedBody).toContain('secret=turnstile-prod-secret-key');
    expect(auditSink.getEvents().some((e) => e.eventType === 'TURNSTILE_VERIFIED')).toBe(true);
  });

  it('6. Cryptographically verifies RS256 & ES256 Zero Trust JWTs, handles kid rotation, and rejects tampered/expired/wrong-claim tokens', async () => {
    const rsa1 = await generateRsaTestKeyPair('rsa-kid-1');
    const ec2 = await generateEcTestKeyPair('ec-kid-2');

    let jwksFetchCount = 0;
    let serveRotatedKey = false;
    const jwtVerifier = createZeroTrustJwtVerifier(async (jwksUrl) => {
      jwksFetchCount += 1;
      expect(jwksUrl).toBe('https://suvra.cloudflareaccess.com/cdn-cgi/access/certs');
      return {
        keys: serveRotatedKey ? [rsa1.publicJwk, ec2.publicJwk] : [rsa1.publicJwk],
      };
    });

    const config = validateRuntimeConfig(buildProductionBindings());
    const now = Math.floor(Date.now() / 1_000);

    // Valid RS256 token
    const validRsaJwt = await signTestJwt({
      privateKey: rsa1.privateKey,
      alg: 'RS256',
      kid: 'rsa-kid-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: ['suvra-admin-aud-prod-01'],
        exp: now + 300,
        nbf: now - 5,
        sub: 'user-owner-01',
        email: 'Ravi.Owner@SuvraTechnologies.in',
      },
    });
    const claimsRsa = await jwtVerifier.verify(validRsaJwt, config, now);
    expect(claimsRsa.email).toBe('ravi.owner@suvratechnologies.in');
    expect(jwksFetchCount).toBe(1);

    // Subsequent call uses cached JWKS without extra fetch
    await jwtVerifier.verify(validRsaJwt, config, now);
    expect(jwksFetchCount).toBe(1);

    // Key rotation triggers refresh for ES256 new kid
    serveRotatedKey = true;
    const validEcJwt = await signTestJwt({
      privateKey: ec2.privateKey,
      alg: 'ES256',
      kid: 'ec-kid-2',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'editor.ops@suvratechnologies.in',
      },
    });
    const claimsEc = await jwtVerifier.verify(validEcJwt, config, now);
    expect(claimsEc.email).toBe('editor.ops@suvratechnologies.in');
    expect(jwksFetchCount).toBe(2);

    // Tampered signature rejected
    const parts = validRsaJwt.split('.');
    const tamperedJwt = `${parts[0]}.${parts[1]}.tamperedSignatureBytes123456`;
    await expect(jwtVerifier.verify(tamperedJwt, config, now)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    // Unsigned alg:none rejected
    const algNoneJwt = `${encodeJsonBase64Url({ alg: 'none', kid: 'rsa-kid-1' })}.${parts[1]}.sig`;
    await expect(jwtVerifier.verify(algNoneJwt, config, now)).rejects.toMatchObject({
      status: 401,
    });

    // Expired token rejected
    const expiredJwt = await signTestJwt({
      privateKey: rsa1.privateKey,
      alg: 'RS256',
      kid: 'rsa-kid-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now - 120,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });
    await expect(jwtVerifier.verify(expiredJwt, config, now)).rejects.toMatchObject({
      status: 401,
    });

    // Wrong audience rejected
    const wrongAudJwt = await signTestJwt({
      privateKey: rsa1.privateKey,
      alg: 'RS256',
      kid: 'rsa-kid-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'wrong-audience',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });
    await expect(jwtVerifier.verify(wrongAudJwt, config, now)).rejects.toMatchObject({
      status: 401,
    });

    // Wrong issuer rejected
    const wrongIssJwt = await signTestJwt({
      privateKey: rsa1.privateKey,
      alg: 'RS256',
      kid: 'rsa-kid-1',
      payload: {
        iss: 'https://evil-tenant.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });
    await expect(jwtVerifier.verify(wrongIssJwt, config, now)).rejects.toMatchObject({
      status: 401,
    });
  });

  it('7. Enforces Owner vs Editor RBAC, cookie/header JWT extraction, allowlist enforcement, and masked audit events', async () => {
    const ec = await generateEcTestKeyPair('admin-ec-1');
    const jwtVerifier = createZeroTrustJwtVerifier(async () => ({
      keys: [ec.publicJwk],
    }));
    const auditSink = new InMemorySecurityAuditSink();
    const app = createApp({
      logSink: () => {},
      auditSink,
      jwtVerifier,
      allowTestAdaptersForTesting: true,
    });
    const env = buildProductionBindings();
    const now = Math.floor(Date.now() / 1_000);

    const ownerToken = await signTestJwt({
      privateKey: ec.privateKey,
      alg: 'ES256',
      kid: 'admin-ec-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });

    const editorToken = await signTestJwt({
      privateKey: ec.privateKey,
      alg: 'ES256',
      kid: 'admin-ec-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'editor.ops@suvratechnologies.in',
      },
    });

    const outsiderToken = await signTestJwt({
      privateKey: ec.privateKey,
      alg: 'ES256',
      kid: 'admin-ec-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'random.outsider@gmail.com',
      },
    });

    // Unauthenticated -> 401
    const unauth = await app.request('/api/admin/me', undefined, env);
    expect(unauth.status).toBe(401);

    // Owner allowed on both /api/admin/me (via header) and /api/admin/security/context
    const ownerMe = await app.request(
      '/api/admin/me',
      { headers: { 'CF-Access-Jwt-Assertion': ownerToken } },
      env
    );
    expect(ownerMe.status).toBe(200);
    const ownerMeJson = (await ownerMe.json()) as { data: { role: string } };
    expect(ownerMeJson.data.role).toBe('owner');

    const ownerSec = await app.request(
      '/api/admin/security/context',
      { headers: { Cookie: `CF_Authorization=${encodeURIComponent(ownerToken)}` } },
      env
    );
    expect(ownerSec.status).toBe(200);

    // Editor allowed on /api/admin/me (via CF_Authorization cookie)
    const editorMe = await app.request(
      '/api/admin/me',
      { headers: { Cookie: `CF_Authorization=${encodeURIComponent(editorToken)}` } },
      env
    );
    expect(editorMe.status).toBe(200);
    const editorMeJson = (await editorMe.json()) as { data: { role: string } };
    expect(editorMeJson.data.role).toBe('editor');

    // Editor DENIED on /api/admin/security/context -> 403 + RBAC_DENIED
    const editorSec = await app.request(
      '/api/admin/security/context',
      { headers: { 'CF-Access-Jwt-Assertion': editorToken } },
      env
    );
    expect(editorSec.status).toBe(403);

    // Valid JWT from non-allowlisted user -> 403
    const outsiderRes = await app.request(
      '/api/admin/me',
      { headers: { 'CF-Access-Jwt-Assertion': outsiderToken } },
      env
    );
    expect(outsiderRes.status).toBe(403);

    const events: readonly SecurityAuditEvent[] = auditSink.getEvents();
    expect(events.some((e) => e.eventType === 'RBAC_DENIED' && e.outcome === 'deny')).toBe(true);
    expect(events.some((e) => e.eventType === 'SECURITY_STATUS_INSPECTED' && e.outcome === 'allow')).toBe(
      true
    );
    // Audit email masking check
    expect(maskEmailForAudit('ravi.owner@suvratechnologies.in')).toBe('ra***@suvratechnologies.in');
    const serializedAudit = JSON.stringify(events);
    expect(serializedAudit).not.toContain('ravi.owner@suvratechnologies.in');
    expect(serializedAudit).not.toContain('editor.ops@suvratechnologies.in');
  });

  it('8. Replays idempotent responses safely, rejects payload mismatch with 409 CONFLICT, and blocks concurrent in-flight keys', async () => {
    const adapter = new InMemoryIdempotencyAdapter();
    const auditSink = new InMemorySecurityAuditSink();
    const app = createApp({ logSink: () => {}, auditSink, idempotencyAdapter: adapter });
    const localEnv: WorkerBindings = {
      APP_ENV: 'local',
      ENFORCE_TURNSTILE: 'false',
      ENABLE_DEV_TURNSTILE_BYPASS: 'true',
      IP_HASH_SALT: 'local-idem-salt-16ch',
    };

    const first = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-key-0001',
        },
        body: JSON.stringify({ probe: 'alpha-payload' }),
      },
      localEnv
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('x-idempotency-replayed')).toBeNull();
    const firstJson = (await first.json()) as { data: { requestId: string; probeEcho: string } };

    // Replay same key + same body -> 200 with X-Idempotency-Replayed: true and preserved security headers
    const replay = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-key-0001',
        },
        body: JSON.stringify({ probe: 'alpha-payload' }),
      },
      localEnv
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get('x-idempotency-replayed')).toBe('true');
    expect(replay.headers.get('x-content-type-options')).toBe('nosniff');
    expect(replay.headers.get('x-request-id')).toBeTruthy();
    const replayJson = (await replay.json()) as { data: { requestId: string; probeEcho: string } };
    expect(replayJson.data.requestId).toBe(firstJson.data.requestId);

    // Same key + DIFFERENT body -> 409 CONFLICT
    const mismatch = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-key-0001',
        },
        body: JSON.stringify({ probe: 'tampered-payload' }),
      },
      localEnv
    );
    expect(mismatch.status).toBe(409);
    const mismatchJson = (await mismatch.json()) as { error: { code: string } };
    expect(mismatchJson.error.code).toBe('CONFLICT');

    // Direct adapter concurrency test: second begin while in_progress -> in_flight
    const directBegin1 = await adapter.begin('POST:/test:ip:concurrent-key', 'fp-1');
    expect(directBegin1.status).toBe('acquired');
    const directBegin2 = await adapter.begin('POST:/test:ip:concurrent-key', 'fp-1');
    expect(directBegin2.status).toBe('in_flight');
  });

  it('9. Enforces fail-closed production activation safeguards and non-local diagnostic route isolation', async () => {
    expect(() =>
      validateRuntimeConfig(buildProductionBindings({ DEV_AUTH_BYPASS: 'true' }))
    ).toThrow(/bypass/i);

    expect(() =>
      validateRuntimeConfig(buildProductionBindings({ ENABLE_DEV_TURNSTILE_BYPASS: 'true' }))
    ).toThrow(/Turnstile bypass/i);

    expect(() =>
      validateRuntimeConfig(buildProductionBindings({ TURNSTILE_SECRET_KEY: '' }))
    ).toThrow(/Turnstile secret key/i);

    expect(() =>
      validateRuntimeConfig(buildProductionBindings({ ADMIN_OWNER_EMAILS: '' }))
    ).toThrow(/owner RBAC allowlist/i);

    expect(() =>
      validateRuntimeConfig(
        buildProductionBindings({ CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://evil-attacker.com' })
      )
    ).toThrow(/cloudflareaccess\.com/i);

    expect(() =>
      validateRuntimeConfig(buildProductionBindings({ IP_HASH_SALT: 'too-short' }))
    ).toThrow(/hashing salt/i);

    // Production app without RATE_LIMITER fails closed (500 CONFIG_ERROR) instead of falling back to in-memory
    const strictProdApp = createApp({ logSink: () => {} });
    const missingLimiterRes = await strictProdApp.request(
      '/api/health',
      undefined,
      buildProductionBindings()
    );
    expect(missingLimiterRes.status).toBe(500);

    // Diagnostic route /api/security/verify-request returns 404 in staging/production
    const prodWithLimiter = buildProductionBindings({
      RATE_LIMITER: { limit: async () => ({ success: true }) },
    });
    const diagRes = await strictProdApp.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probe: 'prod-probe' }),
      },
      prodWithLimiter
    );
    expect(diagRes.status).toBe(404);
  });

  it('10. Replays idempotency safely across single-use Turnstile tokens and enforces JWKS unknown-kid cooldown', async () => {
    let siteverifyCalls = 0;
    const turnstileVerifier = createTurnstileVerifier(async () => {
      siteverifyCalls += 1;
      return new Response(
        JSON.stringify({
          success: siteverifyCalls === 1,
          hostname: 'suvratechnologies.in',
          action: 'security_verify',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const app = createApp({
      logSink: () => {},
      turnstileVerifier,
      allowDiagnosticRoutesInIsolatedTest: true,
      allowTestAdaptersForTesting: true,
    });
    const prodEnv = buildProductionBindings();

    const first = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'turnstile-replay-01',
        },
        body: JSON.stringify({ probe: 'order-1', turnstileToken: 'single-use-token' }),
      },
      prodEnv
    );
    expect(first.status).toBe(200);
    expect(siteverifyCalls).toBe(1);

    // Replay same key + same business payload with already-spent or omitted token returns cached 200 without re-verifying Turnstile
    const replay = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'turnstile-replay-01',
        },
        body: JSON.stringify({ probe: 'order-1' }),
      },
      prodEnv
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get('x-idempotency-replayed')).toBe('true');
    expect(siteverifyCalls).toBe(1);

    // JWKS unknown-kid refresh cooldown guard prevents rapid repeated remote JWKS fetches
    const rsa = await generateRsaTestKeyPair('known-kid');
    let fetchCount = 0;
    const verifier = createZeroTrustJwtVerifier(async () => {
      fetchCount += 1;
      return { keys: [rsa.publicJwk] };
    });
    const cfg = validateRuntimeConfig(buildProductionBindings());
    const now = Math.floor(Date.now() / 1_000);

    const unknownKidJwt1 = await signTestJwt({
      privateKey: rsa.privateKey,
      alg: 'RS256',
      kid: 'attacker-unknown-kid-1',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });
    const unknownKidJwt2 = await signTestJwt({
      privateKey: rsa.privateKey,
      alg: 'RS256',
      kid: 'attacker-unknown-kid-2',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });

    const unknownKidJwt3 = await signTestJwt({
      privateKey: rsa.privateKey,
      alg: 'RS256',
      kid: 'attacker-unknown-kid-3',
      payload: {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud-prod-01',
        exp: now + 300,
        email: 'ravi.owner@suvratechnologies.in',
      },
    });

    await expect(verifier.verify(unknownKidJwt1, cfg, now)).rejects.toMatchObject({ status: 401 });
    expect(fetchCount).toBe(1);
    await expect(verifier.verify(unknownKidJwt2, cfg, now + 2)).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchCount).toBe(2);
    await expect(verifier.verify(unknownKidJwt3, cfg, now + 4)).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchCount).toBe(2);
  });
});
