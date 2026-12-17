import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleAdminGatewayRequest } from '../../apps/admin/worker/index.ts';
import { executeGuardedDeploy } from '../../scripts/guarded-deploy.mjs';
import {
  buildCapabilityStatusMatrix,
  HOSTING_LIFECYCLE_CLASSES,
  stripJsonComments,
  validateReleaseConfiguration,
  validateRepositoryBaseline,
  VERIFIED_OWNER_CLOUD_RESOURCES,
} from '../../scripts/validate-production-release.mjs';

const REPO_ROOT = process.cwd();
const ACCOUNT_ID = VERIFIED_OWNER_CLOUD_RESOURCES.cloudflareAccountId;
const STAGING_DB_ID = VERIFIED_OWNER_CLOUD_RESOURCES.stagingD1.id;
const PROD_DB_ID = VERIFIED_OWNER_CLOUD_RESOURCES.productionD1.id;

function makeEnvText(obj: Record<string, string>): string {
  return Object.entries(obj)
    .map(([k, v]) => `${k}="${v}"`)
    .join('\n')
    .concat('\n');
}

function makeWorkersDevStagingMap(overrides: Record<string, string> = {}): Record<string, string> {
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
    CLOUDFLARE_ACCESS_AUD: 'aud-staging-workers-dev-1234567890',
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
    ...overrides,
  };
}

function makeRestrictedWorkersDevProdMap(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'production',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
    CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
    SITE_URL: 'https://www.suvratech.workers.dev',
    VITE_SITE_URL: 'https://www.suvratech.workers.dev',
    ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
    ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-prod.suvratech.workers.dev',
    VITE_API_BASE_URL: 'https://suvra-api-prod.suvratech.workers.dev',
    D1_DATABASE_ID: PROD_DB_ID,
    CLOUDFLARE_ACCESS_AUD: 'aud-prod-workers-dev-9876543210',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
    TURNSTILE_ALLOWED_HOSTNAMES: 'www.suvratech.workers.dev',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAProdTurnstileSecretSample',
    VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAProdTurnstileSiteSample',
    IP_HASH_SALT: 'prod-workers-dev-salt-entropy-over-16',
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
    ...overrides,
  };
}

