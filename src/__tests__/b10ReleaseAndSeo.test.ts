import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  getAllPrerenderRoutes,
  injectPrerenderedRouteHtml,
  resolvePrerenderRouteMeta,
} from '../config/prerenderCatalog';
import { getAllKnownPublicRoutes, getAllSitemapRoutes, validateSitemapRoutes } from '../config/seoRoutes';
import {
  LOCAL_SENTINEL_D1_ID,
  validateReleaseConfiguration,
  validateRepositoryBaseline,
} from '../../scripts/validate-production-release.mjs';

function makeValidProdEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'production',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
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

function makeValidStagingEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    APP_ENV: 'staging',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.10.0-b10',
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
    MEDIA_SCREENING_MODE: 'fail_closed_unconfigured',
    ENABLE_ASSISTANT_AI: 'false',
    ASSISTANT_PROVIDER_MODE: 'disabled',
    ALLOW_INDEXING: 'false',
    VITE_ALLOW_INDEXING: 'false',
    OWNER_REMOTE_ACTIVATION_APPROVED: 'true',
    ...overrides,
  };
}

describe('B10 Production Release Validator & Security Gates (Sections 22, 30, 75)', () => {
  test('1. Repository baseline passes strict B10-A fail-closed default checks', () => {
    const baseline = validateRepositoryBaseline({ repoRoot: process.cwd() });
    expect(baseline.ok).toBe(true);
    expect(baseline.issues).toHaveLength(0);

    const localValidation = validateReleaseConfiguration({
      target: 'local',
      repoRoot: process.cwd(),
    });
    expect(localValidation.ok).toBe(true);
    expect(localValidation.deployAllowed).toBe(false);
    expect(localValidation.releaseState).toBe('awaiting_owner_approval');
  });

  test('2. Refuses remote staging/production deployment when OWNER_REMOTE_ACTIVATION_APPROVED is absent', () => {
    const res = validateReleaseConfiguration({
      target: 'production',
      env: makeValidProdEnv({ OWNER_REMOTE_ACTIVATION_APPROVED: 'false' }),
      checkDeployRefusal: true,
    });
    expect(res.ok).toBe(false);
    expect(res.deployAllowed).toBe(false);
    expect(res.issues.some((i: { code: string }) => i.code === 'REMOTE_ACTIVATION_NOT_APPROVED')).toBe(
      true
    );
  });

  test('3. Rejects all 14 Section 30 misconfigurations fail-closed', () => {
    // 1. Missing mandatory env
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ SITE_URL: '' }),
      }).issues.some((i: { code: string }) => i.code === 'MISSING_MANDATORY_ENV')
    ).toBe(true);

    // 2. Placeholder resource identifier
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ CLOUDFLARE_ACCESS_AUD: 'YOUR_ACCESS_AUD' }),
      }).issues.some((i: { code: string }) => i.code === 'PLACEHOLDER_RESOURCE_ID')
    ).toBe(true);

    // 3. Local sentinel D1 ID
    expect(
      validateReleaseConfiguration({
        target: 'staging',
        env: makeValidStagingEnv({ D1_DATABASE_ID: LOCAL_SENTINEL_D1_ID }),
      }).issues.some((i: { code: string }) => i.code === 'LOCAL_SENTINEL_D1_ID')
    ).toBe(true);

    // 4. Environment binding mismatch
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ APP_ENV: 'staging' }),
      }).issues.some((i: { code: string }) => i.code === 'ENVIRONMENT_BINDING_MISMATCH')
    ).toBe(true);

    // 5. Wildcard origin
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ ADMIN_ALLOWED_ORIGINS: 'https://*.suvratechnologies-demo.in' }),
      }).issues.some((i: { code: string }) => i.code === 'UNSAFE_CORS_OR_ORIGIN')
    ).toBe(true);

    // 6. Dev auth bypass
    expect(
      validateReleaseConfiguration({
        target: 'staging',
        env: makeValidStagingEnv({ DEV_AUTH_BYPASS: 'true' }),
      }).issues.some((i: { code: string }) => i.code === 'DEV_AUTH_BYPASS_FORBIDDEN')
    ).toBe(true);

    // 7. Dev Turnstile bypass
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ ENABLE_DEV_TURNSTILE_BYPASS: 'true' }),
      }).issues.some((i: { code: string }) => i.code === 'DEV_TURNSTILE_BYPASS_FORBIDDEN')
    ).toBe(true);

    // 8. Synthetic media screening or unscreened remote media storage
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ MEDIA_SCREENING_MODE: 'synthetic_local' }),
      }).issues.some((i: { code: string }) => i.code === 'UNSAFE_MEDIA_SCREENING_MODE')
    ).toBe(true);

    // 9. Unexpected live AI activation or budget excess
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({
          ENABLE_ASSISTANT_AI: 'true',
          ASSISTANT_PROVIDER_MODE: 'workers_ai',
        }),
      }).issues.some((i: { code: string }) => i.code === 'UNEXPECTED_AI_ACTIVATION')
    ).toBe(true);

    // 10. Unapproved indexing in staging or production
    expect(
      validateReleaseConfiguration({
        target: 'staging',
        env: makeValidStagingEnv({ ALLOW_INDEXING: 'true' }),
      }).issues.some((i: { code: string }) => i.code === 'UNAPPROVED_INDEXING')
    ).toBe(true);

    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ ALLOW_INDEXING: 'true', OWNER_INDEXING_APPROVED: 'false' }),
      }).issues.some((i: { code: string }) => i.code === 'UNAPPROVED_INDEXING')
    ).toBe(true);

    // 11. Shared staging/production resource IDs
    const sharedD1 = '99999999-2222-4333-8444-555555555555';
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ D1_DATABASE_ID: sharedD1 }),
        peerEnv: makeValidStagingEnv({ D1_DATABASE_ID: sharedD1 }),
      }).issues.some((i: { code: string }) => i.code === 'SHARED_STAGING_PRODUCTION_RESOURCES')
    ).toBe(true);

    // 12. Unsafe remote backup config
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({
          BACKUP_REMOTE_ENABLED: 'true',
          BACKUP_MODE: 'oci_s3',
          BACKUP_REMOTE_PROVIDER_APPROVED: 'false',
        }),
      }).issues.some((i: { code: string }) => i.code === 'UNSAFE_REMOTE_BACKUP_CONFIG')
    ).toBe(true);

    // 13. Invalid preview/unapproved hostname as production canonical & Admin preview rejection
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({
          SITE_URL: 'https://preview-unapproved.workers.dev',
          VITE_SITE_URL: 'https://preview-unapproved.workers.dev',
        }),
      }).issues.some((i: { code: string }) => i.code === 'INVALID_PRODUCTION_HOSTNAME')
    ).toBe(true);
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({
          ADMIN_ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
        }),
      }).issues.some((i: { code: string }) => i.code === 'INVALID_PRODUCTION_HOSTNAME')
    ).toBe(true);

    // 14. Unapproved feature dependency (enquiry without privacy approval)
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({ ENABLE_ENQUIRY_INTAKE: 'true' }),
      }).issues.some((i: { code: string }) => i.code === 'UNAPPROVED_FEATURE_DEPENDENCY')
    ).toBe(true);
  });

  test('4. Accepts valid isolated prod configs including exact allowlisted https://www.suvratech.workers.dev when approved', () => {
    const prodResult = validateReleaseConfiguration({
      target: 'production',
      env: makeValidProdEnv(),
      peerEnv: makeValidStagingEnv(),
      checkDeployRefusal: true,
    });
    expect(prodResult.ok).toBe(true);
    expect(prodResult.deployAllowed).toBe(true);
    expect(prodResult.issues).toHaveLength(0);

    const approvedWorkersDevProd = validateReleaseConfiguration({
      target: 'production',
      env: makeValidProdEnv({
        SITE_URL: 'https://www.suvratech.workers.dev',
        VITE_SITE_URL: 'https://www.suvratech.workers.dev',
        ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
        TURNSTILE_ALLOWED_HOSTNAMES: 'www.suvratech.workers.dev',
        ALLOW_INDEXING: 'true',
        VITE_ALLOW_INDEXING: 'true',
        OWNER_INDEXING_APPROVED: 'true',
        LEGAL_PRIVACY_APPROVED: 'true',
      }),
      peerEnv: makeValidStagingEnv(),
      checkDeployRefusal: true,
    });
    expect(approvedWorkersDevProd.ok).toBe(true);
    expect(approvedWorkersDevProd.deployAllowed).toBe(true);
    expect(approvedWorkersDevProd.issues).toHaveLength(0);

    // Legal privacy approval remains mandatory even on allowlisted public hostname
    expect(
      validateReleaseConfiguration({
        target: 'production',
        env: makeValidProdEnv({
          SITE_URL: 'https://www.suvratech.workers.dev',
          VITE_SITE_URL: 'https://www.suvratech.workers.dev',
          ALLOWED_ORIGINS: 'https://www.suvratech.workers.dev',
          TURNSTILE_ALLOWED_HOSTNAMES: 'www.suvratech.workers.dev',
          ALLOW_INDEXING: 'true',
          VITE_ALLOW_INDEXING: 'true',
          OWNER_INDEXING_APPROVED: 'true',
          LEGAL_PRIVACY_APPROVED: 'false',
        }),
      }).issues.some((i: { code: string }) => i.code === 'UNAPPROVED_INDEXING')
    ).toBe(true);
  });
});

