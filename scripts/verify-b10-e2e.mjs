import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  assertDefaultStateUnchanged,
  assertIsolatedPersistDir,
  captureDefaultStateSnapshot,
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
  DEFAULT_WRANGLER_PERSIST_DIR,
} from './lib/e2ePersistence.mjs';
import {
  parseEnvText,
  stripJsonComments,
  validateReleaseConfiguration,
  validateRepositoryBaseline,
} from './validate-production-release.mjs';

const REPO_ROOT = process.cwd();
const WWW_WRANGLER_PORT = 4189;
const WWW_WRANGLER_ORIGIN = `http://127.0.0.1:${WWW_WRANGLER_PORT}`;
const API_WRANGLER_PORT = 4191;
const API_WRANGLER_ORIGIN = `http://127.0.0.1:${API_WRANGLER_PORT}`;

function logPass(step, label, detail = '') {
  console.log(`[PASS] B10-E2E ${String(step).padStart(2, '0')}: ${label}${detail ? ` — ${detail}` : ''}`);
}

async function stopProcess(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {}
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {}
      }
      resolve();
    }, 1500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForHttp(url, expectedStatus = 200, timeoutMs = 30_000, getLogs = null) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      if (res.status === expectedStatus) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const extra = getLogs ? `\nChild logs:\n${getLogs()}` : '';
  throw new Error(`Timed out waiting for isolated Wrangler server at ${url}${extra}`);
}

function resolveWranglerInvocation() {
  const apiWranglerBin = path.join(REPO_ROOT, 'workers/suvra-api/node_modules/.bin/wrangler');
  if (fs.existsSync(apiWranglerBin)) {
    return { cmd: apiWranglerBin, prefixArgs: [] };
  }
  return { cmd: 'bun', prefixArgs: ['x', 'wrangler'] };
}

