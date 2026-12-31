import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import {
  applyIsolatedMigrationsAndSeed,
  assertDefaultStateUnchanged,
  assertIsolatedPersistDir,
  captureDefaultStateSnapshot,
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
  queryIsolatedD1,
} from './lib/e2ePersistence.mjs';

const require = createRequire(import.meta.url);
const playwrightPath = fs.existsSync('/usr/local/share/bun-global/node_modules/playwright-core')
  ? '/usr/local/share/bun-global/node_modules/playwright-core'
  : 'playwright-core';
const { chromium } = require(playwrightPath);

const USE_EXTERNAL_RUNTIME = Boolean(
  process.env.E2E_FRONTEND_URL && process.env.E2E_WORKER_URL && process.env.E2E_PERSIST_DIR
);
const B04_FRONTEND_URL = process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:4177';
const B04_WORKER_URL = process.env.E2E_WORKER_URL || 'http://127.0.0.1:8792';
const B04_DIST_DIR = 'dist-b04-e2e';

const CHROMIUM_EXEC =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell')
    ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    : undefined);

function assert(cond, message) {
  if (!cond) {
    throw new Error(`B04 E2E ASSERTION FAILED: ${message}`);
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
  const persistDir = USE_EXTERNAL_RUNTIME
    ? assertIsolatedPersistDir(process.env.E2E_PERSIST_DIR)
    : createIsolatedPersistDir('suvra-b04-persist-');

  let workerProc = null;
  let previewProc = null;
  let cleaned = false;

  const cleanupSyncOrAsync = async () => {
    if (cleaned) return;
    cleaned = true;
    await stopProcess(workerProc);
    await stopProcess(previewProc);
    if (!USE_EXTERNAL_RUNTIME) {
      fs.rmSync(B04_DIST_DIR, { recursive: true, force: true });
      cleanupIsolatedPersistDir(persistDir);
    }
  };

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      void cleanupSyncOrAsync().finally(() => process.exit(1));
    });
  }

  const browser = await chromium.launch({
    ...(CHROMIUM_EXEC ? { executablePath: CHROMIUM_EXEC } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  const consoleErrors = [];
  const results = {};

  try {
    if (!USE_EXTERNAL_RUNTIME) {
      applyIsolatedMigrationsAndSeed(persistDir);

      const cleanEnv = { ...process.env, NODE_ENV: 'production' };
      delete cleanEnv.VITE_ENABLE_CMS_API;
      delete cleanEnv.VITE_ENABLE_PRICING_API;
      delete cleanEnv.VITE_ENABLE_MEDIA_API;
      delete cleanEnv.VITE_ENABLE_ASSISTANT_AI;

      execFileSync('bun', ['run', 'build', '--', '--outDir', B04_DIST_DIR], {
        stdio: 'pipe',
        env: {
          ...cleanEnv,
          VITE_API_BASE_URL: B04_WORKER_URL,
          VITE_ENABLE_ENQUIRY_API: 'true',
          VITE_PRIVACY_NOTICE_VERSION: 'b04-local-test-v1',
          VITE_ALLOW_INDEXING: 'false',
        },
      });

      previewProc = spawn(
        'bun',
        ['x', 'vite', 'preview', '--outDir', B04_DIST_DIR, '--port', '4177', '--strictPort', '--host', '127.0.0.1'],
        { stdio: 'ignore', detached: true }
      );
      await waitForHttpOk(B04_FRONTEND_URL);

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
          '8792',
          '--ip',
          '127.0.0.1',
          '--var',
          'APP_ENV:local',
          '--var',
          'ENABLE_ENQUIRY_INTAKE:true',
          '--var',
          'ENFORCE_TURNSTILE:false',
          '--var',
          'ENABLE_DEV_TURNSTILE_BYPASS:true',
          '--var',
          `ALLOWED_ORIGINS:${B04_FRONTEND_URL},http://localhost:3000`,
          '--var',
          `ADMIN_ALLOWED_ORIGINS:${B04_FRONTEND_URL}`,
          '--var',
          'IP_HASH_SALT:local-b04-e2e-salt-must-be-32-chars!!',
        ],
        { stdio: 'ignore', detached: true }
      );
      await waitForHttpOk(`${B04_WORKER_URL}/api/health`);
    }

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('Failed to load resource') && !txt.includes('ERR_FAILED')) {
          consoleErrors.push(`console.error: ${txt}`);
        }
      }
    });

    // 1. Verify Local Backend Testing Mode activation + validation + privacy notice links + D1 persistence
    await page.goto(`${B04_FRONTEND_URL}/start-a-project`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    assert(
      await page.getByText('Local Backend Testing Mode').isVisible(),
      'Expected Local Backend Testing Mode indicator on /start-a-project'
    );
    results.localApiActivated = 'PASS';

    const continueBtn = page.getByRole('button', { name: 'Continue' });
    await continueBtn.click();
    assert(
      await page.getByText('Select at least one service area to continue.').isVisible(),
      'Step 1 validation missing'
    );

    await page.getByRole('button', { name: 'Website Development' }).click();
    await continueBtn.click();
    await page.locator('#enquiry-description').fill('Short');
    await continueBtn.click();
    assert(
      await page.getByText(/include at least 15 characters/i).isVisible(),
      'Step 2 validation missing'
    );
    await page
      .locator('#enquiry-description')
      .fill('Synthetic E2E architecture test project for D1 persistence verification.');
    await continueBtn.click();
    await continueBtn.click();

    const privacyLink = page
      .locator('#main-content')
      .getByRole('link', { name: 'Privacy Policy', exact: true });
    assert(await privacyLink.isVisible(), 'Inline Privacy Notice Privacy Policy link missing');
    assert(
      (await privacyLink.getAttribute('href')) === '/privacy-policy',
      'Privacy Policy href mismatch'
    );
    const marketingCheckbox = page.locator('#enquiry-marketing-consent');
    assert(!(await marketingCheckbox.isChecked()), 'Marketing consent must be unchecked by default');
    results.privacyNoticeAndConsent = 'PASS';

    await page.locator('#enquiry-name').fill('Synthetic E2E User');
    await page.locator('#enquiry-email').fill('invalid-email');
    await page.getByRole('button', { name: 'Submit Enquiry' }).click();
    assert(await page.getByText('Enter a valid email address.').isVisible(), 'Invalid email check failed');
    assert(
      await page.getByText(/Acknowledge the privacy notice and confirm processing consent/i).isVisible(),
      'Consent check failed'
    );
    results.validationErrors = 'PASS';

    await page.locator('#enquiry-email').fill('synthetic.e2e@example.in');
    await page.locator('#enquiry-phone').fill('+46 70 123 45 67');
    await page.locator('#enquiry-processing-consent').check();

    let submitRequests = 0;
    await page.route(`${B04_WORKER_URL}/api/enquiries`, async (route) => {
      submitRequests += 1;
      await new Promise((r) => setTimeout(r, 200));
      await route.continue();
    });

    const submitBtn = page.getByRole('button', { name: 'Submit Enquiry' });
    await Promise.all([submitBtn.click(), submitBtn.click().catch(() => {})]);
    await page.getByText('Enquiry successfully submitted').waitFor({ state: 'visible', timeout: 10000 });
    assert(submitRequests === 1, `Double-click emitted ${submitRequests} requests instead of 1`);
    results.doubleSubmitPrevention = 'PASS';

    const refText = await page.locator('p.font-mono', { hasText: 'SUV-' }).first().innerText();
    const refMatch = refText.match(/SUV-\d{4}-[0-9A-HJKMNP-TV-Z]{10}/);
    assert(refMatch, `Expected valid SUV reference code in confirmation UI, got "${refText}"`);
    const referenceCode = refMatch[0];
    assert(await page.getByRole('button', { name: /Copy Reference/i }).isVisible(), 'Copy Reference button missing');
    results.enquiryConfirmation = referenceCode;

    const rows = queryIsolatedD1(
      persistDir,
      `SELECT reference_code, source_channel, email, notification_status FROM enquiries WHERE reference_code = '${referenceCode}'`
    );
    assert(rows.length === 1, `Expected 1 D1 row for ${referenceCode}, found ${rows.length}`);
    assert(rows[0].email === 'synthetic.e2e@example.in', 'Stored D1 email mismatch');
    assert(rows[0].notification_status === 'skipped', `Expected skipped local noop status, got ${rows[0].notification_status}`);
    results.d1Persistence = 'PASS';

    await page.unroute(`${B04_WORKER_URL}/api/enquiries`);

    await page.getByRole('button', { name: /Switch to dark mode/i }).first().click();
    await page.waitForTimeout(200);
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Dark mode toggle failed');
    await page.getByRole('button', { name: /Switch to light mode/i }).first().click();
    await page.waitForTimeout(200);
    results.lightAndDarkTheme = 'PASS';

    const storageAudit = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
    }));
    assert(
      storageAudit.localKeys.every((k) => k === 'suvra-theme') && storageAudit.sessionKeys.length === 0,
      `Unexpected browser storage keys: ${JSON.stringify(storageAudit)}`
    );
    results.noBrowserStoragePii = 'PASS';

    // 3. /contact POST /api/contact with 0 services + outage retry using identical Idempotency-Key
    await page.goto(`${B04_FRONTEND_URL}/contact`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#enquiry-name').fill('Contact Retry Tester');
    await page.locator('#enquiry-email').fill('contact.retry@example.in');
    await page.locator('#enquiry-processing-consent').check();

    const capturedKeys = [];
    let attempt = 0;
    await page.route(`${B04_WORKER_URL}/api/contact`, async (route) => {
      attempt += 1;
      const headers = route.request().headers();
      capturedKeys.push(headers['idempotency-key']);
      if (attempt === 1) {
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await page.getByRole('button', { name: 'Submit Enquiry' }).click();
    await page.getByText(/Delivery outcome could not be confirmed/i).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('button', { name: 'Try Again' }).click();
    await page.getByText('Enquiry successfully submitted').waitFor({ state: 'visible', timeout: 10000 });
    assert(capturedKeys.length === 2, `Expected 2 contact attempts, got ${capturedKeys.length}`);
    assert(
      capturedKeys[0] && capturedKeys[0] === capturedKeys[1],
      `Idempotency-Key changed across retry: ${JSON.stringify(capturedKeys)}`
    );
    const contactRefMatch = (await page.locator('p.font-mono', { hasText: 'SUV-' }).first().innerText()).match(
      /SUV-\d{4}-[0-9A-HJKMNP-TV-Z]{10}/
    );
    assert(contactRefMatch, 'Contact confirmation missing reference code');
    const contactRows = queryIsolatedD1(
      persistDir,
      `SELECT source_channel, services_json FROM enquiries WHERE reference_code = '${contactRefMatch[0]}'`
    );
    assert(
      contactRows.length === 1 && contactRows[0].source_channel === 'contact_page' && contactRows[0].services_json === '[]',
      `Contact D1 row mismatch: ${JSON.stringify(contactRows)}`
    );
    await page.unroute(`${B04_WORKER_URL}/api/contact`);
    results.networkOutageAndIdempotentRetry = 'PASS';

    // 4. Verify 429 rate-limit UX state
    await page.getByRole('button', { name: 'Start New Enquiry' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.locator('#enquiry-name').fill('Rate Limit Tester');
    await page.locator('#enquiry-email').fill('ratelimit.ui@example.in');
    await page.locator('#enquiry-processing-consent').check();

    await page.route(`${B04_WORKER_URL}/api/contact`, async (route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: {
          'Access-Control-Allow-Origin': B04_FRONTEND_URL,
          'Access-Control-Expose-Headers': 'X-Request-Id, X-Idempotency-Replayed, Retry-After',
          'Retry-After': '45',
        },
        body: JSON.stringify({
          success: false,
          error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' },
        }),
      });
    });
    await page.getByRole('button', { name: 'Submit Enquiry' }).click();
    await page.getByText(/Too many (?:enquiry attempts|requests)/i).waitFor({ state: 'visible', timeout: 5000 });
    await page.getByText(/Retry available in about 45s/i).waitFor({ state: 'visible', timeout: 2000 });
    await page.unroute(`${B04_WORKER_URL}/api/contact`);
    results.rateLimitUiState = 'PASS';

    // 5. Mobile 390x844 form check
    const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobilePage.goto(`${B04_FRONTEND_URL}/start-a-project`, { waitUntil: 'networkidle' });
    await mobilePage.waitForTimeout(250);
    const mobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert(!mobileOverflow, 'Horizontal overflow detected on mobile /start-a-project');
    await mobilePage.close();
    results.mobileFormLayout = 'PASS';

    assert(consoleErrors.length === 0, `Unexpected browser errors: ${consoleErrors.join(' | ')}`);
    assertDefaultStateUnchanged(defaultStateSnapshot);
    results.isolatedPersistenceSentinel = 'PASS';
    console.log(JSON.stringify({ status: 'PASS', results }, null, 2));
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
    await cleanupSyncOrAsync();
    assertDefaultStateUnchanged(defaultStateSnapshot);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
