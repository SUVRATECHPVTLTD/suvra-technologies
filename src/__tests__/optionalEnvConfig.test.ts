import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { validateReleaseConfiguration } from '../../scripts/validate-production-release.mjs';

function runFreshBunScript(script: string, extraEnv: Record<string, string | undefined>) {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k.startsWith('VITE_')) continue;
    cleanEnv[k] = v;
  }
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v !== undefined) {
      cleanEnv[k] = v;
    }
  }
  const stdout = execFileSync(process.execPath, ['-e', script], {
    cwd: process.cwd(),
    env: cleanEnv,
    encoding: 'utf8',
  });
  return JSON.parse(stdout.trim());
}

const SAMPLE_ENQUIRY_PAYLOAD = {
  fullName: 'Aarav Sharma',
  email: 'aarav@example.com',
  phone: '+91 9876543210',
  companyName: 'Example Ventures',
  services: ['web-development'],
  projectDescription: 'Building a fast static website with future enquiry intake.',
  budgetRange: 'Under ₹50,000',
  timeline: '1–2 months',
  consent: true,
  enquiryNoticeAcknowledged: true,
  processingConsent: true,
};

describe('Optional frontend environment variables when APIs are disabled', () => {
  test('apiClient and assistant stay cleanly disabled with zero fake fallbacks when VITE_API_BASE_URL and VITE_PRIVACY_NOTICE_VERSION are unset', () => {
    const result = runFreshBunScript(
      `
        let fetchCalls = 0;
        globalThis.fetch = async () => {
          fetchCalls += 1;
          throw new Error('Unexpected fetch call');
        };
        const { suvraApi } = await import('./src/services/apiClient.ts');
        const { ASSISTANT_REMOTE_AI_ENABLED, ASSISTANT_API_BASE_URL } = await import('./src/config/assistant.ts');
        const enquiry = await suvraApi.submitEnquiry(${JSON.stringify(SAMPLE_ENQUIRY_PAYLOAD)});
        const pricing = await suvraApi.fetchPublicPricing();
        const articles = await suvraApi.fetchPublicArticles();
        console.log(JSON.stringify({
          isRemoteApiEnabled: suvraApi.isRemoteApiEnabled(),
          isRemoteApiConfigured: suvraApi.isRemoteApiConfigured(),
          isCmsApiEnabled: suvraApi.isCmsApiEnabled(),
          isPricingApiEnabled: suvraApi.isPricingApiEnabled(),
          isMediaApiEnabled: suvraApi.isMediaApiEnabled(),
          assistantRemoteEnabled: ASSISTANT_REMOTE_AI_ENABLED,
          assistantApiBaseUrl: ASSISTANT_API_BASE_URL,
          privacyNoticeVersion: suvraApi.getPrivacyNoticeVersion(),
          turnstileSiteKey: suvraApi.getTurnstileSiteKey(),
          enquiryOk: enquiry.ok,
          enquiryMode: enquiry.data?.mode,
          enquirySource: enquiry.source,
          pricingOk: pricing.ok,
          pricingSource: pricing.source,
          pricingPublicationEnabled: pricing.data?.publicationEnabled,
          pricingCurrency: pricing.data?.currency,
          articlesOk: articles.ok,
          articlesSource: articles.source,
          fetchCalls,
        }));
      `,
      {}
    );

    expect(result.isRemoteApiEnabled).toBe(false);
    expect(result.isRemoteApiConfigured).toBe(false);
    expect(result.isCmsApiEnabled).toBe(false);
    expect(result.isPricingApiEnabled).toBe(false);
    expect(result.isMediaApiEnabled).toBe(false);
    expect(result.assistantRemoteEnabled).toBe(false);
    expect(result.assistantApiBaseUrl).toBe('');
    expect(result.privacyNoticeVersion).toBe('');
    expect(result.turnstileSiteKey).toBe('');
    expect(result.enquiryOk).toBe(true);
    expect(result.enquiryMode).toBe('preview-draft');
    expect(result.enquirySource).toBe('local-fixture');
    expect(result.pricingOk).toBe(true);
    expect(result.pricingSource).toBe('local-fixture');
    expect(result.pricingPublicationEnabled).toBe(false);
    expect(result.pricingCurrency).toBe('INR');
    expect(result.articlesOk).toBe(true);
    expect(result.articlesSource).toBe('local-fixture');
    expect(result.fetchCalls).toBe(0);
  });

  test('submitEnquiry fails closed without network call when remote enquiry API is enabled without VITE_PRIVACY_NOTICE_VERSION', () => {
    const result = runFreshBunScript(
      `
        let fetchCalls = 0;
        globalThis.fetch = async () => {
          fetchCalls += 1;
          throw new Error('Unexpected fetch call');
        };
        const { suvraApi } = await import('./src/services/apiClient.ts');
        const enquiry = await suvraApi.submitEnquiry(${JSON.stringify(SAMPLE_ENQUIRY_PAYLOAD)});
        console.log(JSON.stringify({
          isRemoteApiEnabled: suvraApi.isRemoteApiEnabled(),
          privacyNoticeVersion: suvraApi.getPrivacyNoticeVersion(),
          ok: enquiry.ok,
          code: enquiry.code,
          fetchCalls,
        }));
      `,
      {
        VITE_ENABLE_ENQUIRY_API: 'true',
        VITE_API_BASE_URL: 'https://api.example.invalid',
      }
    );

    expect(result.isRemoteApiEnabled).toBe(true);
    expect(result.privacyNoticeVersion).toBe('');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('MISSING_PRIVACY_NOTICE_VERSION');
    expect(result.fetchCalls).toBe(0);
  });

  test('submitEnquiry preserves configured VITE_API_BASE_URL and VITE_PRIVACY_NOTICE_VERSION when enabled', () => {
    const result = runFreshBunScript(
      `
        let capturedUrl = '';
        let capturedNoticeVersion = '';
        globalThis.fetch = async (url, init) => {
          capturedUrl = String(url);
          const body = JSON.parse(String(init?.body || '{}'));
          capturedNoticeVersion = body.privacyNoticeVersion || '';
          return new Response(JSON.stringify({
            success: true,
            data: {
              mode: 'submitted',
              referenceCode: 'SUV-TEST-1',
              status: 'new',
              timestampIso: '2026-12-31T00:00:00.000Z',
              notice: 'Recorded',
            },
          }), { status: 201, headers: { 'Content-Type': 'application/json' } });
        };
        const { suvraApi } = await import('./src/services/apiClient.ts');
        const enquiry = await suvraApi.submitEnquiry(${JSON.stringify(SAMPLE_ENQUIRY_PAYLOAD)});
        console.log(JSON.stringify({
          privacyNoticeVersion: suvraApi.getPrivacyNoticeVersion(),
          ok: enquiry.ok,
          mode: enquiry.data?.mode,
          capturedUrl,
          capturedNoticeVersion,
        }));
      `,
      {
        VITE_ENABLE_ENQUIRY_API: 'true',
        VITE_API_BASE_URL: 'https://api.example.invalid',
        VITE_PRIVACY_NOTICE_VERSION: 'v2026-01',
      }
    );

    expect(result.privacyNoticeVersion).toBe('v2026-01');
    expect(result.ok).toBe(true);
    expect(result.mode).toBe('submitted');
    expect(result.capturedUrl).toBe('https://api.example.invalid/api/enquiries');
    expect(result.capturedNoticeVersion).toBe('v2026-01');
  });

  test('.env.example leaves VITE_API_BASE_URL and VITE_PRIVACY_NOTICE_VERSION blank by default', () => {
    const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
    expect(envExample).toContain('VITE_API_BASE_URL=""');
    expect(envExample).toContain('VITE_PRIVACY_NOTICE_VERSION=""');
    expect(envExample).not.toContain('b04-local-test-v1');
  });

  test('validateReleaseConfiguration treats VITE_API_BASE_URL and VITE_PRIVACY_NOTICE_VERSION as optional when disabled, and rejects missing/draft notice version when enabled', () => {
    const baseStagingEnv = {
      APP_ENV: 'staging',
      CLOUDFLARE_ACCOUNT_ID: '98f006bee4385d7eb9111708b291723f',
      D1_DATABASE_ID: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
      ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
      ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      DEV_AUTH_EMAIL: '',
      MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
      MEDIA_STORAGE_TIER_POLICY: 'standard_only',
      ENABLE_ENQUIRY_INTAKE: 'false',
      VITE_ENABLE_ENQUIRY_API: 'false',
      VITE_ENABLE_CMS_API: 'false',
      VITE_ENABLE_PRICING_API: 'false',
      VITE_ENABLE_MEDIA_API: 'false',
      VITE_ENABLE_ASSISTANT_AI: 'false',
      VITE_API_BASE_URL: '',
      VITE_PRIVACY_NOTICE_VERSION: '',
    };

    const disabledCheck = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: baseStagingEnv,
      repoRoot: process.cwd(),
    });
    expect(
      disabledCheck.issues.some((i: { field?: string }) => i.field === 'enquiry_gate' || i.field === 'api_base_url')
    ).toBe(false);

    const enabledMissingNotice = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: {
        ...baseStagingEnv,
        VITE_ENABLE_ENQUIRY_API: 'true',
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v2026-01',
        ENQUIRY_RETENTION_DAYS: '365',
        LEGAL_PRIVACY_APPROVED: 'true',
        VITE_PRIVACY_NOTICE_VERSION: '',
      },
      repoRoot: process.cwd(),
    });
    expect(
      enabledMissingNotice.issues.some((i: { message: string }) =>
        i.message.includes('VITE_PRIVACY_NOTICE_VERSION')
      )
    ).toBe(true);

    const enabledDraftNotice = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: {
        ...baseStagingEnv,
        VITE_ENABLE_ENQUIRY_API: 'true',
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v2026-01',
        ENQUIRY_RETENTION_DAYS: '365',
        LEGAL_PRIVACY_APPROVED: 'true',
        VITE_PRIVACY_NOTICE_VERSION: 'b04-local-test-v1',
      },
      repoRoot: process.cwd(),
    });
    expect(
      enabledDraftNotice.issues.some((i: { message: string }) =>
        i.message.includes('VITE_PRIVACY_NOTICE_VERSION')
      )
    ).toBe(true);

    const enabledValidNotice = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: {
        ...baseStagingEnv,
        VITE_ENABLE_ENQUIRY_API: 'true',
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v2026-01',
        ENQUIRY_RETENTION_DAYS: '365',
        LEGAL_PRIVACY_APPROVED: 'true',
        VITE_PRIVACY_NOTICE_VERSION: 'v2026-01',
      },
      repoRoot: process.cwd(),
    });
    expect(
      enabledValidNotice.issues.some((i: { field?: string }) => i.field === 'enquiry_gate')
    ).toBe(false);
  });
});
