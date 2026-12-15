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
});
