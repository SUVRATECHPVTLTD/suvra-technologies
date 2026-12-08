import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import {
  applyIsolatedMigrationsAndSeed,
  assertDefaultStateUnchanged,
  captureDefaultStateSnapshot,
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
} from './lib/e2ePersistence.mjs';

const require = createRequire(import.meta.url);
const playwrightPath = fs.existsSync('/usr/local/share/bun-global/node_modules/playwright-core')
  ? '/usr/local/share/bun-global/node_modules/playwright-core'
  : 'playwright-core';
const { chromium } = require(playwrightPath);

const DEFAULT_FRONTEND_URL = process.env.DEFAULT_FRONTEND_URL || 'http://localhost:3000';
const B05_FRONTEND_URL = 'http://127.0.0.1:4173';
const B05_WORKER_URL = 'http://127.0.0.1:8787';
const B05_DIST_DIR = 'dist-b05-e2e';

const CHROMIUM_EXEC =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell')
    ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    : undefined);

function assert(cond, message) {
  if (!cond) {
    throw new Error(`B05 E2E ASSERTION FAILED: ${message}`);
  }
}

async function waitForHttpOk(url, timeoutMs = 30_000) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message ?? 'unknown error'}`);
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function adminJson(path, method = 'GET', body) {
  const res = await fetch(`${B05_WORKER_URL}${path}`, {
    method,
    headers: {
      Origin: B05_FRONTEND_URL,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // non-json
  }
  if (!res.ok) {
    throw new Error(`Admin API ${method} ${path} failed (${res.status}): ${text}`);
  }
  return parsed;
}

async function stopProcess(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      resolve();
    }, 1500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function run() {
  const defaultStateSnapshot = captureDefaultStateSnapshot();
  const persistDir = createIsolatedPersistDir('suvra-b05-persist-');
  applyIsolatedMigrationsAndSeed(persistDir);

  let workerProc = null;
  let b05PreviewProc = null;
  let defaultPreviewProc = null;
  let cleaned = false;

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await stopProcess(workerProc);
    await stopProcess(b05PreviewProc);
    await stopProcess(defaultPreviewProc);
    fs.rmSync(B05_DIST_DIR, { recursive: true, force: true });
    cleanupIsolatedPersistDir(persistDir);
  };

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      void cleanup().finally(() => process.exit(1));
    });
  }

  const browser = await chromium.launch({
    ...(CHROMIUM_EXEC ? { executablePath: CHROMIUM_EXEC } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const consoleErrors = [];
  const results = {};

  try {
    // Ensure default static frontend is tested at :3000 (or fallback preview :4172)
    let defaultUrl = DEFAULT_FRONTEND_URL;
    if (!(await isReachable(defaultUrl))) {
      const cleanBuildEnv = { ...process.env, NODE_ENV: 'production' };
      delete cleanBuildEnv.VITE_API_BASE_URL;
      delete cleanBuildEnv.VITE_ENABLE_CMS_API;
      delete cleanBuildEnv.VITE_ENABLE_PRICING_API;
      delete cleanBuildEnv.VITE_ENABLE_MEDIA_API;
      delete cleanBuildEnv.VITE_ENABLE_ASSISTANT_AI;
      delete cleanBuildEnv.VITE_ENABLE_ENQUIRY_API;
      execFileSync('bun', ['run', 'build'], { stdio: 'pipe', env: cleanBuildEnv });
      defaultUrl = 'http://127.0.0.1:4172';
      defaultPreviewProc = spawn(
        'bun',
        ['x', 'vite', 'preview', '--port', '4172', '--strictPort', '--host', '127.0.0.1'],
        { stdio: 'pipe', detached: true }
      );
      await waitForHttpOk(defaultUrl);
    }

    const defaultContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const defaultPage = await defaultContext.newPage();
    const defaultApiCalls = [];
    defaultPage.on('request', (req) => {
      const url = req.url();
      if (url.includes('/api/pricing') || url.includes('/api/articles') || url.includes('/api/case-studies')) {
        defaultApiCalls.push(url);
      }
    });
    defaultPage.on('pageerror', (err) => consoleErrors.push(`default pageerror: ${err.message}`));

    await defaultPage.goto(`${defaultUrl}/`, { waitUntil: 'networkidle' });
    assert(await defaultPage.getByText('Custom Pricing').first().isVisible(), 'Default Home missing Custom Pricing');
    await defaultPage.goto(`${defaultUrl}/services`, { waitUntil: 'networkidle' });
    assert(await defaultPage.getByText('Custom Pricing').first().isVisible(), 'Default /services missing Custom Pricing');
    await defaultPage.goto(`${defaultUrl}/services/website-development`, { waitUntil: 'networkidle' });
    assert(
      await defaultPage.getByRole('heading', { name: 'Custom Pricing' }).isVisible(),
      'Default /services/website-development missing Custom Pricing'
    );
    await defaultPage.goto(`${defaultUrl}/blog`, { waitUntil: 'networkidle' });
    assert(
      (await defaultPage.locator('a[href^="/blog/"]').count()) === 4,
      'Default /blog must render 4 static baseline articles'
    );
    await defaultPage.goto(`${defaultUrl}/portfolio`, { waitUntil: 'networkidle' });
    assert(
      (await defaultPage.locator('a[href^="/case-studies/"]').count()) === 4,
      'Default /portfolio must render 4 static concept demonstrations'
    );
    assert(
      defaultApiCalls.length === 0,
      `Default flags must emit ZERO CMS/Pricing API calls, saw: ${defaultApiCalls.join(', ')}`
    );
    await defaultContext.close();
    results.defaultStaticFlagsMode = 'PASS';

    // Build isolated B05 E2E frontend bundle & start local Worker + Vite preview
    execFileSync('bun', ['run', 'build', '--', '--outDir', B05_DIST_DIR], {
      stdio: 'pipe',
      env: {
        ...process.env,
        VITE_API_BASE_URL: B05_WORKER_URL,
        VITE_ENABLE_CMS_API: 'true',
        VITE_ENABLE_PRICING_API: 'true',
        VITE_ENABLE_ENQUIRY_API: 'false',
        VITE_ALLOW_INDEXING: 'false',
      },
    });

    b05PreviewProc = spawn(
      'bun',
      [
        'x',
        'vite',
        'preview',
        '--outDir',
        B05_DIST_DIR,
        '--port',
        '4173',
        '--strictPort',
        '--host',
        '127.0.0.1',
      ],
      { stdio: 'pipe' }
    );
    await waitForHttpOk(B05_FRONTEND_URL);

    workerProc = spawn(
      'bun',
      [
        'x',
        '--cwd',
        'workers/suvra-api',
        'wrangler',
        'dev',
        '--local',
        '--persist-to',
        persistDir,
        '--port',
        '8787',
        '--ip',
        '127.0.0.1',
        '--var',
        'APP_ENV:local',
        '--var',
        'ENABLE_PUBLIC_CMS_API:true',
        '--var',
        'ENABLE_PRICING_PUBLICATION:true',
        '--var',
        'DEV_AUTH_BYPASS:true',
        '--var',
        'DEV_AUTH_EMAIL:owner@suvra.example',
        '--var',
        'ADMIN_OWNER_EMAILS:owner@suvra.example',
        '--var',
        `ALLOWED_ORIGINS:${B05_FRONTEND_URL},http://localhost:3000`,
        '--var',
        `ADMIN_ALLOWED_ORIGINS:${B05_FRONTEND_URL},http://localhost:3000`,
        '--var',
        'IP_HASH_SALT:local-b05-e2e-salt-must-be-32-chars!!',
      ],
      { stdio: 'pipe', detached: true }
    );
    await waitForHttpOk(`${B05_WORKER_URL}/api/health`);

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => consoleErrors.push(`b05 pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('Failed to load resource') && !txt.includes('ERR_FAILED')) {
          consoleErrors.push(`b05 console.error: ${txt}`);
        }
      }
    });

    // 2. Verify baseline unpublished pricing still displays Custom Pricing when API is active
    await page.goto(`${B05_FRONTEND_URL}/services/website-development`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Custom Pricing' }).isVisible(),
      'Expected Custom Pricing before any pricing publication'
    );
    results.baselineUnpublishedPricing = 'PASS';

    // 3. Publish synthetic INR pricing for website-development & keep unpublished draft on mobile-app-development
    const webDraft = await adminJson('/api/admin/pricing/website-development/draft', 'PATCH', {
      pricingType: 'starting_price',
      startingPrice: 75000,
      currency: 'INR',
      locale: 'en-IN',
      billingInterval: 'one_time',
      estimatedDuration: '3-5 Weeks',
      includedDeliverables: [
        'Custom responsive website design',
        'Technical SEO foundations',
        'Edge performance optimization',
      ],
      exclusions: ['Domain renewal fees'],
      changeSummary: 'Synthetic B05 E2E approved INR pricing test',
      expectedVersion: 1,
    });
    const webReview = await adminJson('/api/admin/pricing/website-development/submit-review', 'POST', {
      revisionId: webDraft.data.revision.id,
      expectedVersion: webDraft.data.config.version,
    });
    const webApproved = await adminJson('/api/admin/pricing/website-development/approve', 'POST', {
      revisionId: webReview.data.revision.id,
      expectedVersion: webReview.data.config.version,
      approvalNote: 'Synthetic B05 E2E approval',
    });
    const webPublished = await adminJson('/api/admin/pricing/website-development/publish', 'POST', {
      revisionId: webApproved.data.revision.id,
      expectedVersion: webApproved.data.config.version,
    });

    // Leave mobile-app-development strictly as unpublished draft (194827 INR must NEVER leak publicly)
    await adminJson('/api/admin/pricing/mobile-app-development/draft', 'PATCH', {
      pricingType: 'starting_price',
      startingPrice: 194827,
      currency: 'INR',
      locale: 'en-IN',
      billingInterval: 'one_time',
      includedDeliverables: ['Android & iOS app bundle'],
      exclusions: ['App store fees'],
      changeSummary: 'Synthetic B05 E2E confidential unpublished draft',
      expectedVersion: 1,
    });

    await page.goto(`${B05_FRONTEND_URL}/`, { waitUntil: 'networkidle' });
    assert(await page.getByText('Starting ₹75,000').first().isVisible(), 'Home must render ₹75,000 INR formatting');
    const homeBody = await page.locator('body').innerText();
    assert(!homeBody.includes('1,94,827') && !homeBody.includes('194827'), 'Unpublished draft leaked on Home!');

    await page.goto(`${B05_FRONTEND_URL}/services`, { waitUntil: 'networkidle' });
    assert(await page.getByText('Starting ₹75,000').first().isVisible(), '/services must render Starting ₹75,000');
    const servicesBody = await page.locator('body').innerText();
    assert(!servicesBody.includes('1,94,827') && !servicesBody.includes('194827'), 'Unpublished draft leaked on /services!');

    await page.goto(`${B05_FRONTEND_URL}/services/website-development`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Starting ₹75,000' }).isVisible(),
      '/services/website-development must render Starting ₹75,000'
    );

    await page.goto(`${B05_FRONTEND_URL}/services/mobile-app-development`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Custom Pricing' }).isVisible(),
      'Unpublished draft service must still show Custom Pricing'
    );
    const mobileBody = await page.locator('body').innerText();
    assert(!mobileBody.includes('1,94,827') && !mobileBody.includes('194827'), 'Unpublished draft leaked on detail page!');
    results.publishedVsDraftPricing = 'PASS';

    // Unpublish website-development -> verify immediate reversion to Custom Pricing
    await adminJson('/api/admin/pricing/website-development/unpublish', 'POST', {
      expectedVersion: webPublished.data.config.version,
      reason: 'Restore confidential Custom Pricing after B05 E2E',
    });
    await page.goto(`${B05_FRONTEND_URL}/services/website-development`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Custom Pricing' }).isVisible(),
      'Unpublished pricing failed to revert immediately to Custom Pricing'
    );
    results.pricingUnpublishReversion = 'PASS';

    // 4. Articles dynamic lifecycle (list baseline -> publish synthetic -> unpublish -> verify 404 & no resurrection)
    await page.goto(`${B05_FRONTEND_URL}/blog`, { waitUntil: 'networkidle' });
    assert((await page.locator('a[href^="/blog/"]').count()) === 4, 'Expected 4 baseline D1 articles');

    const artCreate = await adminJson('/api/admin/articles', 'POST', {
      slug: 'b05-e2e-edge-article',
      title: 'Synthetic B05 Edge Article',
      category: 'Architecture',
      summary: 'Synthetic E2E test article verifying live D1 publication and unpublish withdrawal.',
      readTime: '3 min read',
      authorAttribution: 'Suvra Technologies Engineering',
      sections: [
        {
          heading: 'Synthetic verification section',
          body: ['This synthetic paragraph verifies dynamic D1 article rendering in Playwright E2E.'],
        },
      ],
      relatedSlugs: ['designing-backend-ready-frontends'],
      seoTitle: 'Synthetic B05 Edge Article SEO',
      seoDescription: 'Synthetic SEO description verifying dynamic D1 article metadata rendering.',
      noindex: false,
      changeSummary: 'Synthetic B05 E2E article draft creation',
    });
    const artReview = await adminJson(`/api/admin/articles/${artCreate.data.article.id}/submit-review`, 'POST', {
      revisionId: artCreate.data.revision.id,
      expectedVersion: artCreate.data.article.version,
    });
    const artApproved = await adminJson(`/api/admin/articles/${artCreate.data.article.id}/approve`, 'POST', {
      revisionId: artReview.data.revision.id,
      expectedVersion: artReview.data.article.version,
    });
    const artPublished = await adminJson(`/api/admin/articles/${artCreate.data.article.id}/publish`, 'POST', {
      revisionId: artApproved.data.revision.id,
      expectedVersion: artApproved.data.article.version,
    });

    await page.goto(`${B05_FRONTEND_URL}/blog`, { waitUntil: 'networkidle' });
    assert(await page.getByText('Synthetic B05 Edge Article').isVisible(), 'Published synthetic article missing on /blog');
    await page.goto(`${B05_FRONTEND_URL}/blog/b05-e2e-edge-article`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Synthetic B05 Edge Article' }).isVisible(),
      'Published synthetic article detail did not render'
    );
    const artTitle = await page.title();
    const artRobots = await page.locator('meta[name="robots"]').getAttribute('content');
    assert(artTitle.includes('Synthetic B05 Edge Article SEO'), `Unexpected article title: ${artTitle}`);
    assert(artRobots === 'noindex, nofollow', `Preview robots tag must be noindex, nofollow, got ${artRobots}`);

    await adminJson(`/api/admin/articles/${artCreate.data.article.id}/unpublish`, 'POST', {
      expectedVersion: artPublished.data.article.version,
      reason: 'Withdraw synthetic article during B05 E2E',
    });
    await page.goto(`${B05_FRONTEND_URL}/blog/b05-e2e-edge-article`, { waitUntil: 'networkidle' });
    assert(await page.getByRole('heading', { name: /Page not found/i }).isVisible(), 'Withdrawn article must show 404');
    await page.goto(`${B05_FRONTEND_URL}/blog`, { waitUntil: 'networkidle' });
    assert(
      (await page.getByText('Synthetic B05 Edge Article').count()) === 0,
      'Withdrawn article must not resurrect on /blog'
    );
    results.articlePublicationAndWithdrawal = 'PASS';

    // 5. Case studies dynamic lifecycle (concept badges preserved + publish & withdraw -> 404)
    await page.goto(`${B05_FRONTEND_URL}/portfolio`, { waitUntil: 'networkidle' });
    assert(
      (await page.getByText(/Concept Demonstration|Architecture Blueprint/).count()) >= 4,
      'Baseline case studies must preserve concept / blueprint transparency labels'
    );

    const csCreate = await adminJson('/api/admin/case-studies', 'POST', {
      slug: 'b05-e2e-blueprint',
      title: 'Synthetic B05 Edge Blueprint',
      category: 'Enterprise Systems',
      projectClassification: 'concept_demonstration',
      summary: 'Synthetic concept showcase verifying live D1 publication and withdrawal without static resurrection.',
      challenge: 'Verify atomic D1 case study publication workflow in headless Chromium E2E testing.',
      approach: 'Create draft, submit review, approve, publish, render publicly, then withdraw cleanly.',
      implementation: ['Draft revision snapshot persisted in D1'],
      intendedOutcomes: ['Public detail transitions to 404 immediately after withdrawal'],
      stack: ['Cloudflare Workers', 'D1'],
      seoTitle: 'Synthetic B05 Edge Blueprint SEO',
      seoDescription: 'Synthetic SEO description for B05 E2E case study verification.',
      noindex: false,
      changeSummary: 'Synthetic B05 E2E concept case study creation',
    });
    const csReview = await adminJson(`/api/admin/case-studies/${csCreate.data.caseStudy.id}/submit-review`, 'POST', {
      revisionId: csCreate.data.revision.id,
      expectedVersion: csCreate.data.caseStudy.version,
    });
    const csApproved = await adminJson(`/api/admin/case-studies/${csCreate.data.caseStudy.id}/approve`, 'POST', {
      revisionId: csReview.data.revision.id,
      expectedVersion: csReview.data.caseStudy.version,
    });
    const csPublished = await adminJson(`/api/admin/case-studies/${csCreate.data.caseStudy.id}/publish`, 'POST', {
      revisionId: csApproved.data.revision.id,
      expectedVersion: csApproved.data.caseStudy.version,
    });

    await page.goto(`${B05_FRONTEND_URL}/case-studies/b05-e2e-blueprint`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Synthetic B05 Edge Blueprint' }).isVisible(),
      'Published synthetic case study did not render'
    );
    assert(
      await page.getByText('Concept Demonstration').first().isVisible(),
      'Published synthetic concept case study must display Concept Demonstration badge'
    );

    await adminJson(`/api/admin/case-studies/${csCreate.data.caseStudy.id}/unpublish`, 'POST', {
      expectedVersion: csPublished.data.caseStudy.version,
      reason: 'Withdraw synthetic case study during B05 E2E',
    });
    await page.goto(`${B05_FRONTEND_URL}/case-studies/b05-e2e-blueprint`, { waitUntil: 'networkidle' });
    assert(await page.getByRole('heading', { name: /Page not found/i }).isVisible(), 'Withdrawn case study must show 404');
    results.caseStudyPublicationAndWithdrawal = 'PASS';

    // 6. Simulated network failure -> honest unavailable state without crashing or fabricating items
    await page.route('**/api/articles*', async (route) => {
      await route.abort('failed');
    });
    await page.goto(`${B05_FRONTEND_URL}/blog`, { waitUntil: 'networkidle' });
    assert(
      await page.getByText('Unable to load published articles').isVisible(),
      'Expected honest error state on /blog when /api/articles fails'
    );
    await page.unroute('**/api/articles*');

    await page.route('**/api/pricing*', async (route) => {
      await route.abort('failed');
    });
    await page.goto(`${B05_FRONTEND_URL}/services/website-development`, { waitUntil: 'networkidle' });
    assert(
      await page.getByRole('heading', { name: 'Custom Pricing' }).isVisible(),
      'Expected fail-closed Custom Pricing when /api/pricing fails'
    );
    await page.unroute('**/api/pricing*');
    results.networkFailureHonestStates = 'PASS';

    // 7. Theme toggle + mobile 320px/390px responsiveness + storage isolation
    await page.goto(`${B05_FRONTEND_URL}/blog`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Switch to dark mode/i }).first().click();
    await page.waitForTimeout(150);
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Dark mode toggle failed');
    await page.getByRole('button', { name: /Switch to light mode/i }).first().click();

    const storageAudit = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
    }));
    assert(
      storageAudit.localKeys.every((k) => k === 'suvra-theme') && storageAudit.sessionKeys.length === 0,
      `Unexpected browser storage keys: ${JSON.stringify(storageAudit)}`
    );

    for (const width of [320, 390]) {
      const mobilePage = await browser.newPage({ viewport: { width, height: 844 } });
      for (const routePath of ['/services', '/blog', '/portfolio']) {
        await mobilePage.goto(`${B05_FRONTEND_URL}${routePath}`, { waitUntil: 'networkidle' });
        const overflow = await mobilePage.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth
        );
        assert(!overflow, `Horizontal overflow at ${width}px on ${routePath}`);
      }
      await mobilePage.close();
    }
    results.themeMobileAndStorage = 'PASS';

    // 8. Verify built B05 dist bundle leaked zero secrets or backend identifiers
    const jsDir = `${B05_DIST_DIR}/assets`;
    for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
      const content = fs.readFileSync(`${jsDir}/${file}`, 'utf8');
      assert(
        !content.includes('TURNSTILE_SECRET_KEY') &&
          !content.includes('CLOUDFLARE_ACCESS_AUD') &&
          !content.includes('DEV_AUTH_BYPASS') &&
          !content.includes('194827'),
        `Confidential server or unpublished draft data leaked into ${file}`
      );
    }
    results.bundleConfidentiality = 'PASS';

    assert(consoleErrors.length === 0, `Unexpected browser errors: ${consoleErrors.join(' | ')}`);
    assertDefaultStateUnchanged(defaultStateSnapshot);
    results.isolatedPersistenceSentinel = 'PASS';
    console.log(JSON.stringify({ status: 'PASS', results }, null, 2));
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
    await cleanup();
    assertDefaultStateUnchanged(defaultStateSnapshot);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
