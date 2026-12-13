import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeGuardedDeploy } from '../../scripts/guarded-deploy.mjs';
import {
  LOCAL_SENTINEL_D1_ID,
  validateReleaseConfiguration,
} from '../../scripts/validate-production-release.mjs';

function makeValidAccountId(seed = 'a') {
  return seed.repeat(32);
}

function makeEnvText(obj: Record<string, string>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}="${v}"`)
    .join('\n')
    .concat('\n');
}

function makeValidStagingMap(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'staging',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
    CLOUDFLARE_ACCOUNT_ID: makeValidAccountId('a'),
    ALLOWED_ORIGINS: 'https://staging.suvratechnologies-demo.in',
    ADMIN_ALLOWED_ORIGINS: 'https://staging-admin.suvratechnologies-demo.in',
    D1_DATABASE_ID: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    CLOUDFLARE_ACCESS_AUD: 'access-staging-aud-1234567890',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra-staging.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies-demo.in',
    TURNSTILE_ALLOWED_HOSTNAMES: 'staging.suvratechnologies-demo.in',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingSecretSampleKey123456',
    VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAStagingSiteKey123456',
    IP_HASH_SALT: 'staging-salt-entropy-string-over-16-chars',
    ENFORCE_TURNSTILE: 'true',
    ENABLE_DEV_TURNSTILE_BYPASS: 'false',
    ENFORCE_ZERO_TRUST: 'true',
    DEV_AUTH_BYPASS: 'false',
    VITE_ENABLE_LOCAL_DEV_AUTH: 'false',
    MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
    MEDIA_STORAGE_TIER_POLICY: 'standard_only',
    ENABLE_MEDIA_STORAGE: 'false',
    ENABLE_ASSISTANT_AI: 'false',
    VITE_ENABLE_ASSISTANT_AI: 'false',
    ASSISTANT_PROVIDER_MODE: 'disabled',
    ASSISTANT_MAX_DAILY_REQUESTS: '500',
    ASSISTANT_MAX_DAILY_NEURONS: '8000',
    ALLOW_INDEXING: 'false',
    VITE_ALLOW_INDEXING: 'false',
    OWNER_REMOTE_ACTIVATION_APPROVED: 'true',
    ...overrides,
  };
}

function makeValidProdMap(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'production',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
    CLOUDFLARE_ACCOUNT_ID: makeValidAccountId('a'),
    SITE_URL: 'https://suvratechnologies-demo.in',
    VITE_SITE_URL: 'https://suvratechnologies-demo.in',
    ALLOWED_ORIGINS: 'https://suvratechnologies-demo.in',
    ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies-demo.in',
    D1_DATABASE_ID: '11111111-2222-4333-8444-555555555555',
    CLOUDFLARE_ACCESS_AUD: 'access-prod-aud-9876543210',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra-prod.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies-demo.in',
    TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies-demo.in',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAProductionSecretSampleKey123456',
    VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAProductionSiteKey123456',
    IP_HASH_SALT: 'prod-salt-entropy-string-more-than-16-chars',
    ENFORCE_TURNSTILE: 'true',
    ENABLE_DEV_TURNSTILE_BYPASS: 'false',
    ENFORCE_ZERO_TRUST: 'true',
    DEV_AUTH_BYPASS: 'false',
    VITE_ENABLE_LOCAL_DEV_AUTH: 'false',
    MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
    MEDIA_STORAGE_TIER_POLICY: 'standard_only',
    ENABLE_MEDIA_STORAGE: 'false',
    ENABLE_ASSISTANT_AI: 'false',
    VITE_ENABLE_ASSISTANT_AI: 'false',
    ASSISTANT_PROVIDER_MODE: 'disabled',
    ASSISTANT_MAX_DAILY_REQUESTS: '500',
    ASSISTANT_MAX_DAILY_NEURONS: '8000',
    ALLOW_INDEXING: 'false',
    VITE_ALLOW_INDEXING: 'false',
    OWNER_REMOTE_ACTIVATION_APPROVED: 'true',
    ...overrides,
  };
}

function makeWranglerFixture(overrides?: {
  stagingD1?: Array<Record<string, unknown>>;
  prodD1?: Array<Record<string, unknown>>;
  prodVars?: Record<string, string>;
  workersDev?: boolean;
}) {
  return {
    name: 'suvra-api',
    main: 'src/index.ts',
    account_id: makeValidAccountId('a'),
    workers_dev: overrides?.workersDev ?? false,
    env: {
      staging: {
        name: 'suvra-api-staging',
        d1_databases: overrides?.stagingD1 ?? [
          {
            binding: 'DB',
            database_name: 'suvra-d1-staging',
            database_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          },
        ],
        r2_buckets: [],
        vars: {
          APP_ENV: 'staging',
          DEV_AUTH_BYPASS: 'false',
          ENABLE_DEV_TURNSTILE_BYPASS: 'false',
          ENFORCE_ZERO_TRUST: 'true',
          ENFORCE_TURNSTILE: 'true',
          ASSISTANT_PROVIDER_MODE: 'disabled',
          MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
        },
      },
      production: {
        name: 'suvra-api-prod',
        d1_databases: overrides?.prodD1 ?? [
          {
            binding: 'DB',
            database_name: 'suvra-d1-production',
            database_id: '11111111-2222-4333-8444-555555555555',
          },
        ],
        r2_buckets: [],
        vars: overrides?.prodVars ?? {
          APP_ENV: 'production',
          DEV_AUTH_BYPASS: 'false',
          ENABLE_DEV_TURNSTILE_BYPASS: 'false',
          ENFORCE_ZERO_TRUST: 'true',
          ENFORCE_TURNSTILE: 'true',
          ASSISTANT_PROVIDER_MODE: 'disabled',
          MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
        },
      },
    },
  };
}

describe('[B10-R2.9] Enforced Production Release Validation & Guarded Deploy Entry Point', () => {
  test('1. Rejects NaN, Infinity, negative numbers, floats, empty numeric values, and over-ceiling limits', () => {
    const prod = makeValidProdMap();
    const staging = makeValidStagingMap();
    const badNumerics: Array<[string, unknown, string]> = [
      ['ASSISTANT_MAX_DAILY_REQUESTS', 'NaN', 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_DAILY_REQUESTS', NaN, 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_DAILY_NEURONS', 'Infinity', 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_DAILY_NEURONS', Infinity, 'INVALID_NUMERIC_LIMIT'],
      ['MAX_BODY_BYTES', '-1024', 'INVALID_NUMERIC_LIMIT'],
      ['MAX_BODY_BYTES', -1024, 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_SESSION_REQUESTS', '5.5', 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_CONTEXT_TURNS', '', 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_REQUEST_TIMEOUT_MS', '12000ms', 'INVALID_NUMERIC_LIMIT'],
      ['ASSISTANT_MAX_DAILY_REQUESTS', '501', 'UNEXPECTED_AI_ACTIVATION'],
      ['ASSISTANT_MAX_DAILY_NEURONS', '8001', 'UNEXPECTED_AI_ACTIVATION'],
      ['MAX_PENDING_MEDIA_UPLOADS', '999', 'INVALID_NUMERIC_LIMIT'],
    ];

    for (const [key, val, expectedCode] of badNumerics) {
      const res = validateReleaseConfiguration({
        target: 'production',
        service: 'api',
        env: { ...prod, [key]: val },
        peerEnv: staging,
        requirePeerEnv: true,
        requireAccountIdentity: true,
        wranglerConfig: makeWranglerFixture(),
        checkDeployRefusal: true,
      });
      expect(res.ok).toBe(false);
      expect(res.deployAllowed).toBe(false);
      expect(res.issues.some((i: { code: string }) => i.code === expectedCode)).toBe(true);
    }
  });

  test('2. Strictly enforces allowlists for MEDIA_SCREENING_MODE & ASSISTANT_PROVIDER_MODE (rejects arbitrary strings)', () => {
    const prod = makeValidProdMap();
    const staging = makeValidStagingMap();

    for (const badScreening of ['synthetic_local', 'disabled', 'arbitrary_custom_mode', 'bypass', '']) {
      const res = validateReleaseConfiguration({
        target: 'production',
        service: 'api',
        env: { ...prod, MEDIA_SCREENING_MODE: badScreening },
        peerEnv: staging,
        requirePeerEnv: true,
        requireAccountIdentity: true,
        wranglerConfig: makeWranglerFixture(),
        checkDeployRefusal: true,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i: { code: string }) => i.code === 'UNSAFE_MEDIA_SCREENING_MODE')).toBe(true);
    }

    for (const badAiMode of ['synthetic_local', 'openai', 'custom_llm', '']) {
      const res = validateReleaseConfiguration({
        target: 'production',
        service: 'api',
        env: { ...prod, ASSISTANT_PROVIDER_MODE: badAiMode },
        peerEnv: staging,
        requirePeerEnv: true,
        requireAccountIdentity: true,
        wranglerConfig: makeWranglerFixture(),
        checkDeployRefusal: true,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i: { code: string }) => i.code === 'UNEXPECTED_AI_ACTIVATION')).toBe(true);
    }
  });

  test('3. Guarded deploy executor receives ZERO invocations across missing D1 bindings, missing peer env, wrangler mismatch, approvals, and TOCTOU swap', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-r29-guard-'));
    try {
      const stagingEnvPath = path.join(tmp, 'staging.env');
      const prodEnvPath = path.join(tmp, 'prod.env');
      const wranglerPath = path.join(tmp, 'wrangler.jsonc');

      fs.writeFileSync(stagingEnvPath, makeEnvText(makeValidStagingMap()));
      fs.writeFileSync(prodEnvPath, makeEnvText(makeValidProdMap()));
      fs.writeFileSync(wranglerPath, JSON.stringify(makeWranglerFixture(), null, 2));

      let executorCalls = 0;
      const countingExecutor = () => {
        executorCalls += 1;
        return 'mock-ok';
      };

      // A. Missing D1 binding in wranglerConfig -> 0 calls
      fs.writeFileSync(wranglerPath, JSON.stringify(makeWranglerFixture({ prodD1: [] }), null, 2));
      const noD1Res = await executeGuardedDeploy({
        target: 'production',
        service: 'api',
        envFile: prodEnvPath,
        peerEnvFile: stagingEnvPath,
        wranglerConfigFile: wranglerPath,
        dryRun: true,
        executor: countingExecutor,
      });
      expect(noD1Res.ok).toBe(false);
      expect(executorCalls).toBe(0);
      expect(noD1Res.issues.some((i: { code: string }) => i.code === 'MISSING_D1_BINDING')).toBe(true);

      // B. Local sentinel D1 ID in wranglerConfig -> 0 calls
      fs.writeFileSync(
        wranglerPath,
        JSON.stringify(
          makeWranglerFixture({
            prodD1: [{ binding: 'DB', database_name: 'suvra-d1-local', database_id: LOCAL_SENTINEL_D1_ID }],
          }),
          null,
          2
        )
      );
      const sentinelRes = await executeGuardedDeploy({
        target: 'production',
        service: 'api',
        envFile: prodEnvPath,
        peerEnvFile: stagingEnvPath,
        wranglerConfigFile: wranglerPath,
        dryRun: true,
        executor: countingExecutor,
      });
      expect(sentinelRes.ok).toBe(false);
      expect(executorCalls).toBe(0);

      // C. Restore valid wrangler, omit peerEnvFile in production -> 0 calls
      fs.writeFileSync(wranglerPath, JSON.stringify(makeWranglerFixture(), null, 2));
      const noPeerRes = await executeGuardedDeploy({
        target: 'production',
        service: 'api',
        envFile: prodEnvPath,
        wranglerConfigFile: wranglerPath,
        dryRun: true,
        executor: countingExecutor,
      });
      expect(noPeerRes.ok).toBe(false);
      expect(executorCalls).toBe(0);
      expect(noPeerRes.issues.some((i: { code: string }) => i.code === 'MISSING_PEER_ENV_EVIDENCE')).toBe(true);

      // D. Feature approval / legal approval blockers -> 0 calls
      const badOverrideCases: Array<Record<string, string>> = [
        { OWNER_REMOTE_ACTIVATION_APPROVED: 'false' },
        { CLOUDFLARE_ACCOUNT_ID: '' },
        { ENABLE_PUBLIC_CMS_API: 'true' },
        { ALLOW_INDEXING: 'true', OWNER_INDEXING_APPROVED: 'true', LEGAL_PRIVACY_APPROVED: 'false' },
        { BACKUP_REMOTE_ENABLED: 'true', BACKUP_MODE: 'oci_s3', BACKUP_REMOTE_PROVIDER_APPROVED: 'false' },
        { ENFORCE_ZERO_TRUST: '' },
        { ENFORCE_TURNSTILE: '' },
      ];
      for (const badOverrides of badOverrideCases) {
        fs.writeFileSync(prodEnvPath, makeEnvText(makeValidProdMap(badOverrides)));
        const blocked = await executeGuardedDeploy({
          target: 'production',
          service: 'api',
          envFile: prodEnvPath,
          peerEnvFile: stagingEnvPath,
          wranglerConfigFile: wranglerPath,
          dryRun: true,
          executor: countingExecutor,
        });
        expect(blocked.ok).toBe(false);
        expect(executorCalls).toBe(0);
      }

      // E. TOCTOU config swap attack (safe config validated, unsafe config swapped on disk before executor) -> 0 calls!
      fs.writeFileSync(prodEnvPath, makeEnvText(makeValidProdMap()));
      const toctouRes = await executeGuardedDeploy({
        target: 'production',
        service: 'api',
        envFile: prodEnvPath,
        peerEnvFile: stagingEnvPath,
        wranglerConfigFile: wranglerPath,
        dryRun: true,
        executor: countingExecutor,
        beforeExecuteHook: () => {
          fs.writeFileSync(
            wranglerPath,
            JSON.stringify(
              makeWranglerFixture({
                prodVars: { APP_ENV: 'production', DEV_AUTH_BYPASS: 'true' },
              }),
              null,
              2
            )
          );
        },
      });
      expect(toctouRes.ok).toBe(false);
      expect(executorCalls).toBe(0);
      expect(toctouRes.issues.some((i: { code: string }) => i.code === 'CONFIG_SWAPPED_AFTER_VALIDATION')).toBe(true);

      // F. Valid config invokes mock executor ONCE bound to exact canonical validated paths
      fs.writeFileSync(wranglerPath, JSON.stringify(makeWranglerFixture(), null, 2));
      const invocations: Array<{ args: string[]; configPath: string }> = [];
      const okRes = await executeGuardedDeploy({
        target: 'production',
        service: 'api',
        envFile: prodEnvPath,
        peerEnvFile: stagingEnvPath,
        wranglerConfigFile: wranglerPath,
        dryRun: true,
        executor: (inv) => {
          invocations.push(inv);
          return 'wrangler-dry-run-ok';
        },
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.executed).toBe(true);
      expect(invocations).toHaveLength(1);
      expect(invocations[0].configPath).toBe(fs.realpathSync(wranglerPath));
      expect(invocations[0].args).toContain('--dry-run');
      expect(invocations[0].args).toContain('--env');
      expect(invocations[0].args).toContain('production');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('4. Distinguishes disabled-feature preview hosting from production activation & blocks preview activation flags', async () => {
    let previewCalls = 0;
    const previewRes = await executeGuardedDeploy({
      repoRoot: process.cwd(),
      target: 'preview',
      service: 'public',
      previewDisabledHosting: true,
      dryRun: true,
      executor: () => {
        previewCalls += 1;
        return 'preview-dry-run-ok';
      },
    });
    expect(previewRes.ok).toBe(true);
    expect(previewRes.hostingClass).toBe('preview_disabled_hosting');
    expect(previewCalls).toBe(1);

    // Attempting to activate any feature flag or indexing on preview must abort with 0 calls
    let blockedCalls = 0;
    const blockedPreview = await executeGuardedDeploy({
      repoRoot: process.cwd(),
      target: 'preview',
      service: 'public',
      previewDisabledHosting: true,
      envOverrides: { VITE_ENABLE_ENQUIRY_API: 'true' },
      dryRun: true,
      executor: () => {
        blockedCalls += 1;
        return 'should-not-run';
      },
    });
    expect(blockedPreview.ok).toBe(false);
    expect(blockedCalls).toBe(0);
    expect(blockedPreview.issues.some((i: { code: string }) => i.code === 'UNAPPROVED_ACTIVATION_ON_PREVIEW')).toBe(
      true
    );
  });
});
