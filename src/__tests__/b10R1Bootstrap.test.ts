import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeGuardedDeploy } from '../../scripts/guarded-deploy.mjs';
import {
  assertInertBootstrapConfigInvariants,
  assertInertBootstrapWorkerSourceSafe,
  buildInertBootstrapWranglerConfig,
  executeGuardedStagingBootstrap,
  STAGING_BOOTSTRAP_ALLOWED_WORKERS,
  VERIFIED_BOOTSTRAP_ACCOUNT_ID,
} from '../../scripts/guarded-staging-bootstrap.mjs';
import {
  validateReleaseConfiguration,
  VERIFIED_OWNER_CLOUD_RESOURCES,
} from '../../scripts/validate-production-release.mjs';
import inertWorkerModule, {
  handleInertBootstrapRequest,
  INERT_BOOTSTRAP_MODE_HEADER,
  INERT_BOOTSTRAP_MODE_VALUE,
} from '../../workers/bootstrap/inert-worker.ts';

const REPO_ROOT = process.cwd();
const ACCOUNT_ID = VERIFIED_OWNER_CLOUD_RESOURCES.cloudflareAccountId;
const STAGING_DB_ID = VERIFIED_OWNER_CLOUD_RESOURCES.stagingD1.id;

function makeEnvText(obj: Record<string, string>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}="${v}"`)
    .join('\n')
    .concat('\n');
}

function makeStagingOperationalEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'staging',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
    SITE_URL: 'https://suvra-staging.suvratech.workers.dev',
    VITE_SITE_URL: 'https://suvra-staging.suvratech.workers.dev',
    ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
    ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
    VITE_API_BASE_URL: 'https://suvra-api-staging.suvratech.workers.dev',
    D1_DATABASE_ID: STAGING_DB_ID,
    CLOUDFLARE_ACCESS_AUD: 'aud-staging-access-1234567890',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
    TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
    VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAStagingTurnstileSiteSample',
    IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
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
    OWNER_WORKERS_DEV_DEFERRAL_APPROVED: 'true',
    OWNER_REMOTE_ACTIVATION_APPROVED: 'true',
    STAGING_ACCESS_PROTECTION_VERIFIED: 'true',
    STAGING_SECRETS_VERIFIED: 'true',
    ...overrides,
  };
}

describe('B10-B.4-R1 Inert Staging Worker Bootstrap & Operational Transition Guard', () => {
  test('1. Inert bootstrap Worker serves strictly HTTP 503 with noindex, no-store, security headers, and zero app/Admin/DB/AI exposure', async () => {
    const sourceText = fs.readFileSync(
      path.join(REPO_ROOT, 'workers/bootstrap/inert-worker.ts'),
      'utf8'
    );
    expect(assertInertBootstrapWorkerSourceSafe(sourceText).ok).toBe(true);

    for (const [method, url] of [
      ['GET', 'https://suvra-staging.suvratech.workers.dev/'],
      ['GET', 'https://suvra-admin-staging.suvratech.workers.dev/enquiries'],
      ['GET', 'https://suvra-api-staging.suvratech.workers.dev/api/health'],
      ['POST', 'https://suvra-api-staging.suvratech.workers.dev/api/enquiries'],
      ['POST', 'https://suvra-api-staging.suvratech.workers.dev/api/chat'],
      ['GET', 'https://suvra-api-staging.suvratech.workers.dev/api/admin/overview'],
    ]) {
      const res = await inertWorkerModule.fetch(new Request(url, { method }));
      expect(res.status).toBe(503);
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
      expect(res.headers.get('Cache-Control')).toBe('no-store, no-cache, must-revalidate');
      expect(res.headers.get('Pragma')).toBe('no-cache');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(res.headers.get(INERT_BOOTSTRAP_MODE_HEADER)).toBe(INERT_BOOTSTRAP_MODE_VALUE);

      const text = await res.text();
      expect(text).toContain('"bootstrap_inert"');
      expect(text).not.toContain('AdminLayout');
      expect(text).not.toContain('suvra-d1');
      expect(text).not.toContain('SECRET');
    }

    const headRes = handleInertBootstrapRequest(
      new Request('https://suvra-staging.suvratech.workers.dev/', { method: 'HEAD' })
    );
    expect(headRes.status).toBe(503);
    expect(headRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(await headRes.text()).toBe('');
  });

  test('2. Refuses missing authorization, wrong/missing account ID, www, production Workers, unexpected targets/names, and unconfirmed remote execute with zero executor calls', async () => {
    const executorCalls: unknown[] = [];
    const spyingExecutor = (inv: unknown) => {
      executorCalls.push(inv);
      return 'should-not-run';
    };

    const baseApproved = {
      OWNER_STAGING_BOOTSTRAP_APPROVED: 'true',
      CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
    };

    // Missing Owner bootstrap authorization
    const noAuth = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      allStaging: true,
      envOverrides: {
        OWNER_STAGING_BOOTSTRAP_APPROVED: 'false',
        CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
      },
      dryRun: true,
      executor: spyingExecutor,
    });
    expect(noAuth.ok).toBe(false);
    expect(noAuth.executed).toBe(false);
    expect(noAuth.issues.some((i) => i.code === 'BOOTSTRAP_NOT_AUTHORIZED')).toBe(true);

    // Missing account ID
    const missingAccount = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      worker: 'suvra-api-staging',
      accountId: '',
      envOverrides: {
        OWNER_STAGING_BOOTSTRAP_APPROVED: 'true',
        CLOUDFLARE_ACCOUNT_ID: '',
      },
      dryRun: true,
      executor: spyingExecutor,
    });
    expect(missingAccount.ok).toBe(false);
    expect(missingAccount.issues.some((i) => i.code === 'MISSING_ACCOUNT_IDENTITY')).toBe(true);

    // Wrong account ID
    const wrongAccount = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      worker: 'suvra-api-staging',
      accountId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      envOverrides: baseApproved,
      dryRun: true,
      executor: spyingExecutor,
    });
    expect(wrongAccount.ok).toBe(false);
    expect(wrongAccount.issues.some((i) => i.code === 'ACCOUNT_ID_MISMATCH')).toBe(true);

    // Rejects www & www FQDN
    for (const forbiddenWww of ['www', 'www.suvratech.workers.dev']) {
      const res = await executeGuardedStagingBootstrap({
        repoRoot: REPO_ROOT,
        target: 'staging',
        worker: forbiddenWww,
        envOverrides: baseApproved,
        dryRun: true,
        executor: spyingExecutor,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.code === 'FORBIDDEN_BOOTSTRAP_TARGET_WWW')).toBe(true);
    }

    // Rejects production Worker names
    for (const prodWorker of [
      'suvra-api-prod',
      'suvra-admin-prod',
      'suvra-prod',
      'suvra-api',
      'suvra-admin',
    ]) {
      const res = await executeGuardedStagingBootstrap({
        repoRoot: REPO_ROOT,
        target: 'staging',
        worker: prodWorker,
        envOverrides: baseApproved,
        dryRun: true,
        executor: spyingExecutor,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.code === 'FORBIDDEN_BOOTSTRAP_PRODUCTION_WORKER')).toBe(true);
    }

    // Rejects unexpected arbitrary Worker names
    for (const unexpectedWorker of ['other-staging-worker', 'suvra-staging.suvratech.workers.dev']) {
      const res = await executeGuardedStagingBootstrap({
        repoRoot: REPO_ROOT,
        target: 'staging',
        worker: unexpectedWorker,
        envOverrides: baseApproved,
        dryRun: true,
        executor: spyingExecutor,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.code === 'FORBIDDEN_BOOTSTRAP_WORKER')).toBe(true);
    }

    // Rejects unexpected --target values
    for (const badTarget of ['production', 'local', 'preview']) {
      const res = await executeGuardedStagingBootstrap({
        repoRoot: REPO_ROOT,
        target: badTarget,
        allStaging: true,
        envOverrides: baseApproved,
        dryRun: true,
        executor: spyingExecutor,
      });
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.code === 'INVALID_BOOTSTRAP_TARGET')).toBe(true);
    }

    // Rejects missing worker target
    const missingWorker = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      envOverrides: baseApproved,
      dryRun: true,
      executor: spyingExecutor,
    });
    expect(missingWorker.ok).toBe(false);
    expect(missingWorker.issues.some((i) => i.code === 'MISSING_BOOTSTRAP_WORKER')).toBe(true);

    // Rejects --execute-remote without CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP=true
    const unconfirmedRemote = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      allStaging: true,
      envOverrides: {
        ...baseApproved,
        CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP: 'false',
      },
      dryRun: false,
      workerInspector: async () => ({ state: 'absent' }),
      executor: spyingExecutor,
    });
    expect(unconfirmedRemote.ok).toBe(false);
    expect(unconfirmedRemote.issues.some((i) => i.code === 'REMOTE_BOOTSTRAP_UNCONFIRMED')).toBe(true);

    expect(executorCalls).toHaveLength(0);
  });

  test('3. Refuses overwriting any operational Worker (200, Access 302, non-inert 503, active bindings, or probe failure) and detects TOCTOU tampering', async () => {
    const executorCalls: unknown[] = [];
    const spyingExecutor = (inv: unknown) => {
      executorCalls.push(inv);
      return 'blocked';
    };

    const approvedEnv = {
      OWNER_STAGING_BOOTSTRAP_APPROVED: 'true',
      CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP: 'true',
      CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
    };

    const operationalScenarios = [
      { state: 'operational', status: 200 },
      { state: 'operational', status: 302, headers: { location: 'https://suvratech.cloudflareaccess.com' } },
      { status: 503, headers: {} },
      { state: 'inert_bootstrap', status: 503, bindings: ['DB'] },
      { state: 'probe_error', error: 'TLS verification failure' },
    ];

    for (const scenario of operationalScenarios) {
      const res = await executeGuardedStagingBootstrap({
        repoRoot: REPO_ROOT,
        target: 'staging',
        worker: 'suvra-api-staging',
        envOverrides: approvedEnv,
        dryRun: false,
        workerInspector: async () => scenario,
        executor: spyingExecutor,
      });
      expect(res.ok).toBe(false);
      expect(res.executed).toBe(false);
      expect(
        res.issues.some(
          (i) =>
            i.code === 'OPERATIONAL_WORKER_OVERWRITE_BLOCKED' ||
            i.code === 'BOOTSTRAP_TARGET_PROBE_FAILED'
        )
      ).toBe(true);
    }

    // TOCTOU tamper detection between config write and executor invocation
    const toctouRes = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      worker: 'suvra-staging',
      envOverrides: approvedEnv,
      dryRun: true,
      workerInspector: async () => ({ state: 'absent' }),
      beforeExecuteHook: async ({ plans }: { plans: Array<{ configPath: string }> }) => {
        const cfg = JSON.parse(fs.readFileSync(plans[0]!.configPath, 'utf8'));
        cfg.preview_urls = true;
        fs.writeFileSync(plans[0]!.configPath, JSON.stringify(cfg), 'utf8');
      },
      executor: spyingExecutor,
    });
    expect(toctouRes.ok).toBe(false);
    expect(toctouRes.issues.some((i) => i.code === 'CONFIG_SWAPPED_AFTER_VALIDATION')).toBe(true);

    expect(executorCalls).toHaveLength(0);
  });

  test('4. Executes real Wrangler dry-run for all 3 allowlisted staging Workers with preview_urls=false and zero operational bindings', async () => {
    const inertPath = fs.realpathSync(path.join(REPO_ROOT, 'workers/bootstrap/inert-worker.ts'));
    for (const workerName of STAGING_BOOTSTRAP_ALLOWED_WORKERS) {
      const cfg = buildInertBootstrapWranglerConfig({
        workerName,
        accountId: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
        inertMainPath: inertPath,
      });
      expect(assertInertBootstrapConfigInvariants(cfg, workerName, VERIFIED_BOOTSTRAP_ACCOUNT_ID, inertPath).ok).toBe(true);
      expect(cfg.preview_urls).toBe(false);
      expect(cfg.workers_dev).toBe(true);
      expect(Object.keys(cfg)).toEqual([
        'name',
        'main',
        'compatibility_date',
        'account_id',
        'workers_dev',
        'preview_urls',
      ]);
    }

    // Injecting forbidden bindings or preview_urls=true fails invariant validator
    expect(
      assertInertBootstrapConfigInvariants(
        {
          name: 'suvra-api-staging',
          main: inertPath,
          account_id: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
          workers_dev: true,
          preview_urls: true,
        },
        'suvra-api-staging',
        VERIFIED_BOOTSTRAP_ACCOUNT_ID,
        inertPath
      ).ok
    ).toBe(false);
    expect(
      assertInertBootstrapConfigInvariants(
        {
          name: 'suvra-api-staging',
          main: inertPath,
          account_id: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
          workers_dev: true,
          preview_urls: false,
          d1_databases: [{ binding: 'DB', database_id: STAGING_DB_ID }],
        },
        'suvra-api-staging',
        VERIFIED_BOOTSTRAP_ACCOUNT_ID,
        inertPath
      ).ok
    ).toBe(false);

    // Captured executor verifies config invariants & order for both dry-run and explicit execute
    const observedConfigs: Array<{ workerName: string; parsed: Record<string, unknown> }> = [];
    const mockedRemoteRes = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      allStaging: true,
      envOverrides: {
        OWNER_STAGING_BOOTSTRAP_APPROVED: 'true',
        CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP: 'true',
        CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
      },
      dryRun: false,
      workerInspector: async ({ workerName }: { workerName: string }) =>
        workerName === 'suvra-api-staging'
          ? { state: 'inert_bootstrap', status: 503, headers: { 'x-suvra-bootstrap-mode': 'inert-503' } }
          : { state: 'absent' },
      executor: (inv: { workerName: string; configPath: string }) => {
        const parsed = JSON.parse(fs.readFileSync(inv.configPath, 'utf8'));
        observedConfigs.push({ workerName: inv.workerName, parsed });
        return 'ok';
      },
    });
    expect(mockedRemoteRes.ok).toBe(true);
    expect(mockedRemoteRes.executed).toBe(true);
    expect(mockedRemoteRes.workers).toEqual([
      'suvra-api-staging',
      'suvra-admin-staging',
      'suvra-staging',
    ]);
    expect(observedConfigs).toHaveLength(3);
    for (const item of observedConfigs) {
      expect(item.parsed.preview_urls).toBe(false);
      expect(item.parsed.workers_dev).toBe(true);
      expect(item.parsed.d1_databases).toBe(undefined);
      expect(item.parsed.assets).toBe(undefined);
      expect(item.parsed.services).toBe(undefined);
      expect(item.parsed.vars).toBe(undefined);
    }

    // Real Wrangler dry-run locally across all 3 staging workers (zero remote deploy)
    const realDryRunRes = await executeGuardedStagingBootstrap({
      repoRoot: REPO_ROOT,
      target: 'staging',
      allStaging: true,
      envOverrides: {
        OWNER_STAGING_BOOTSTRAP_APPROVED: 'true',
        CLOUDFLARE_ACCOUNT_ID: VERIFIED_BOOTSTRAP_ACCOUNT_ID,
      },
      dryRun: true,
    });
    expect(realDryRunRes.ok).toBe(true);
    expect(realDryRunRes.executed).toBe(true);
    expect(realDryRunRes.dryRun).toBe(true);
    expect(realDryRunRes.results).toHaveLength(3);
  }, 30000);

  test('5. Guarded operational transition blocks staging deploy until Access protection and staging secrets are verified', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10r1-transition-'));
    try {
      const apiWrangler = JSON.parse(
        fs
          .readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/wrangler.jsonc'), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/^\s*\/\/.*$/gm, '')
      );

      // Validator rejects operational promotion without Access & secrets verification
      const unverifiedVal = validateReleaseConfiguration({
        target: 'staging',
        service: 'api',
        env: makeStagingOperationalEnv({
          STAGING_ACCESS_PROTECTION_VERIFIED: 'false',
          STAGING_SECRETS_VERIFIED: 'false',
        }),
        wranglerConfig: apiWrangler,
        requireAccountIdentity: true,
        checkDeployRefusal: true,
        requireBootstrapTransitionVerified: true,
        repoRoot: REPO_ROOT,
      });
      expect(unverifiedVal.ok).toBe(false);
      expect(unverifiedVal.issues.some((i: { code: string }) => i.code === 'STAGING_ACCESS_NOT_VERIFIED')).toBe(true);
      expect(unverifiedVal.issues.some((i: { code: string }) => i.code === 'STAGING_SECRETS_NOT_VERIFIED')).toBe(true);

      // executeGuardedDeploy with dryRun=false (operational promotion) refuses with zero executor calls when unverified
      const unverifiedEnvPath = path.join(tmp, 'unverified.env');
      fs.writeFileSync(
        unverifiedEnvPath,
        makeEnvText(
          makeStagingOperationalEnv({
            STAGING_ACCESS_PROTECTION_VERIFIED: 'false',
            STAGING_SECRETS_VERIFIED: 'false',
            CONFIRM_EXPLICIT_REMOTE_DEPLOY: 'true',
          })
        )
      );
      const deployCalls: unknown[] = [];
      const blockedDeploy = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'api',
        envFile: unverifiedEnvPath,
        dryRun: false,
        executor: (inv: unknown) => {
          deployCalls.push(inv);
          return 'should-not-run';
        },
      });
      expect(blockedDeploy.ok).toBe(false);
      expect(blockedDeploy.executed).toBe(false);
      expect(blockedDeploy.issues.some((i) => i.code === 'STAGING_ACCESS_NOT_VERIFIED')).toBe(true);
      expect(blockedDeploy.issues.some((i) => i.code === 'STAGING_SECRETS_NOT_VERIFIED')).toBe(true);
      expect(deployCalls).toHaveLength(0);

      // Once Access protection & staging secrets are verified, guarded operational promotion passes
      const verifiedEnvPath = path.join(tmp, 'verified.env');
      fs.writeFileSync(
        verifiedEnvPath,
        makeEnvText(
          makeStagingOperationalEnv({
            CONFIRM_EXPLICIT_REMOTE_DEPLOY: 'true',
          })
        )
      );
      const allowedDeploy = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'api',
        envFile: verifiedEnvPath,
        dryRun: false,
        executor: (inv: unknown) => {
          deployCalls.push(inv);
          return 'mock-operational-transition';
        },
      });
      expect(allowedDeploy.ok).toBe(true);
      expect(allowedDeploy.executed).toBe(true);
      expect(deployCalls).toHaveLength(1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