describe('B10 SEO, Prerendering, CSP Headers & Confidentiality Checks (Sections 28, 66–69)', () => {
  test('5. All 57 known public routes have unique titles, valid descriptions, and strict draft noindex semantics', () => {
    const sitemapValidation = validateSitemapRoutes();
    expect(sitemapValidation.ok).toBe(true);
    expect(sitemapValidation.indexableCount).toBe(53);
    expect(sitemapValidation.legalRouteCount).toBe(4);

    const all57 = getAllPrerenderRoutes();
    expect(all57).toEqual(getAllKnownPublicRoutes());
    expect(all57).toHaveLength(57);

    const indexableSet = new Set(getAllSitemapRoutes().map((r) => r.path));
    const seenTitles = new Map<string, string>();
    const seenDescriptions = new Map<string, string>();

    for (const route of all57) {
      const meta = resolvePrerenderRouteMeta(route);
      expect(meta.fullTitle.length).toBeGreaterThan(10);
      expect(meta.description.length).toBeGreaterThan(35);
      expect(meta.heading.length).toBeGreaterThan(3);

      expect(seenTitles.has(meta.fullTitle)).toBe(false);
      seenTitles.set(meta.fullTitle, route);
      expect(seenDescriptions.has(meta.description)).toBe(false);
      seenDescriptions.set(meta.description, route);

      if (indexableSet.has(route)) {
        expect(meta.forceNoIndex).toBe(false);
      } else {
        // Unpublished legal draft routes remain strictly forceNoIndex
        expect(meta.forceNoIndex).toBe(true);
      }
    }
  });

  test('6. Arbitrary preview hosts stay noindex while exact allowlisted https://www.suvratech.workers.dev indexes when approved', () => {
    const baseHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    for (const unapprovedOrigin of [
      'https://preview-unapproved.workers.dev',
      'https://suvratech.workers.dev',
      'http://www.suvratech.workers.dev',
      'https://ais-dev-demo.run.app',
      'http://localhost:3000',
    ]) {
      const previewRender = injectPrerenderedRouteHtml(baseHtml, '/services', {
        siteUrl: unapprovedOrigin,
        allowIndexing: true,
      });
      expect(previewRender.effectiveNoIndex).toBe(true);
      expect(previewRender.html).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(previewRender.html).not.toContain('rel="canonical"');
    }

    const approvedRender = injectPrerenderedRouteHtml(baseHtml, '/services', {
      siteUrl: 'https://www.suvratech.workers.dev',
      allowIndexing: true,
      gscVerification: 'AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I',
    });
    expect(approvedRender.effectiveNoIndex).toBe(false);
    expect(approvedRender.html).toContain('<meta name="robots" content="index, follow" />');
    expect(approvedRender.html).toContain(
      '<link rel="canonical" href="https://www.suvratech.workers.dev/services" />'
    );
    expect(approvedRender.html).toContain(
      '<meta name="google-site-verification" content="AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I" />'
    );

    const approvedLegalDraftRender = injectPrerenderedRouteHtml(baseHtml, '/privacy-policy', {
      siteUrl: 'https://www.suvratech.workers.dev',
      allowIndexing: true,
    });
    expect(approvedLegalDraftRender.effectiveNoIndex).toBe(true);
    expect(approvedLegalDraftRender.html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(approvedLegalDraftRender.html).not.toContain('rel="canonical"');
  });

  test('7. Built dist/ keeps default indexing disabled with 57 prerendered routes + 404.html and zero leaks', () => {
    const distDir = path.resolve(process.cwd(), 'dist');
    expect(fs.existsSync(distDir)).toBe(true);
    expect(fs.existsSync(path.join(distDir, '_redirects'))).toBe(false);
    expect(fs.existsSync(path.join(distDir, '404.html'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'theme-init.js'))).toBe(true);

    const robotsTxt = fs.readFileSync(path.join(distDir, 'robots.txt'), 'utf8');
    expect(robotsTxt).toContain('Disallow: /');

    const headersText = fs.readFileSync(path.join(distDir, '_headers'), 'utf8');
    expect(headersText).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(headersText).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(headersText).toContain('X-Robots-Tag: noindex, nofollow');

    const rootHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    expect(rootHtml).toContain('<script src="/theme-init.js"></script>');
    expect(rootHtml).toContain('<script id="suvra-route-jsonld" type="application/ld+json">');
    expect(rootHtml).not.toMatch(/<script(?![^>]*(?:src=|application\/ld\+json))[^>]*>/i);

    for (const route of getAllKnownPublicRoutes()) {
      const targetHtml =
        route === '/'
          ? path.join(distDir, 'index.html')
          : path.join(distDir, route.replace(/^\/+/, ''), 'index.html');
      expect(fs.existsSync(targetHtml)).toBe(true);
      const html = fs.readFileSync(targetHtml, 'utf8');
      expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html).toContain('<h1 ');
      expect(html).not.toContain('internal_draft');
      expect(html).not.toContain('TURNSTILE_SECRET_KEY');
    }

    const rootWranglerRaw = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    const rootWrangler = JSON.parse(rootWranglerRaw);
    expect(rootWrangler.name).toBe('www');
    expect(rootWrangler.assets?.not_found_handling).toBe('404-page');
    expect(rootWrangler.assets?.html_handling).toBe('drop-trailing-slash');
  });

  test('8. Approved public indexing build emits Allow: / robots.txt, 53-URL sitemap, GSC verification, and selective X-Robots-Tag headers', async () => {
    const os = await import('node:os');
    const { execFileSync } = await import('node:child_process');
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-public-seo-build-'));
    try {
      execFileSync('bun', ['x', 'vite', 'build', '--outDir', tmpOut], {
        cwd: process.cwd(),
        stdio: 'pipe',
        env: {
          ...process.env,
          SITE_URL: 'https://www.suvratech.workers.dev',
          VITE_SITE_URL: 'https://www.suvratech.workers.dev',
          ALLOW_INDEXING: 'true',
          VITE_ALLOW_INDEXING: 'true',
          GOOGLE_SITE_VERIFICATION: 'AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I',
          VITE_GSC_VERIFICATION: 'AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I',
        },
      });

      const robotsTxt = fs.readFileSync(path.join(tmpOut, 'robots.txt'), 'utf8');
      expect(robotsTxt).toContain('User-agent: *');
      expect(robotsTxt).toContain('Allow: /');
      expect(robotsTxt).toContain('Disallow: /admin/');
      expect(robotsTxt).toContain('Disallow: /api/');
      expect(robotsTxt).toContain('Sitemap: https://www.suvratech.workers.dev/sitemap.xml');
      expect(robotsTxt).not.toMatch(/^Disallow:\s*\/\s*$/m);

      const sitemapXml = fs.readFileSync(path.join(tmpOut, 'sitemap.xml'), 'utf8');
      const locs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
      expect(locs).toHaveLength(53);
      const pathnames = locs.map((loc) => new URL(loc).pathname);
      for (const loc of locs) {
        expect(loc.startsWith('https://www.suvratech.workers.dev/')).toBe(true);
      }
      expect(pathnames).not.toContain('/privacy-policy');
      expect(pathnames).not.toContain('/terms-and-conditions');
      expect(pathnames).not.toContain('/refund-policy');
      expect(pathnames).not.toContain('/cookie-policy');
      expect(pathnames.some((p) => p === '/admin' || p.startsWith('/admin/'))).toBe(false);
      expect(pathnames.some((p) => p === '/api' || p.startsWith('/api/'))).toBe(false);
      expect(pathnames).toContain('/services/api-development-integrations');

      const rootHtml = fs.readFileSync(path.join(tmpOut, 'index.html'), 'utf8');
      expect(rootHtml).toContain(
        '<meta name="google-site-verification" content="AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I" />'
      );
      expect(rootHtml).toContain('<meta name="robots" content="index, follow" />');
      expect(rootHtml).toContain('<link rel="canonical" href="https://www.suvratech.workers.dev/" />');
      expect(rootHtml).toContain('"@type":"Organization"');
      expect(rootHtml).toContain('"@type":"WebSite"');
      expect(rootHtml).toContain('rel="icon"');

      const indexableSet = new Set(getAllSitemapRoutes().map((r) => r.path));
      for (const route of getAllKnownPublicRoutes()) {
        const targetHtml =
          route === '/'
            ? path.join(tmpOut, 'index.html')
            : path.join(tmpOut, route.replace(/^\/+/, ''), 'index.html');
        const html = fs.readFileSync(targetHtml, 'utf8');
        if (indexableSet.has(route)) {
          expect(html).toContain('<meta name="robots" content="index, follow" />');
          const expectedCanonical =
            route === '/'
              ? 'https://www.suvratech.workers.dev/'
              : `https://www.suvratech.workers.dev${route}`;
          expect(html).toContain(`<link rel="canonical" href="${expectedCanonical}" />`);
        } else {
          expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
          expect(html).not.toContain('rel="canonical"');
        }
      }

      const notFoundHtml = fs.readFileSync(path.join(tmpOut, '404.html'), 'utf8');
      expect(notFoundHtml).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(notFoundHtml).not.toContain('rel="canonical"');

      const headersText = fs.readFileSync(path.join(tmpOut, '_headers'), 'utf8');
      const globalBlock = headersText.split('\n\n')[0];
      expect(globalBlock).not.toContain('X-Robots-Tag');
      expect(headersText).toContain('/privacy-policy\n  X-Robots-Tag: noindex, nofollow');
      expect(headersText).toContain('/admin\n  X-Robots-Tag: noindex, nofollow');
      expect(headersText).toContain('/api/*\n  X-Robots-Tag: noindex, nofollow');
      expect(headersText).toContain('/404.html\n  X-Robots-Tag: noindex, nofollow');

      // Inspect pre-rendered /founder HTML & unified Schema.org JSON-LD graph
      expect(pathnames).toContain('/founder');
      const founderHtml = fs.readFileSync(path.join(tmpOut, 'founder', 'index.html'), 'utf8');
      expect(founderHtml).toContain(
        'Ravi Ranjan is an Indian Software Engineer, MCA graduate, and entrepreneur based in Jagdishpur, Muzaffarpur, Bihar, India. He is the Founder &amp; CEO of Suvra Technologies and the Founder of SUVRIXA, an India-focused hyperlocal second-hand book marketplace.'
      );
      expect(founderHtml).toContain('href="https://suvrixa.in/"');
      expect(founderHtml).toContain('href="https://suvrixa.in/about"');
      expect(founderHtml).toContain('href="https://www.linkedin.com/in/ravimeranjan/"');
      expect(founderHtml).toContain('Jagdishpur, Muzaffarpur, Bihar, India');
      expect(founderHtml).toContain('Ramdyalu, Muzaffarpur, Bihar, India');
      expect(founderHtml).toContain('<meta property="og:type" content="profile" />');
      expect(founderHtml).toContain(
        '<link rel="canonical" href="https://www.suvratech.workers.dev/founder" />'
      );

      const jsonLdMatch = founderHtml.match(
        /<script id="suvra-route-jsonld" type="application\/ld\+json">([\s\S]*?)<\/script>/
      );
      expect(Boolean(jsonLdMatch)).toBe(true);
      const jsonLd = JSON.parse(jsonLdMatch![1]) as {
        '@context': string;
        '@graph': Array<Record<string, unknown>>;
      };
      expect(jsonLd['@context']).toBe('https://schema.org');
      expect(Array.isArray(jsonLd['@graph'])).toBe(true);

      const profilePages = jsonLd['@graph'].filter((n) => n['@type'] === 'ProfilePage');
      const persons = jsonLd['@graph'].filter((n) => n['@type'] === 'Person');
      const orgs = jsonLd['@graph'].filter((n) => n['@type'] === 'Organization');
      const breadcrumbs = jsonLd['@graph'].filter((n) => n['@type'] === 'BreadcrumbList');

      expect(profilePages).toHaveLength(1);
      expect(persons).toHaveLength(1);
      expect(orgs).toHaveLength(2);
      expect(breadcrumbs).toHaveLength(1);

      expect(profilePages[0].url).toBe('https://www.suvratech.workers.dev/founder');
      expect(profilePages[0].mainEntity).toEqual({ '@id': 'https://suvrixa.in/about#founder' });

      const person = persons[0];
      expect(person['@id']).toBe('https://suvrixa.in/about#founder');
      expect(person.name).toBe('Ravi Ranjan');
      expect(person.url).toBe(undefined);
      expect(person.mainEntityOfPage).toBe(undefined);
      expect((person.homeLocation as Record<string, unknown>).name).toBe(
        'Jagdishpur, Muzaffarpur, Bihar, India'
      );
      expect(person.sameAs).toContain('https://www.linkedin.com/in/ravimeranjan/');

      const suvraOrg = orgs.find(
        (o) => o['@id'] === 'https://www.suvratech.workers.dev/#organization'
      );
      const suvrixaOrg = orgs.find((o) => o['@id'] === 'https://suvrixa.in/#organization');
      expect(Boolean(suvraOrg)).toBe(true);
      expect(Boolean(suvrixaOrg)).toBe(true);
      expect((suvraOrg!.address as Record<string, unknown>).postalCode).toBe('842002');
      expect(suvrixaOrg!.url).toBe('https://suvrixa.in/');
      expect(suvraOrg!.founder).toEqual({ '@id': 'https://suvrixa.in/about#founder' });
      expect(suvrixaOrg!.founder).toEqual({ '@id': 'https://suvrixa.in/about#founder' });
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});

