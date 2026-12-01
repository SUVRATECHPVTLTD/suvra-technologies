import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { validateRuntimeConfig } from '../src/config/env';
import { unprovisionedDatabaseBoundary } from '../src/lib/db/boundary';
import { createLogger, sanitizeLogMeta, type StructuredLogEntry } from '../src/lib/logger';
import {
  getB02SecurityPhaseStatus,
  getB03PersistencePhaseStatus,
} from '../src/lib/security/futureGuards';

describe('Suvra API Worker — Config Validation, Secret Isolation & PII Logging', () => {
  it('11. Fails safely in staging/production when ALLOWED_ORIGINS is missing, wildcard, or non-HTTPS', () => {
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: '',
      })
    ).toThrow(/origin policy/i);

    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'staging',
        ALLOWED_ORIGINS: '*',
      })
    ).toThrow(/Wildcard CORS origins/i);

    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: 'http://suvra.example.in',
      })
    ).toThrow(/protocol/i);

    const validProd = validateRuntimeConfig({
      APP_ENV: 'production',
      APP_NAME: 'suvra-api',
      APP_VERSION: '0.2.0-b02',
      ALLOWED_ORIGINS: 'https://suvratechnologies.example,https://www.suvratechnologies.example',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.example',
      ENABLE_ASSISTANT_AI: 'false',
      TURNSTILE_SECRET_KEY: 'prod-turnstile-secret-placeholder',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.example,www.suvratechnologies.example',
      CLOUDFLARE_ACCESS_AUD: 'prod-access-aud-tag',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.example',
      IP_HASH_SALT: 'long-secure-production-salt-value',
    });
    expect(validProd.allowedOrigins).toEqual([
      'https://suvratechnologies.example',
      'https://www.suvratechnologies.example',
    ]);
    expect(validProd.adminAllowedOrigins).toEqual(['https://admin.suvratechnologies.example']);
  });

  it('12. Returns sanitized 500 CONFIG_ERROR when production worker lacks origin config without leaking bindings', async () => {
    const logs: StructuredLogEntry[] = [];
    const app = createApp({ logSink: (entry) => logs.push(entry) });

    const res = await app.request('/api/health', undefined, {
      APP_ENV: 'production',
      ALLOWED_ORIGINS: '',
      TURNSTILE_SECRET_KEY: 'super-secret-do-not-leak',
    });

    expect(res.status).toBe(500);
    const bodyText = await res.text();
    expect(bodyText).toContain('CONFIG_ERROR');
    expect(bodyText).not.toContain('super-secret-do-not-leak');
    expect(bodyText).not.toContain('TURNSTILE_SECRET_KEY');
    expect(bodyText).not.toContain('ALLOWED_ORIGINS');
  });

  it('13. Sanitizes unhandled runtime errors and strips stack traces/secrets from responses', async () => {
    const logs: StructuredLogEntry[] = [];
    const app = createApp({ logSink: (entry) => logs.push(entry) });

    app.get('/api/_boom-test', () => {
      throw new Error('D1_SECRET_LEAK /workers/suvra-api/src/index.ts');
    });

    const res = await app.request('/api/_boom-test', undefined, {
      APP_ENV: 'local',
      ALLOWED_ORIGINS: 'http://localhost:3000',
    });

    expect(res.status).toBe(500);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string; message: string; requestId: string };
    };

    expect(body.success).toBe(false);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(body.error.message).toBe('An unexpected internal server error occurred.');
    expect(JSON.stringify(body)).not.toContain('D1_SECRET_LEAK');
    expect(JSON.stringify(body)).not.toContain('src/index.ts');
    expect(logs.some((entry) => entry.event === 'http.request.unhandled_error')).toBe(true);
  });

  it('14. Never echoes future secrets configured in env on GET /api/version', async () => {
    const app = createApp({ logSink: () => {} });
    const res = await app.request('/api/version', undefined, {
      APP_ENV: 'local',
      APP_NAME: 'suvra-api',
      APP_VERSION: '0.1.0-b01',
      ALLOWED_ORIGINS: 'http://localhost:3000',
      TURNSTILE_SECRET_KEY: 'secret-turnstile-token-value',
      CLOUDFLARE_ACCESS_AUD: 'secret-access-aud-value',
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('secret-turnstile-token-value');
    expect(text).not.toContain('secret-access-aud-value');
  });

  it('15. Logger automatically redacts PII fields, credentials, headers, and raw bodies', () => {
    const captured: StructuredLogEntry[] = [];
    const logger = createLogger((entry) => captured.push(entry));

    logger.info('enquiry.probe', 'req-test-1234', {
      method: 'POST',
      path: '/api/enquiries',
      fullName: 'Ravi Ranjan',
      email: 'ofclsuvratech@gmail.com',
      phone: '+91 7281921311',
      projectDescription: 'Confidential scope text',
      authorization: 'Bearer secret-jwt',
      cookie: 'session=abc',
      cfAccessJwtAssertion: 'jwt-value',
      turnstileToken: 'ts-token',
      rawBody: '{"email":"test"}',
    });

    const sanitized = sanitizeLogMeta({
      email: 'user@example.com',
      status: 200,
    });

    expect(sanitized).toEqual({ email: '[REDACTED]', status: 200 });
    expect(captured).toHaveLength(1);
    const meta = captured[0]?.meta;
    expect(meta?.method).toBe('POST');
    expect(meta?.fullName).toBe('[REDACTED]');
    expect(meta?.email).toBe('[REDACTED]');
    expect(meta?.phone).toBe('[REDACTED]');
    expect(meta?.projectDescription).toBe('[REDACTED]');
    expect(meta?.authorization).toBe('[REDACTED]');
    expect(meta?.cookie).toBe('[REDACTED]');
    expect(meta?.turnstileToken).toBe('[REDACTED]');
    expect(meta?.rawBody).toBe('[REDACTED]');
    expect(JSON.stringify(captured[0])).not.toContain('Ravi Ranjan');
    expect(JSON.stringify(captured[0])).not.toContain('7281921311');
  });

  it('16. Blocks premature AI activation and reports DB/Turnstile/Zero Trust honestly as unprovisioned', () => {
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'local',
        ENABLE_ASSISTANT_AI: 'true',
      })
    ).toThrow(/Live AI mode cannot be enabled/);

    expect(unprovisionedDatabaseBoundary.getReadinessState()).toEqual({
      state: 'not_provisioned',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'Cloudflare D1 binding is not provisioned in this context.',
    });

    expect(getB02SecurityPhaseStatus()).toEqual({
      turnstileEngine: 'implemented_b02',
      zeroTrustJwtVerifier: 'implemented_b02',
      rbacEngine: 'implemented_b02',
      rateLimiting: 'implemented_b02',
      idempotency: 'implemented_b02',
      d1Persistence: 'deferred_to_b03',
    });

    expect(getB03PersistencePhaseStatus()).toEqual({
      d1LocalBinding: 'implemented_b03',
      drizzleSchemaAndMigrations: 'implemented_b03',
      repositoriesAndIdempotency: 'implemented_b03',
      publicEnquiryApi: 'deferred_to_b04',
      r2AndWorkersAi: 'deferred_to_b05',
    });
  });
});