describe('B10-B.4 Secure workers.dev Infrastructure, Staging Isolation & Same-Origin Admin Gateway', () => {
  test('1. Admin Worker Gateway forwards only /api/admin/* via Service Binding, strips dev header remotely, enforces strict security headers, and fails closed on non-admin API routes', async () => {
    const apiRequests: Request[] = [];
    const assetRequests: Request[] = [];

    const mockEnv = {
      ADMIN_GATEWAY_ENV: 'staging',
      API: {
        fetch: async (input: Request | URL | string) => {
          const req = input instanceof Request ? input : new Request(String(input));
          apiRequests.push(req);
          return new Response(
            JSON.stringify({
              ok: true,
              seenOrigin: req.headers.get('Origin'),
              seenCookie: req.headers.get('Cookie'),
              seenAccessJwt: req.headers.get('CF-Access-Jwt-Assertion'),
              seenSecFetchSite: req.headers.get('Sec-Fetch-Site'),
              seenDevEmail: req.headers.get('X-Dev-Auth-Email'),
              seenMethod: req.method,
              seenBody: req.method !== 'GET' ? await req.text() : null,
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        },
      },
      ASSETS: {
        fetch: async (input: Request | URL | string) => {
          const req = input instanceof Request ? input : new Request(String(input));
          assetRequests.push(req);
          return new Response('<html>Admin SPA</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        },
      },
    };

    // A. Forwards /api/admin/enquiries/123/status mutation while preserving Access headers/cookies and stripping X-Dev-Auth-Email
    const adminRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/enquiries/req-123/status', {
        method: 'PATCH',
        headers: {
          Origin: 'https://suvra-admin-staging.suvratech.workers.dev',
          Cookie: 'CF_Authorization=token-value-123',
          'CF-Access-Jwt-Assertion': 'jwt-assertion-123',
          'Sec-Fetch-Site': 'same-origin',
          'X-Dev-Auth-Email': 'spoof@example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'triaged', expectedVersion: 1 }),
      }),
      mockEnv
    );
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(adminRes.headers.get('Cache-Control')).toBe('no-store');
    expect(adminRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(adminRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(adminRes.headers.get('Referrer-Policy')).toBe('no-referrer');

    const adminPayload = (await adminRes.json()) as {
      seenOrigin: string | null;
      seenCookie: string | null;
      seenAccessJwt: string | null;
      seenSecFetchSite: string | null;
      seenDevEmail: string | null;
      seenMethod: string;
      seenBody: string | null;
    };
    expect(adminPayload.seenOrigin).toBe('https://suvra-admin-staging.suvratech.workers.dev');
    expect(adminPayload.seenCookie).toBe('CF_Authorization=token-value-123');
    expect(adminPayload.seenAccessJwt).toBe('jwt-assertion-123');
    expect(adminPayload.seenSecFetchSite).toBe('same-origin');
    expect(adminPayload.seenDevEmail).toBe(null);
    expect(adminPayload.seenMethod).toBe('PATCH');
    expect(adminPayload.seenBody).toContain('triaged');
    expect(apiRequests).toHaveLength(1);

    // B. Non-admin /api/* routes fail closed with 404 BEFORE ever calling API Service Binding
    for (const forbiddenApiPath of [
      '/api/enquiries',
      '/api/chat',
      '/api/cms/articles',
      '/api/pricing',
      '/api/health',
      '/api/ready',
    ]) {
      const blockedRes = await handleAdminGatewayRequest(
        new Request(`https://suvra-admin-staging.suvratech.workers.dev${forbiddenApiPath}`),
        mockEnv
      );
      expect(blockedRes.status).toBe(404);
      expect(blockedRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
      const blockedJson = (await blockedRes.json()) as { success: boolean; error: { code: string } };
      expect(blockedJson.success).toBe(false);
      expect(blockedJson.error.code).toBe('NOT_FOUND');
    }
    expect(apiRequests).toHaveLength(1);

    // C. Non-API SPA navigation falls back to ASSETS with noindex + clickjacking header
    const spaRes = await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/enquiries'),
      mockEnv
    );
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(spaRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(assetRequests).toHaveLength(1);
  });

  test('2. Repository Wrangler configs keep live www untouched, configure isolated suvra-staging, bind Admin API services, and disable preview_urls', () => {
    const rootWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'wrangler.jsonc'), 'utf8'))
    ) as {
      name: string;
      workers_dev: boolean;
      assets: { directory: string; html_handling: string; not_found_handling: string };
      env: {
        staging: {
          name: string;
          workers_dev: boolean;
          preview_urls: boolean;
          assets: { directory: string; html_handling: string; not_found_handling: string };
        };
      };
    };

    expect(rootWrangler.name).toBe('www');
    expect(rootWrangler.assets.directory).toBe('./dist');
    expect(rootWrangler.assets.html_handling).toBe('drop-trailing-slash');
    expect(rootWrangler.assets.not_found_handling).toBe('404-page');
    expect(rootWrangler.env.staging.name).toBe('suvra-staging');
    expect(rootWrangler.env.staging.workers_dev).toBe(true);
    expect(rootWrangler.env.staging.preview_urls).toBe(false);
    expect(rootWrangler.env.staging.assets.directory).toBe('./dist-staging');
    expect(rootWrangler.env.staging.assets.not_found_handling).toBe('404-page');

    const adminWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'apps/admin/wrangler.jsonc'), 'utf8'))
    ) as {
      workers_dev: boolean;
      preview_urls: boolean;
      assets: { directory: string; not_found_handling: string; run_worker_first: string[] };
      env: {
        staging: {
          name: string;
          workers_dev: boolean;
          preview_urls: boolean;
          services: Array<{ binding: string; service: string }>;
        };
        production: {
          name: string;
          workers_dev: boolean;
          preview_urls: boolean;
          services: Array<{ binding: string; service: string }>;
        };
      };
    };

    expect(adminWrangler.workers_dev).toBe(false);
    expect(adminWrangler.preview_urls).toBe(false);
    expect(adminWrangler.assets.directory).toBe('../../dist-admin');
    expect(adminWrangler.assets.not_found_handling).toBe('single-page-application');
    expect(adminWrangler.assets.run_worker_first).toEqual(['/api/*']);
    expect(adminWrangler.env.staging.name).toBe('suvra-admin-staging');
    expect(adminWrangler.env.staging.preview_urls).toBe(false);
    expect(adminWrangler.env.staging.services).toEqual([
      { binding: 'API', service: 'suvra-api-staging' },
    ]);
    expect(adminWrangler.env.production.name).toBe('suvra-admin-prod');
    expect(adminWrangler.env.production.preview_urls).toBe(false);
    expect(adminWrangler.env.production.services).toEqual([
      { binding: 'API', service: 'suvra-api-prod' },
    ]);

    const workerWrangler = JSON.parse(
      stripJsonComments(
        fs.readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/wrangler.jsonc'), 'utf8')
      )
    ) as {
      workers_dev: boolean;
      preview_urls: boolean;
      env: {
        staging: { workers_dev: boolean; preview_urls: boolean };
        production: { workers_dev: boolean; preview_urls: boolean };
      };
    };
    expect(workerWrangler.workers_dev).toBe(false);
    expect(workerWrangler.preview_urls).toBe(false);
    expect(workerWrangler.env.staging.preview_urls).toBe(false);
    expect(workerWrangler.env.production.preview_urls).toBe(false);

    const baseline = validateRepositoryBaseline({ repoRoot: REPO_ROOT });
    expect(baseline.ok).toBe(true);

    const matrix = buildCapabilityStatusMatrix(REPO_ROOT, {});
    expect(matrix.publicDnsAndTls.customDomainDeferredByOwner).toBe(true);
    expect(matrix.d1Database.stagingRemoteSchemasApplied).toBe(true);
    expect(matrix.d1Database.productionRemoteSchemasApplied).toBe(false);
    expect(matrix.zeroTrustAccessAndAdmin.accessPolicyAttachedToAdminApps).toBe(false);
    expect(matrix.turnstileAndEnquiries.productionWidgetProvisioned).toBe(true);
  });

  test('3. Release validator enforces staging_workers_dev, restricted_workers_dev_deployment, and future custom-domain migration gates accurately', () => {
    const apiWrangler = JSON.parse(
      stripJsonComments(
        fs.readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/wrangler.jsonc'), 'utf8')
      )
    );
    const adminWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'apps/admin/wrangler.jsonc'), 'utf8'))
    );
    const publicWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'wrangler.jsonc'), 'utf8'))
    );

    expect(HOSTING_LIFECYCLE_CLASSES).toContain('staging_workers_dev');
    expect(HOSTING_LIFECYCLE_CLASSES).toContain('restricted_workers_dev_deployment');
    expect(HOSTING_LIFECYCLE_CLASSES).toContain('production_custom_domain_activation');
    expect(HOSTING_LIFECYCLE_CLASSES).toContain('future_custom_domain_migration');

    // A. Valid staging_workers_dev across API, Admin gateway, and Public staging site
    const stagingApiRes = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: makeWorkersDevStagingMap({
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v1.0.0-staging',
      }),
      wranglerConfig: apiWrangler,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(stagingApiRes.ok).toBe(true);
    expect(stagingApiRes.deployAllowed).toBe(true);
    expect(stagingApiRes.hostingClass).toBe('staging_workers_dev');

    const stagingAdminRes = validateReleaseConfiguration({
      target: 'staging',
      service: 'admin',
      env: makeWorkersDevStagingMap({ VITE_API_BASE_URL: '' }),
      wranglerConfig: adminWrangler,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(stagingAdminRes.ok).toBe(true);
    expect(stagingAdminRes.deployAllowed).toBe(true);
    expect(stagingAdminRes.hostingClass).toBe('staging_workers_dev');

    const stagingPublicRes = validateReleaseConfiguration({
      target: 'staging',
      service: 'public',
      env: makeWorkersDevStagingMap(),
      wranglerConfig: publicWrangler,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(stagingPublicRes.ok).toBe(true);
    expect(stagingPublicRes.hostingClass).toBe('staging_workers_dev');

    // B. Staging blocks ALLOW_INDEXING=true, blocks live www host in staging Turnstile/origins, and blocks prod admin host
    const badStagingRes = validateReleaseConfiguration({
      target: 'staging',
      service: 'api',
      env: makeWorkersDevStagingMap({
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v1.0.0-staging',
        ALLOW_INDEXING: 'true',
        ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
        ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-prod.suvratech.workers.dev',
        TURNSTILE_ALLOWED_HOSTNAMES: 'www.suvratech.workers.dev',
      }),
      wranglerConfig: apiWrangler,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(badStagingRes.ok).toBe(false);
    expect(badStagingRes.issues.some((i: { code: string }) => i.code === 'UNAPPROVED_INDEXING')).toBe(
      true
    );
    expect(badStagingRes.issues.some((i: { code: string }) => i.code === 'UNSAFE_CORS_OR_ORIGIN')).toBe(
      true
    );
    expect(
      badStagingRes.issues.some((i: { code: string }) => i.code === 'UNSAFE_TURNSTILE_HOSTNAME')
    ).toBe(true);

    // C. Production workers.dev deployment passes ONLY as restricted_workers_dev_deployment with deferral warning and NEVER without deferral flag
    const noDeferralProd = validateReleaseConfiguration({
      target: 'production',
      service: 'admin',
      env: makeRestrictedWorkersDevProdMap({ OWNER_WORKERS_DEV_DEFERRAL_APPROVED: 'false' }),
      peerEnv: makeWorkersDevStagingMap(),
      wranglerConfig: adminWrangler,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(noDeferralProd.ok).toBe(false);
    expect(
      noDeferralProd.issues.some((i: { code: string }) => i.code === 'UNSAFE_WORKERS_DEV_EXPOSURE')
    ).toBe(true);

    const restrictedProd = validateReleaseConfiguration({
      target: 'production',
      service: 'admin',
      env: makeRestrictedWorkersDevProdMap({ VITE_API_BASE_URL: '' }),
      peerEnv: makeWorkersDevStagingMap(),
      wranglerConfig: adminWrangler,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(restrictedProd.ok).toBe(true);
    expect(restrictedProd.deployAllowed).toBe(true);
    expect(restrictedProd.hostingClass).toBe('restricted_workers_dev_deployment');
    expect(
      restrictedProd.warnings.some((w: string) => w.includes('NOT equivalent to an unrestricted'))
    ).toBe(true);

    // D. Deferral does NOT bypass legal/Zero Trust gates or permit www.suvratech.workers.dev as Admin origin
    const blockedLegalProd = validateReleaseConfiguration({
      target: 'production',
      service: 'api',
      env: makeRestrictedWorkersDevProdMap({
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'v1.0.0-prod',
        ADMIN_ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
        ENABLE_ENQUIRY_INTAKE: 'true',
        LEGAL_PRIVACY_APPROVED: 'false',
      }),
      peerEnv: makeWorkersDevStagingMap(),
      wranglerConfig: apiWrangler,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(blockedLegalProd.ok).toBe(false);
    expect(
      blockedLegalProd.issues.some((i: { code: string }) => i.code === 'INVALID_PRODUCTION_HOSTNAME')
    ).toBe(true);
    expect(
      blockedLegalProd.issues.some(
        (i: { code: string }) => i.code === 'UNAPPROVED_FEATURE_DEPENDENCY'
      )
    ).toBe(true);

    // E. Future custom-domain migration succeeds once workers_dev=false and custom hostnames are supplied
    const customDomainAdminWrangler = structuredClone(adminWrangler);
    customDomainAdminWrangler.env.production.workers_dev = false;
    const customProdRes = validateReleaseConfiguration({
      target: 'production',
      service: 'admin',
      env: makeRestrictedWorkersDevProdMap({
        OWNER_WORKERS_DEV_DEFERRAL_APPROVED: 'false',
        CUSTOM_DOMAIN_MIGRATION_APPROVED: 'true',
        SITE_URL: 'https://suvratechnologies-demo.in',
        VITE_SITE_URL: 'https://suvratechnologies-demo.in',
        ALLOWED_ORIGINS: 'https://suvratechnologies-demo.in',
        ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies-demo.in',
        VITE_API_BASE_URL: '',
        TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies-demo.in',
        ALLOW_INDEXING: 'true',
        VITE_ALLOW_INDEXING: 'true',
        OWNER_INDEXING_APPROVED: 'true',
        LEGAL_PRIVACY_APPROVED: 'true',
      }),
      peerEnv: makeWorkersDevStagingMap(),
      wranglerConfig: customDomainAdminWrangler,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
      repoRoot: REPO_ROOT,
    });
    expect(customProdRes.ok).toBe(true);
    expect(customProdRes.deployAllowed).toBe(true);
    expect(customProdRes.hostingClass).toBe('production_custom_domain_activation');
  });

  test('4. executeGuardedDeploy targets apps/admin/wrangler.jsonc for Admin gateway and wrangler.jsonc --env staging for suvra-staging', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10b4-deploy-'));
    try {
      const stagingEnvPath = path.join(tmp, 'staging.env');
      fs.writeFileSync(
        stagingEnvPath,
        makeEnvText(makeWorkersDevStagingMap({ VITE_API_BASE_URL: '' }))
      );

      const adminInvocations: Array<{ args: string[]; configPath: string }> = [];
      const adminRes = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'admin',
        envFile: stagingEnvPath,
        dryRun: true,
        executor: (inv) => {
          adminInvocations.push(inv);
          return 'mock-admin-gateway-dry-run';
        },
      });
      expect(adminRes.ok).toBe(true);
      expect(adminRes.hostingClass).toBe('staging_workers_dev');
      expect(adminInvocations).toHaveLength(1);
      expect(adminInvocations[0]?.configPath).toBe(
        fs.realpathSync(path.join(REPO_ROOT, 'apps/admin/wrangler.jsonc'))
      );
      expect(adminInvocations[0]?.args.slice(0, 7)).toEqual([
        'x',
        'wrangler',
        'deploy',
        '--config',
        fs.realpathSync(path.join(REPO_ROOT, 'apps/admin/wrangler.jsonc')),
        '--env',
        'staging',
      ]);
      expect(adminInvocations[0]?.args).toContain('--dry-run');

      const publicInvocations: Array<{ args: string[]; configPath: string }> = [];
      const publicStagingRes = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'public',
        envFile: stagingEnvPath,
        dryRun: true,
        executor: (inv) => {
          publicInvocations.push(inv);
          return 'mock-public-staging-dry-run';
        },
      });
      expect(publicStagingRes.ok).toBe(true);
      expect(publicStagingRes.hostingClass).toBe('staging_workers_dev');
      expect(publicInvocations).toHaveLength(1);
      expect(publicInvocations[0]?.configPath).toBe(
        fs.realpathSync(path.join(REPO_ROOT, 'wrangler.jsonc'))
      );
      expect(publicInvocations[0]?.args).toContain('--env');
      expect(publicInvocations[0]?.args).toContain('staging');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('5. Enforces RATE_LIMITER binding, remote staging non-secret vars, fail-closed unset gateway stripping, and clean split --api-env-file secret boundaries', async () => {
    const apiWrangler = JSON.parse(
      stripJsonComments(
        fs.readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/wrangler.jsonc'), 'utf8')
      )
    ) as {
      env: {
        staging: {
          ratelimits?: Array<{ name: string; namespace_id: string; simple?: { limit: number; period: number } }>;
          vars: Record<string, string>;
        };
        production: {
          ratelimits?: Array<{ name: string; namespace_id: string; simple?: { limit: number; period: number } }>;
          vars: Record<string, string>;
        };
      };
    };

    // A. Wrangler declares distributed RATE_LIMITER bindings & remote staging non-secret vars
    expect(apiWrangler.env.staging.ratelimits?.[0]).toEqual({
      name: 'RATE_LIMITER',
      namespace_id: '1001',
      simple: { limit: 60, period: 60 },
    });
    expect(apiWrangler.env.production.ratelimits?.[0]).toEqual({
      name: 'RATE_LIMITER',
      namespace_id: '2001',
      simple: { limit: 60, period: 60 },
    });
    expect(apiWrangler.env.staging.vars.ALLOWED_ORIGINS).toBe('https://suvra-staging.suvratech.workers.dev');
    expect(apiWrangler.env.staging.vars.ADMIN_ALLOWED_ORIGINS).toBe(
      'https://suvra-admin-staging.suvratech.workers.dev'
    );
    expect(apiWrangler.env.staging.vars.CLOUDFLARE_ACCESS_TEAM_DOMAIN).toBe(
      'https://suvratech.cloudflareaccess.com'
    );
    expect(apiWrangler.env.staging.vars.TURNSTILE_ALLOWED_HOSTNAMES).toBe('suvra-staging.suvratech.workers.dev');
    expect(apiWrangler.env.staging.vars.ENQUIRY_RETENTION_DAYS).toBe('365');
    expect<unknown>(apiWrangler.env.staging.vars.TURNSTILE_SECRET_KEY).toBe(undefined);
    expect<unknown>(apiWrangler.env.staging.vars.IP_HASH_SALT).toBe(undefined);

    // B. Admin gateway fails closed even if ADMIN_GATEWAY_ENV is unset
    let seenDevHeader: string | null = 'not-checked';
    await handleAdminGatewayRequest(
      new Request('https://suvra-admin-staging.suvratech.workers.dev/api/admin/me', {
        headers: { 'X-Dev-Auth-Email': 'spoof@example.com' },
      }),
      {
        API: {
          fetch: async (input) => {
            const req = input instanceof Request ? input : new Request(String(input));
            seenDevHeader = req.headers.get('X-Dev-Auth-Email');
            return new Response('{}', { status: 401 });
          },
        },
        ASSETS: {
          fetch: async () => new Response('ok', { status: 200 }),
        },
      }
    );
    expect<unknown>(seenDevHeader).toBe(null);

    // C. Split frontend/API env files work cleanly via --api-env-file without putting secrets in frontend .env files
    const publicWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'wrangler.jsonc'), 'utf8'))
    );
    const adminWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'apps/admin/wrangler.jsonc'), 'utf8'))
    );

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-split-env-'));
    try {
      const apiDevVarsPath = path.join(tmp, '.dev.vars.staging');
      const publicEnvPath = path.join(tmp, '.env.staging');
      const adminEnvPath = path.join(tmp, 'admin.env.staging');

      const apiOnlyEnv = {
        APP_ENV: 'staging',
        APP_NAME: 'suvra-api',
        APP_VERSION: '0.10.0-b10',
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID,
        D1_DATABASE_ID: STAGING_DB_ID,
        ALLOWED_ORIGINS: 'https://suvra-staging.suvratech.workers.dev',
        ADMIN_ALLOWED_ORIGINS: 'https://suvra-admin-staging.suvratech.workers.dev',
        CLOUDFLARE_ACCESS_AUD: 'aud-staging-workers-dev-1234567890',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvratech.cloudflareaccess.com',
        ADMIN_OWNER_EMAILS: 'thedreamjob11@gmail.com',
        TURNSTILE_ALLOWED_HOSTNAMES: 'suvra-staging.suvratech.workers.dev',
        TURNSTILE_SECRET_KEY: '0x4AAAAAAStagingTurnstileSecretSample',
        IP_HASH_SALT: 'staging-workers-dev-salt-entropy-over-16',
        ENFORCE_TURNSTILE: 'true',
        ENABLE_DEV_TURNSTILE_BYPASS: 'false',
        ENFORCE_ZERO_TRUST: 'true',
        DEV_AUTH_BYPASS: 'false',
        MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
        MEDIA_STORAGE_TIER_POLICY: 'standard_only',
        ENABLE_MEDIA_STORAGE: 'false',
        ENABLE_ASSISTANT_AI: 'false',
        ASSISTANT_PROVIDER_MODE: 'disabled',
        ASSISTANT_MAX_DAILY_REQUESTS: '500',
        ASSISTANT_MAX_DAILY_NEURONS: '8000',
        OWNER_WORKERS_DEV_DEFERRAL_APPROVED: 'true',
        OWNER_REMOTE_ACTIVATION_APPROVED: 'true',
        STAGING_ACCESS_PROTECTION_VERIFIED: 'true',
        STAGING_SECRETS_VERIFIED: 'true',
      };
      const publicOnlyEnv = {
        SITE_URL: 'https://suvra-staging.suvratech.workers.dev',
        VITE_SITE_URL: 'https://suvra-staging.suvratech.workers.dev',
        ALLOW_INDEXING: 'false',
        VITE_ALLOW_INDEXING: 'false',
        VITE_API_BASE_URL: 'https://suvra-api-staging.suvratech.workers.dev',
        VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAStagingTurnstileSiteSample',
        VITE_ENABLE_ASSISTANT_AI: 'false',
      };
      const adminOnlyEnv = {
        VITE_API_BASE_URL: '',
        VITE_ENABLE_LOCAL_DEV_AUTH: 'false',
        VITE_ADMIN_BUILD_PROFILE: 'production',
      };

      fs.writeFileSync(apiDevVarsPath, makeEnvText(apiOnlyEnv));
      fs.writeFileSync(publicEnvPath, makeEnvText(publicOnlyEnv));
      fs.writeFileSync(adminEnvPath, makeEnvText(adminOnlyEnv));

      // API validates cleanly without needing Vite build vars
      const apiOnlyVal = validateReleaseConfiguration({
        target: 'staging',
        service: 'api',
        env: apiOnlyEnv,
        wranglerConfig: apiWrangler,
        requireAccountIdentity: true,
        checkDeployRefusal: true,
        requireBootstrapTransitionVerified: true,
        repoRoot: REPO_ROOT,
      });
      expect(apiOnlyVal.ok).toBe(true);

      // Public + Admin executeGuardedDeploy succeed using split --api-env-file
      const publicSplitRes = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'public',
        envFile: publicEnvPath,
        apiEnvFile: apiDevVarsPath,
        dryRun: true,
        requireBootstrapTransitionVerified: true,
        executor: () => 'mock-ok',
      });
      expect(publicSplitRes.ok).toBe(true);
      expect(publicSplitRes.executed).toBe(true);

      const adminSplitRes = await executeGuardedDeploy({
        repoRoot: REPO_ROOT,
        target: 'staging',
        service: 'admin',
        envFile: adminEnvPath,
        apiEnvFile: apiDevVarsPath,
        dryRun: true,
        requireBootstrapTransitionVerified: true,
        executor: () => 'mock-ok',
      });
      expect(adminSplitRes.ok).toBe(true);
      expect(adminSplitRes.executed).toBe(true);

      // Putting a backend secret into frontend public .env.staging fails closed with zero executor calls!
      const leakedPublicVal = validateReleaseConfiguration({
        target: 'staging',
        service: 'public',
        env: { ...publicOnlyEnv, TURNSTILE_SECRET_KEY: '0x4AAAAAALeakedSecret' },
        apiEnv: apiOnlyEnv,
        wranglerConfig: publicWrangler,
        requireAccountIdentity: true,
        checkDeployRefusal: true,
        repoRoot: REPO_ROOT,
      });
      expect(leakedPublicVal.ok).toBe(false);
      expect(
        leakedPublicVal.issues.some((i: { code: string }) => i.code === 'FRONTEND_ENV_BACKEND_SECRET_LEAK')
      ).toBe(true);

      const leakedAdminVal = validateReleaseConfiguration({
        target: 'staging',
        service: 'admin',
        env: { ...adminOnlyEnv, IP_HASH_SALT: 'leaked-salt-in-admin-frontend' },
        apiEnv: apiOnlyEnv,
        wranglerConfig: adminWrangler,
        requireAccountIdentity: true,
        checkDeployRefusal: true,
        repoRoot: REPO_ROOT,
      });
      expect(leakedAdminVal.ok).toBe(false);
      expect(
        leakedAdminVal.issues.some((i: { code: string }) => i.code === 'FRONTEND_ENV_BACKEND_SECRET_LEAK')
      ).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