function locatePersistD1Sqlite(persistDir) {
  const d1Dir = path.join(persistDir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const files = fs.readdirSync(d1Dir).filter((f) => f.endsWith('.sqlite'));
  if (files.length === 0) {
    throw new Error(`No Miniflare D1 sqlite file found under ${d1Dir}`);
  }
  return path.join(d1Dir, files[0]);
}

async function run() {
  const defaultSnapshot = captureDefaultStateSnapshot();
  let wwwWranglerProc = null;
  let apiWranglerProc = null;
  let wwwPersistDir = null;
  let apiPersistDir = null;
  const tempDirs = [];
  const wranglerBin = resolveWranglerInvocation();

  try {
    // 1. Validate repository baseline, true-404 Wrangler config & disabled activation flags
    const baseline = validateRepositoryBaseline({ repoRoot: REPO_ROOT });
    assert.equal(baseline.ok, true, `Baseline validation errors: ${JSON.stringify(baseline.issues)}`);
    const rootWrangler = JSON.parse(
      stripJsonComments(fs.readFileSync(path.join(REPO_ROOT, 'wrangler.jsonc'), 'utf8'))
    );
    assert.equal(rootWrangler.name, 'www');
    assert.equal(rootWrangler.assets?.not_found_handling, '404-page');
    assert.equal(rootWrangler.assets?.html_handling, 'drop-trailing-slash');
    logPass(1, 'Repository B10-A baseline, true-404 Wrangler config & disabled activation flags validated');

    // 2. Verify sanitized staging & production templates keep all remote activation flags disabled & guarded refusal works
    const stagingVars = parseEnvText(
      fs.readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/.dev.vars.staging.example'), 'utf8')
    );
    const prodVars = parseEnvText(
      fs.readFileSync(path.join(REPO_ROOT, 'workers/suvra-api/.dev.vars.production.example'), 'utf8')
    );
    assert.equal(stagingVars.DEV_AUTH_BYPASS, 'false');
    assert.equal(stagingVars.ENABLE_DEV_TURNSTILE_BYPASS, 'false');
    assert.equal(stagingVars.ENABLE_ASSISTANT_AI, 'false');
    assert.equal(prodVars.ENABLE_ENQUIRY_INTAKE, 'false');
    assert.equal(prodVars.ENABLE_PRICING_PUBLICATION, 'false');
    assert.equal(prodVars.MEDIA_SCREENING_MODE, 'fail_closed_unconfigured');

    const refusalCheck = validateReleaseConfiguration({
      target: 'production',
      env: prodVars,
      requirePeerEnv: true,
      requireAccountIdentity: true,
      checkDeployRefusal: true,
    });
    assert.equal(refusalCheck.ok, false);
    assert.equal(refusalCheck.deployAllowed, false);
    assert.ok(refusalCheck.issues.some((i) => i.code === 'REMOTE_ACTIVATION_NOT_APPROVED'));
    logPass(2, 'Sanitized templates and remote deployment refusal guard verified');

    // 3. Verify canonical path / symlink / dangling symlink / hard-link protections in e2ePersistence.mjs
    assert.throws(() => assertIsolatedPersistDir(REPO_ROOT), /repository root or ancestor/i);
    assert.throws(() => assertIsolatedPersistDir(DEFAULT_WRANGLER_PERSIST_DIR), /default workspace \.wrangler/i);
    const hardLinkHostDir = createIsolatedPersistDir('suvra-b10-hl-host-');
    const hardLinkTestDir = createIsolatedPersistDir('suvra-b10-hl-target-');
    tempDirs.push(hardLinkHostDir, hardLinkTestDir);

    const sensitiveSrc = path.join(hardLinkHostDir, 'sensitive.txt');
    const linkedVictim = path.join(hardLinkTestDir, 'hardlink.txt');
    fs.writeFileSync(sensitiveSrc, 'do-not-delete');
    fs.linkSync(sensitiveSrc, linkedVictim);
    assert.throws(() => cleanupIsolatedPersistDir(hardLinkTestDir), /hard-linked sensitive file/i);
    fs.unlinkSync(linkedVictim);
    cleanupIsolatedPersistDir(hardLinkTestDir);
    cleanupIsolatedPersistDir(hardLinkHostDir);

    const symlinkHostDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10-sym-'));
    tempDirs.push(symlinkHostDir);
    const danglingLink = path.join(symlinkHostDir, 'dangling-state');
    fs.symlinkSync('/nonexistent/b10/target', danglingLink);
    assert.throws(() => assertIsolatedPersistDir(danglingLink), /symlink or dangling symlink/i);
    fs.rmSync(symlinkHostDir, { recursive: true, force: true });
    logPass(3, 'Filesystem symlink, dangling symlink, and hard-link cleanup protections verified');

    // 4. Build dist/ and start REAL isolated Wrangler HTTP server (`wrangler dev --config wrangler.jsonc --local`)
    execFileSync('bun', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });

    const distDir = path.join(REPO_ROOT, 'dist');
    assert.equal(fs.existsSync(path.join(distDir, '_redirects')), false);
    assert.equal(fs.existsSync(path.join(distDir, '404.html')), true);
    const headersText = fs.readFileSync(path.join(distDir, '_headers'), 'utf8');
    assert.ok(headersText.includes("script-src 'self' https://challenges.cloudflare.com"));
    assert.ok(!headersText.includes("script-src 'self' 'unsafe-inline'"));

    const catalogJson = execFileSync(
      'bun',
      [
        '-e',
        "import { getAllKnownPublicRoutes, getAllSitemapRoutes } from './src/config/seoRoutes.ts'; import { resolvePrerenderRouteMeta } from './src/config/prerenderCatalog.ts'; const routes = getAllKnownPublicRoutes(); console.log(JSON.stringify({ all57: routes.map(r => ({ route: r, meta: resolvePrerenderRouteMeta(r) })), sitemap53: getAllSitemapRoutes().map(s => s.path) }));",
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    );
    const { all57, sitemap53 } = JSON.parse(catalogJson);
    assert.equal(all57.length, 57, `Expected 57 baseline routes, got ${all57.length}`);
    assert.equal(sitemap53.length, 53, `Expected 53 sitemap routes, got ${sitemap53.length}`);

    wwwPersistDir = createIsolatedPersistDir('suvra-b10-www-');
    let wwwLogs = '';
    wwwWranglerProc = spawn(
      wranglerBin.cmd,
      [
        ...wranglerBin.prefixArgs,
        'dev',
        '--config',
        'wrangler.jsonc',
        '--local',
        '--persist-to',
        wwwPersistDir,
        '--port',
        String(WWW_WRANGLER_PORT),
        '--ip',
        '127.0.0.1',
      ],
      { cwd: REPO_ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    wwwWranglerProc.stdout?.on('data', (d) => { wwwLogs = (wwwLogs + d.toString()).slice(-4000); });
    wwwWranglerProc.stderr?.on('data', (d) => { wwwLogs = (wwwLogs + d.toString()).slice(-4000); });
    await waitForHttp(`${WWW_WRANGLER_ORIGIN}/`, 200, 30_000, () => wwwLogs);

    // 4a. Check robots.txt and sitemap.xml over isolated Wrangler HTTP
    const robotsRes = await fetch(`${WWW_WRANGLER_ORIGIN}/robots.txt`, { redirect: 'manual' });
    assert.equal(robotsRes.status, 200);
    assert.equal(robotsRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(robotsRes.headers.get('cache-control'), 'public, max-age=3600');
    const robotsTxt = await robotsRes.text();
    assert.ok(robotsTxt.includes('Disallow: /'), 'Preview robots.txt must disallow indexing');

    const sitemapRes = await fetch(`${WWW_WRANGLER_ORIGIN}/sitemap.xml`, { redirect: 'manual' });
    assert.equal(sitemapRes.status, 200);
    assert.equal(sitemapRes.headers.get('cache-control'), 'public, max-age=3600');
    const sitemapXml = await sitemapRes.text();
    const locMatches = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.equal(locMatches.length, 53, `Expected 53 sitemap <loc> entries, got ${locMatches.length}`);
    const parsedLocPaths = locMatches.map((u) => new URL(u).pathname);
    assert.deepEqual(parsedLocPaths, sitemap53);

    // 4b. Verify EVERY single one of the 57 baseline public routes over Wrangler HTTP (`redirect: 'manual'`)
    for (const { route, meta } of all57) {
      const res = await fetch(`${WWW_WRANGLER_ORIGIN}${route}`, { redirect: 'manual' });
      assert.equal(
        res.status,
        200,
        `Expected direct HTTP 200 (no redirect hop) for ${route}, got ${res.status}`
      );
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', `Missing X-Robots-Tag on ${route}`);
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(
        (res.headers.get('content-security-policy') || '').includes("script-src 'self' https://challenges.cloudflare.com"),
        `Missing strict CSP on ${route}`
      );
      assert.equal(res.headers.get('cache-control'), 'public, max-age=0, must-revalidate');

      const html = await res.text();
      const escapedTitle = meta.fullTitle
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      assert.ok(html.includes(`<title>${escapedTitle}</title>`), `Wrong or missing <title> on ${route}`);
      assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'), `Missing noindex on ${route}`);
      assert.ok(!html.includes('rel="canonical"'), `Preview route ${route} must not emit production canonical link`);
      assert.ok(html.includes('<h1 '), `Expected SSR semantic <h1> in initial HTML for ${route}`);
      assert.ok(html.includes('suvra-route-jsonld'), `Missing JSON-LD on ${route}`);
      assert.ok(!html.includes('internal_draft'));
      assert.ok(!html.includes('TURNSTILE_SECRET_KEY'));
      assert.ok(!html.includes('AdminLayout'));
    }

    // 4c. Verify single non-looping canonical redirect for trailing slash `/services/` -> `/services`
    const trailingRes = await fetch(`${WWW_WRANGLER_ORIGIN}/services/`, { redirect: 'manual' });
    assert.ok(trailingRes.status === 307 || trailingRes.status === 308);
    assert.equal(trailingRes.headers.get('location'), '/services');
    const followedTrailing = await fetch(`${WWW_WRANGLER_ORIGIN}/services/`, { redirect: 'follow' });
    assert.equal(followedTrailing.status, 200);
    assert.equal(new URL(followedTrailing.url).pathname, '/services');

    // 4d. Verify TRUE HTTP 404 on unknown routes, nested unknown routes, private /admin paths, and missing assets
    for (const notFoundPath of [
      '/this-route-does-not-exist',
      '/services/nonexistent-service-slug',
      '/admin',
      '/admin/login',
    ]) {
      const nfRes = await fetch(`${WWW_WRANGLER_ORIGIN}${notFoundPath}`, { redirect: 'manual' });
      assert.equal(nfRes.status, 404, `Expected TRUE HTTP 404 for unknown path ${notFoundPath}, got ${nfRes.status}`);
      assert.equal(nfRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      const nfHtml = await nfRes.text();
      assert.ok(nfHtml.includes('<meta name="robots" content="noindex, nofollow" />'));
      assert.ok(!nfHtml.includes('AdminLayout'));
    }

    const missingAssetRes = await fetch(`${WWW_WRANGLER_ORIGIN}/assets/nonexistent-chunk.js`, { redirect: 'manual' });
    assert.equal(missingAssetRes.status, 404, `Missing asset MUST return HTTP 404 (got ${missingAssetRes.status})`);

    // 4e. Verify real built static JS asset returns 200 immutable & theme-init.js returns 200
    const jsAssets = fs.readdirSync(path.join(distDir, 'assets')).filter((f) => f.endsWith('.js'));
    assert.ok(jsAssets.length > 0);
    const assetRes = await fetch(`${WWW_WRANGLER_ORIGIN}/assets/${jsAssets[0]}`, { redirect: 'manual' });
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const themeJsRes = await fetch(`${WWW_WRANGLER_ORIGIN}/theme-init.js`, { redirect: 'manual' });
    assert.equal(themeJsRes.status, 200);
    assert.equal(themeJsRes.headers.get('cache-control'), 'public, max-age=86400');

    logPass(
      4,
      'Isolated Wrangler HTTP www verification passed: 57/57 routes 200, true 404 on unknown/admin/missing assets, 53 sitemap locs, security/cache/noindex headers, zero loops'
    );

    await stopProcess(wwwWranglerProc);
    wwwWranglerProc = null;
    if (wwwPersistDir) {
      cleanupIsolatedPersistDir(wwwPersistDir);
      wwwPersistDir = null;
    }

    // 5. Verify isolated Wrangler suvra-api denies draft and revoked dynamic CMS/media resources with HTTP 404
    const apiDir = path.join(REPO_ROOT, 'workers/suvra-api');
    apiPersistDir = createIsolatedPersistDir('suvra-b10-api-');
    execFileSync(
      wranglerBin.cmd,
      [
        ...wranglerBin.prefixArgs,
        'd1',
        'migrations',
        'apply',
        'DB',
        '--local',
        '--persist-to',
        apiPersistDir,
        '--force',
      ],
      { cwd: apiDir, stdio: 'pipe' }
    );
    const apiSqlitePath = locatePersistD1Sqlite(apiPersistDir);
    const apiDb = new DatabaseSync(apiSqlitePath);
    const nowIso = '2026-12-11T00:00:00.000Z';
    try {
      apiDb.prepare(
        `INSERT INTO cms_case_studies (id, slug, status, project_classification, is_concept, version, current_revision_id, published_revision_id, published_at, created_by_actor, updated_by_actor, created_at, updated_at)
         VALUES
           ('cs-b10-draft', 'b10-draft-case', 'draft', 'concept_demonstration', 1, 1, 'csrev-b10-draft', NULL, NULL, 'owner', 'owner', ?, ?),
           ('cs-b10-revoked', 'b10-revoked-case', 'published', 'authorized_client_project', 0, 1, 'csrev-b10-rev', 'csrev-b10-rev', ?, 'owner', 'owner', ?, ?)`
      ).run(nowIso, nowIso, nowIso, nowIso, nowIso);
      apiDb.prepare(
        `INSERT INTO client_authorizations (id, case_study_id, client_reference, authorization_scope, verification_status, revoked_at, revocation_reason, internal_evidence_ref, created_at, updated_at)
         VALUES ('ca-b10-rev', 'cs-b10-revoked', 'Client B10', 'Scope', 'revoked', ?, 'Revoked in B10 test', 'ref-1', ?, ?)`
      ).run(nowIso, nowIso, nowIso);
      apiDb.prepare(
        `INSERT INTO cms_case_study_revisions (id, case_study_id, revision_number, title, category, display_label, summary, challenge, approach, implementation_json, intended_outcomes_json, stack_json, client_authorization_id, seo_title, seo_description, canonical_path, review_status, change_summary, content_hash, created_by_actor, approved_by_actor, approved_at, created_at, updated_at)
         VALUES
           ('csrev-b10-draft', 'cs-b10-draft', 1, 'Draft Case', 'Web Platforms', 'Concept Demonstration', 'Draft summary.', 'Challenge.', 'Approach.', '["Workers"]', '["Ok"]', '["TS"]', NULL, 'Draft', 'Draft SEO desc.', '/case-studies/b10-draft-case', 'draft', 'Draft', ?, 'owner', NULL, NULL, ?, ?),
           ('csrev-b10-rev', 'cs-b10-revoked', 1, 'Revoked Case', 'Web Platforms', 'Authorized Client Project', 'Revoked summary.', 'Challenge.', 'Approach.', '["Workers"]', '["Ok"]', '["TS"]', 'ca-b10-rev', 'Revoked', 'Revoked SEO desc.', '/case-studies/b10-revoked-case', 'approved', 'Init', ?, 'owner', 'owner', ?, ?, ?)`
      ).run('a'.repeat(64), nowIso, nowIso, 'b'.repeat(64), nowIso, nowIso, nowIso);
      apiDb.prepare(
        `INSERT INTO media_assets (id, bucket_scope, category, storage_tier, object_key, original_filename_sanitized, declared_mime_type, file_extension, byte_size, lifecycle_status, validation_status, screening_status, is_client_authorized_project, legal_hold, version, created_by_actor, withdrawn_by_actor, withdrawn_at, withdrawal_reason, created_at, updated_at)
         VALUES ('media-b10-withdrawn', 'public_cms', 'cms_article_cover', 'standard', 'articles/b10-withdrawn.png', 'b10-withdrawn.png', 'image/png', 'png', 128, 'withdrawn', 'passed', 'passed_synthetic_local', 0, 0, 1, 'owner', 'owner', ?, 'Withdrawn in B10 test', ?, ?)`
      ).run(nowIso, nowIso, nowIso);
    } finally {
      apiDb.close();
    }

    let apiLogs = '';
    apiWranglerProc = spawn(
      wranglerBin.cmd,
      [
        ...wranglerBin.prefixArgs,
        'dev',
        '--local',
        '--persist-to',
        apiPersistDir,
        '--port',
        String(API_WRANGLER_PORT),
        '--ip',
        '127.0.0.1',
        '--var',
        'APP_ENV:local',
        '--var',
        'ENABLE_PUBLIC_CMS_API:true',
        '--var',
        'ENABLE_MEDIA_STORAGE:true',
        '--var',
        'ENABLE_PUBLIC_MEDIA_DELIVERY:true',
        '--var',
        'ENABLE_ASSISTANT_AI:false',
        '--var',
        'ASSISTANT_PROVIDER_MODE:disabled',
      ],
      { cwd: apiDir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    apiWranglerProc.stdout?.on('data', (d) => { apiLogs = (apiLogs + d.toString()).slice(-4000); });
    apiWranglerProc.stderr?.on('data', (d) => { apiLogs = (apiLogs + d.toString()).slice(-4000); });
    await waitForHttp(`${API_WRANGLER_ORIGIN}/api/health`, 200, 30_000, () => apiLogs);

    const draftRes = await fetch(`${API_WRANGLER_ORIGIN}/api/case-studies/b10-draft-case`, { redirect: 'manual' });
    assert.equal(draftRes.status, 404, `Draft case study must return 404, got ${draftRes.status}`);
    const revokedRes = await fetch(`${API_WRANGLER_ORIGIN}/api/case-studies/b10-revoked-case`, { redirect: 'manual' });
    assert.equal(revokedRes.status, 404, `Revoked client case study must return 404, got ${revokedRes.status}`);
    const withdrawnMediaRes = await fetch(`${API_WRANGLER_ORIGIN}/api/media/media-b10-withdrawn`, { redirect: 'manual' });
    assert.equal(withdrawnMediaRes.status, 404, `Withdrawn media must return 404, got ${withdrawnMediaRes.status}`);
    const listRes = await fetch(`${API_WRANGLER_ORIGIN}/api/case-studies`, { redirect: 'manual' });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.equal(listText.includes('b10-draft-case'), false);
    assert.equal(listText.includes('b10-revoked-case'), false);
    logPass(5, 'Isolated Wrangler API HTTP confirmed draft/revoked CMS content and withdrawn media return HTTP 404');

    // 6. Verify default Wrangler persistence state did not appear or mutate
    assertDefaultStateUnchanged(defaultSnapshot);
    assert.equal(fs.existsSync(DEFAULT_WRANGLER_PERSIST_DIR), false);
    logPass(6, 'Default Wrangler persistence directory confirmed absent and untouched');
  } finally {
    await stopProcess(wwwWranglerProc);
    await stopProcess(apiWranglerProc);
    if (wwwPersistDir) cleanupIsolatedPersistDir(wwwPersistDir);
    if (apiPersistDir) cleanupIsolatedPersistDir(apiPersistDir);
    for (const dir of tempDirs) {
      try {
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {}
    }
  }
}

run().catch((err) => {
  console.error('[FAIL] verify-b10-e2e:', err);
  process.exit(1);
});
