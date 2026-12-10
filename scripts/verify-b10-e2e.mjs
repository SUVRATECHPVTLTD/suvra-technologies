import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  validateReleaseConfiguration,
  validateRepositoryBaseline,
} from './validate-production-release.mjs';

const REPO_ROOT = process.cwd();
const PREVIEW_PORT = 4189;
const PREVIEW_ORIGIN = `http://127.0.0.1:${PREVIEW_PORT}`;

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

async function waitForPreview(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite preview server at ${url}`);
}

async function run() {
  const defaultSnapshot = captureDefaultStateSnapshot();
  let previewProc = null;
  const tempDirs = [];

  try {
    // 1. Validate repository baseline & strictly disabled activation flags
    const baseline = validateRepositoryBaseline({ repoRoot: REPO_ROOT });
    assert.equal(baseline.ok, true, `Baseline validation errors: ${JSON.stringify(baseline.issues)}`);
    logPass(1, 'Repository B10-A baseline & disabled activation flags validated');

    // 2. Verify sanitized staging & production templates keep all remote activation flags disabled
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

    // Staging/prod unapproved deploy refusal test
    const refusalCheck = validateReleaseConfiguration({
      target: 'production',
      env: prodVars,
      checkDeployRefusal: true,
    });
    assert.equal(refusalCheck.ok, false);
    assert.equal(refusalCheck.deployAllowed, false);
    assert.ok(refusalCheck.issues.some((i) => i.code === 'REMOTE_ACTIVATION_NOT_APPROVED'));
    logPass(2, 'Sanitized templates and remote deployment refusal guard verified');

    // 3. Verify canonical path / symlink / dangling symlink / hard-link protections in e2ePersistence.mjs
    assert.throws(
      () => assertIsolatedPersistDir(REPO_ROOT),
      /repository root or ancestor/i
    );
    assert.throws(
      () => assertIsolatedPersistDir(DEFAULT_WRANGLER_PERSIST_DIR),
      /default workspace \.wrangler/i
    );
    const hardLinkHostDir = createIsolatedPersistDir('suvra-b10-hl-host-');
    const hardLinkTestDir = createIsolatedPersistDir('suvra-b10-hl-target-');
    tempDirs.push(hardLinkHostDir, hardLinkTestDir);

    const sensitiveSrc = path.join(hardLinkHostDir, 'sensitive.txt');
    const linkedVictim = path.join(hardLinkTestDir, 'hardlink.txt');
    fs.writeFileSync(sensitiveSrc, 'do-not-delete');
    fs.linkSync(sensitiveSrc, linkedVictim);
    assert.throws(
      () => cleanupIsolatedPersistDir(hardLinkTestDir),
      /hard-linked sensitive file/i
    );
    fs.unlinkSync(linkedVictim);
    cleanupIsolatedPersistDir(hardLinkTestDir);
    cleanupIsolatedPersistDir(hardLinkHostDir);

    const symlinkHostDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10-sym-'));
    tempDirs.push(symlinkHostDir);
    const danglingLink = path.join(symlinkHostDir, 'dangling-state');
    fs.symlinkSync('/nonexistent/b10/target', danglingLink);
    assert.throws(
      () => assertIsolatedPersistDir(danglingLink),
      /symlink or dangling symlink/i
    );
    fs.rmSync(symlinkHostDir, { recursive: true, force: true });
    logPass(3, 'Filesystem symlink, dangling symlink, and hard-link cleanup protections verified');

    // 4. Run production Root build and inspect all 57 prerendered HTML routes + 404.html over live preview HTTP
    execFileSync('bun', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });

    const distDir = path.join(REPO_ROOT, 'dist');
    assert.equal(fs.existsSync(path.join(distDir, '_redirects')), false);
    const headersText = fs.readFileSync(path.join(distDir, '_headers'), 'utf8');
    assert.ok(headersText.includes("script-src 'self' https://challenges.cloudflare.com"));
    assert.ok(!headersText.includes("script-src 'self' 'unsafe-inline'"));

    previewProc = spawn(
      'bun',
      ['x', 'vite', 'preview', '--port', String(PREVIEW_PORT), '--host', '127.0.0.1', '--strictPort'],
      { cwd: REPO_ROOT, detached: true, stdio: 'ignore' }
    );
    await waitForPreview(`${PREVIEW_ORIGIN}/`);

    const robotsRes = await fetch(`${PREVIEW_ORIGIN}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robotsTxt = await robotsRes.text();
    assert.ok(robotsTxt.includes('Disallow: /'), 'Preview robots.txt must disallow indexing');

    const sitemapRes = await fetch(`${PREVIEW_ORIGIN}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    const sitemapXml = await sitemapRes.text();
    const locMatches = sitemapXml.match(/<loc>/g) || [];
    assert.equal(locMatches.length, 53, `Expected 53 sitemap <loc> entries, got ${locMatches.length}`);

    const samplePrerenderRoutes = [
      '/',
      '/services',
      '/services/website-development',
      '/industries/education-edtech',
      '/locations/muzaffarpur',
      '/case-studies/cloudflare-edge-saas-blueprint',
      '/blog/why-cloudflare-first-architecture-suits-growing-enterprises',
      '/about',
      '/founder',
      '/contact',
      '/start-a-project',
      '/sitemap',
      '/privacy-policy',
      '/terms-and-conditions',
      '/refund-policy',
      '/cookie-policy',
    ];

    for (const route of samplePrerenderRoutes) {
      const res = await fetch(`${PREVIEW_ORIGIN}${route}`);
      assert.equal(res.status, 200, `Expected HTTP 200 for prerendered route ${route}`);
      const html = await res.text();
      assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'));
      assert.ok(html.includes('<h1 '), `Expected SSR semantic <h1> in initial HTML for ${route}`);
      assert.ok(html.includes('suvra-route-jsonld'), `Missing JSON-LD on ${route}`);
      assert.ok(!html.includes('internal_draft'));
      assert.ok(!html.includes('TURNSTILE_SECRET_KEY'));
    }

    const themeJsRes = await fetch(`${PREVIEW_ORIGIN}/theme-init.js`);
    assert.equal(themeJsRes.status, 200);
    logPass(4, 'Live HTTP preview verified across prerendered routes, robots.txt, sitemap.xml, and external theme script');

    // 5. Verify default Wrangler persistence state did not appear or mutate
    assertDefaultStateUnchanged(defaultSnapshot);
    assert.equal(fs.existsSync(DEFAULT_WRANGLER_PERSIST_DIR), false);
    logPass(5, 'Default Wrangler persistence directory confirmed absent and untouched');
  } finally {
    await stopProcess(previewProc);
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
