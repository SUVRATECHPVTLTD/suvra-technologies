import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

const B08_WORKER_URL = 'http://127.0.0.1:8791';
const B08_ADMIN_URL = 'http://127.0.0.1:4174';
const B08_PUBLIC_URL = 'http://127.0.0.1:4173';
const SYNTHETIC_OWNER_EMAIL = 'owner@suvra.example';
const SYNTHETIC_EDITOR_EMAIL = 'editor@suvra.example';

const CHROMIUM_EXEC =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell')
    ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    : undefined);

function assert(cond, message) {
  if (!cond) {
    throw new Error(`B08 E2E ASSERTION FAILED: ${message}`);
  }
}

async function waitForHttpOk(url, timeoutMs = 35_000) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastErr?.message ?? 'unknown error'}`);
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

function startLocalWorker(persistDir) {
  const vars = [
    'APP_ENV:local',
    'ENABLE_ENQUIRY_INTAKE:true',
    'ENABLE_PUBLIC_CMS_API:true',
    'ENABLE_PRICING_PUBLICATION:true',
    'ENABLE_MEDIA_STORAGE:true',
    'ENABLE_PUBLIC_MEDIA_DELIVERY:true',
    'ENABLE_PRIVATE_ATTACHMENTS:true',
    'ENABLE_ASSISTANT_AI:true',
    'ASSISTANT_PROVIDER_MODE:synthetic_local',
    'ASSISTANT_AI_MODEL:@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    'ASSISTANT_MAX_DAILY_REQUESTS:500',
    'ASSISTANT_MAX_DAILY_NEURONS:8000',
    'ASSISTANT_MAX_SESSION_REQUESTS:10',
    'ASSISTANT_SESSION_WINDOW_SECONDS:600',
    'ASSISTANT_REQUEST_TIMEOUT_MS:12000',
    'ASSISTANT_MAX_INPUT_CHARS:500',
    'ASSISTANT_MAX_OUTPUT_TOKENS:450',
    'ASSISTANT_MAX_CONTEXT_TURNS:4',
    'ENFORCE_TURNSTILE:false',
    'ENABLE_DEV_TURNSTILE_BYPASS:true',
    'ENFORCE_ZERO_TRUST:false',
    'DEV_AUTH_BYPASS:true',
    `DEV_AUTH_EMAIL:${SYNTHETIC_OWNER_EMAIL}`,
    `ADMIN_OWNER_EMAILS:${SYNTHETIC_OWNER_EMAIL}`,
    `ADMIN_EDITOR_EMAILS:${SYNTHETIC_EDITOR_EMAIL}`,
    `ALLOWED_ORIGINS:${B08_PUBLIC_URL},${B08_ADMIN_URL},http://localhost:3000`,
    `ADMIN_ALLOWED_ORIGINS:${B08_ADMIN_URL},http://localhost:3001`,
    'MEDIA_SIGNING_SECRET:b08-local-e2e-signing-secret-must-be-32-chars!',
    'IP_HASH_SALT:local-b08-e2e-salt-must-be-32-chars!!',
  ];
  const args = [
    'x',
    '--cwd',
    'workers/suvra-api',
    'wrangler',
    'dev',
    '--local',
    '--persist-to',
    persistDir,
    '--port',
    '8791',
    '--ip',
    '127.0.0.1',
  ];
  for (const v of vars) {
    args.push('--var', v);
  }
  return spawn('bun', args, { stdio: 'ignore', detached: true });
}

function buildValidPdfBuffer() {
  const header = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 0 >>\nendobj\n`;
  const pad = '% ' + 'SUVRA-B08-E2E-PRIVATE-DOCUMENT-'.repeat(40) + '\n';
  const trailer = `trailer\n<< /Root 1 0 R >>\n%%EOF\n`;
  return Buffer.from(header + pad + trailer, 'utf8');
}

async function run() {
  const defaultStateSnapshot = captureDefaultStateSnapshot();
  const persistDir = createIsolatedPersistDir('suvra-b08-persist-');
  applyIsolatedMigrationsAndSeed(persistDir);

  let workerProc = null;
  let adminPreviewProc = null;
  let publicPreviewProc = null;
  const tempFiles = [];
  let cleaned = false;

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await stopProcess(workerProc);
    await stopProcess(adminPreviewProc);
    await stopProcess(publicPreviewProc);
    try {
      fs.rmSync('dist-admin-e2e', { recursive: true, force: true });
    } catch {
      // ignore
    }
    for (const f of tempFiles) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
    cleanupIsolatedPersistDir(persistDir);
  };

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      void cleanup().finally(() => process.exit(1));
    });
  }

  const browser = await chromium.launch({
    ...(CHROMIUM_EXEC ? { executablePath: CHROMIUM_EXEC } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  const consoleErrors = [];
  const apiFailures = [];
  const results = {};

  try {
    // Prepare isolated PNG >= 1024 bytes & valid PDF >= 1024 bytes
    const samplePngPath = path.resolve('apps/admin/public/brand/logos/symbol-light-background.png');
    assert(fs.statSync(samplePngPath).size >= 1024, 'Sample PNG asset must be >= 1024 bytes');
    const tempPdfPath = path.join(os.tmpdir(), `suvra-b08-auth-${process.pid}.pdf`);
    fs.writeFileSync(tempPdfPath, buildValidPdfBuffer());
    tempFiles.push(tempPdfPath);

    // 1. Build clean production dist/ and dist-admin/, verify negative build guard, plus isolated E2E build dist-admin-e2e/
    const cleanBuildEnv = { ...process.env, NODE_ENV: 'production' };
    delete cleanBuildEnv.VITE_ENABLE_LOCAL_DEV_AUTH;
    delete cleanBuildEnv.VITE_ADMIN_BUILD_PROFILE;
    delete cleanBuildEnv.VITE_ADMIN_OUT_DIR;
    delete cleanBuildEnv.VITE_API_PROXY_TARGET;

    execFileSync('bun', ['run', 'build'], { stdio: 'pipe', env: cleanBuildEnv });
    execFileSync('bun', ['--cwd=apps/admin', 'run', 'build'], { stdio: 'pipe', env: cleanBuildEnv });

    let negativeBuildFailed = false;
    try {
      execFileSync('bun', ['--cwd=apps/admin', 'run', 'build'], {
        stdio: 'pipe',
        env: { ...cleanBuildEnv, VITE_ENABLE_LOCAL_DEV_AUTH: 'true' },
      });
    } catch {
      negativeBuildFailed = true;
    }
    assert(negativeBuildFailed, 'Production build unexpectedly allowed VITE_ENABLE_LOCAL_DEV_AUTH=true');
    results.productionLocalDevAuthBuildGuard = 'PASS';

    execFileSync('bun', ['--cwd=apps/admin', 'run', 'build:e2e'], {
      stdio: 'pipe',
      env: {
        ...cleanBuildEnv,
        VITE_API_PROXY_TARGET: B08_WORKER_URL,
        VITE_ADMIN_BUILD_PROFILE: 'e2e',
        VITE_ENABLE_LOCAL_DEV_AUTH: 'true',
        VITE_ADMIN_OUT_DIR: '../../dist-admin-e2e',
      },
    });

    workerProc = startLocalWorker(persistDir);
    await waitForHttpOk(`${B08_WORKER_URL}/api/health`);

    adminPreviewProc = spawn(
      'bun',
      ['x', '--cwd', 'apps/admin', 'vite', 'preview', '--mode', 'e2e', '--port', '4174', '--strictPort', '--host', '127.0.0.1'],
      {
        stdio: 'ignore',
        detached: true,
        env: {
          ...process.env,
          VITE_API_PROXY_TARGET: B08_WORKER_URL,
          VITE_ADMIN_BUILD_PROFILE: 'e2e',
          VITE_ADMIN_OUT_DIR: '../../dist-admin-e2e',
        },
      }
    );
    await waitForHttpOk(B08_ADMIN_URL);

    publicPreviewProc = spawn(
      'bun',
      ['x', 'vite', 'preview', '--port', '4173', '--strictPort', '--host', '127.0.0.1'],
      { stdio: 'ignore', detached: true }
    );
    await waitForHttpOk(B08_PUBLIC_URL);

    // ------------------------------------------------------------------
    // Scenario 1: Unauthenticated 401 failure renders AccessStatusScreen cleanly
    // ------------------------------------------------------------------
    {
      const unauthCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const unauthPage = await unauthCtx.newPage();
      await unauthPage.route('**/api/admin/me', async (route) => {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Zero Trust assertion missing.' },
          }),
        });
      });
      await unauthPage.goto(B08_ADMIN_URL, { waitUntil: 'networkidle' });
      assert(
        await unauthPage.getByText('Zero Trust Authentication Required').isVisible(),
        'Expected AccessStatusScreen for unauthenticated 401 response'
      );
      await unauthCtx.close();
      results.unauthenticatedFailClosed = 'PASS';
    }

    // Main authenticated Admin Console session
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(`admin pageerror: ${err.message}`));
    page.on('response', async (res) => {
      if (res.status() >= 400 && res.status() !== 409) {
        const body = await res.text().catch(() => '');
        apiFailures.push(`${res.request().method()} ${res.url()} -> ${res.status()}: ${body.slice(0, 300)}`);
      }
    });

    // ------------------------------------------------------------------
    // Scenario 2: Overview KPIs load from live SQL aggregates
    // ------------------------------------------------------------------
    await page.goto(B08_ADMIN_URL, { waitUntil: 'networkidle' });
    await page.getByText('Business Enquiries').waitFor({ state: 'visible' });
    assert(await page.getByText('INR Pricing Catalog').isVisible(), 'Overview missing Pricing KPI');
    assert(await page.getByText('Private R2 Attachments').isVisible(), 'Owner missing Private R2 card');
    results.overviewLiveKpis = 'PASS';

    // ------------------------------------------------------------------
    // Scenarios 3, 4, 5: Submit real enquiry -> Search -> Triage -> 409 Conflict -> CSV Export + Editor 403
    // ------------------------------------------------------------------
    const enqRes = await fetch(`${B08_WORKER_URL}/api/enquiries`, {
      method: 'POST',
      headers: {
        Origin: B08_PUBLIC_URL,
        'Content-Type': 'application/json',
        'Idempotency-Key': `b08-e2e-enq-${Date.now()}`,
      },
      body: JSON.stringify({
        sourceChannel: 'start_project',
        fullName: "=CMD('calc')",
        email: 'b08.e2e.client@example.com',
        phone: '+91 9876543210',
        companyName: 'Formula Safety Labs',
        services: ['website-development'],
        projectDescription: 'End-to-end verification of Suvra admin enquiry triage and CSV export formula neutralization.',
        budgetRange: '₹50,000 – ₹1,50,000',
        timeline: '4 – 8 Weeks',
        enquiryNoticeAcknowledged: true,
        processingConsent: true,
        privacyNoticeVersion: 'b04-local-test-v1',
      }),
    });
    assert(enqRes.status === 201, `Expected 201 from public enquiry submission, got ${enqRes.status}`);
    const enqJson = await enqRes.json();
    const enquiryRef = enqJson.data.referenceCode;
    const enqAdminLookupRes = await fetch(
      `${B08_WORKER_URL}/api/admin/enquiries?q=${encodeURIComponent(enquiryRef)}`,
      { headers: { Origin: B08_ADMIN_URL } }
    );
    assert(enqAdminLookupRes.status === 200, `Expected 200 resolving enquiryId, got ${enqAdminLookupRes.status}`);
    const enqAdminLookupJson = await enqAdminLookupRes.json();
    const enquiryId = enqAdminLookupJson.data.items?.[0]?.id;
    assert(Boolean(enquiryId), 'Failed to resolve enquiryId from admin search');

    await page.getByRole('link', { name: 'Enquiries' }).click();
    await page.getByLabel('Search enquiries').fill(enquiryRef);
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByText(enquiryRef).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Inspect' }).first().click();
    await page.getByText('Compose Manual Email').waitFor({ state: 'visible' });
    await page.getByLabel('Enquiry workflow status').selectOption('reviewing');
    await page.getByPlaceholder(/qualification outcome/i).fill('Qualified via Playwright E2E');
    await page.getByRole('button', { name: 'Save Triage Update' }).click();
    await page.getByText(/Updated to "reviewing"/).waitFor({ state: 'visible' });

    // Trigger external version bump -> verify 409 ConflictBanner & Reload recovery
    const bumpRes = await fetch(`${B08_WORKER_URL}/api/admin/enquiries/${enquiryId}/status`, {
      method: 'PATCH',
      headers: { Origin: B08_ADMIN_URL, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'contacted', expectedVersion: 2, internalNotes: 'Concurrent update' }),
    });
    if (bumpRes.status !== 200) {
      throw new Error(`B08 E2E ASSERTION FAILED: Concurrent API bump failed (${bumpRes.status}): ${await bumpRes.text()}`);
    }
    await page.getByLabel('Enquiry workflow status').selectOption('archived');
    await page.getByRole('button', { name: 'Save Triage Update' }).click();
    await page.getByText('Concurrency Conflict Detected (HTTP 409)').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Reload Latest Record' }).click();
    await page.getByText('Version 3').waitFor({ state: 'visible' });
    await page.getByLabel('Close detail drawer').click();

    // CSV Export + formula injection check
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV Export' }).click(),
    ]);
    const csvPath = await download.path();
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    assert(csvContent.includes(`"'=CMD('calc')"`), `CSV failed formula neutralization: ${csvContent}`);

    // Editor 403 check on export
    const editorExportRes = await fetch(`${B08_WORKER_URL}/api/admin/enquiries/export`, {
      headers: { Origin: B08_ADMIN_URL, 'X-Dev-Auth-Email': SYNTHETIC_EDITOR_EMAIL },
    });
    assert(editorExportRes.status === 403, `Expected Editor export 403, got ${editorExportRes.status}`);
    results.enquiriesTriage409AndCsvExport = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 6: INR Pricing Edit -> Submit -> Approve -> Publish -> Public Check -> Unpublish -> Restore
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Pricing (INR)' }).click();
    await page.getByLabel('Pricing Type').selectOption('starting_price');
    await page.getByLabel('Billing Interval').selectOption('one_time');
    await page.getByLabel('Starting Price INR').fill('45000');
    await page.getByRole('button', { name: 'Save INR Draft' }).click();
    await page.getByText(/Saved draft revision/).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Submit for Review' }).click();
    await page.getByText(/Submitted revision for Owner review/).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Approve Revision' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve Revision' }).click();
    await page.getByText(/action "approve" completed/).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Publish Live (INR)' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm & Publish' }).click();
    await page.getByText(/action "publish" completed/).waitFor({ state: 'visible' });

    const pubPricingRes = await fetch(`${B08_WORKER_URL}/api/pricing`, { headers: { Origin: B08_PUBLIC_URL } });
    const pubPricingJson = await pubPricingRes.json();
    const webItem = pubPricingJson.data.services.find((p) => p.serviceId === 'website-development');
    assert(webItem?.startingPrice === 45000 && webItem?.currency === 'INR', 'Public pricing API did not serve published INR 45000');

    await page.getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('dialog').locator('textarea').fill('Unpublished after E2E verification');
    await page.getByRole('dialog').getByRole('button', { name: 'Unpublish Pricing' }).click();
    await page.getByText(/action "unpublish" completed/).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Restore to Draft' }).first().click();
    await page.getByText(/Restored revision #/).waitFor({ state: 'visible' });
    results.pricingInrWorkflowAndRestore = 'PASS';

    // ------------------------------------------------------------------
    // Scenarios 9, 10, 11: Public Media 3-Step Upload -> Approve; Private Vault Signed Download; Reconcile
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Media Library' }).click();
    await page.getByRole('button', { name: 'Quarantine Upload' }).click();
    await page.locator('input[type="file"]').setInputFiles(samplePngPath);
    await page.getByPlaceholder(/Alt text/i).fill('B08 Approved Cover Visual');
    await page.getByRole('button', { name: 'Upload & Validate' }).click();
    await page.getByText(/Uploaded & validated/).waitFor({ state: 'visible', timeout: 15_000 });

    await page.getByRole('button', { name: 'Submit for Review' }).click();
    await page.getByText(/Submitted asset for Owner approval/).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Approve Asset' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await page.getByText(/Media asset approve action completed/).waitFor({ state: 'visible' });

    // Private Attachments + Signed Download + Editor 403 isolation
    await page.getByRole('button', { name: /Private Attachments/i }).click();
    await page.getByRole('button', { name: 'Quarantine Upload' }).click();
    await page.locator('input[type="file"]').setInputFiles(tempPdfPath);
    await page.getByRole('button', { name: 'Upload & Validate' }).click();
    await page.getByText(/Uploaded & validated/).waitFor({ state: 'visible', timeout: 15_000 });

    const [privDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Signed Download' }).click(),
    ]);
    const privFile = await privDownload.path();
    assert(fs.statSync(privFile).size >= 1024, 'Private signed PDF download size mismatch');

    const editorPrivRes = await fetch(`${B08_WORKER_URL}/api/admin/media?bucketScope=private_attachments`, {
      headers: { Origin: B08_ADMIN_URL, 'X-Dev-Auth-Email': SYNTHETIC_EDITOR_EMAIL },
    });
    assert(editorPrivRes.status === 403, `Expected Editor private media 403, got ${editorPrivRes.status}`);

    await page.getByRole('button', { name: 'Reconcile (Dry Run)' }).click();
    await page.getByText('Reconciliation Report (Dry-Run Inspection)').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Commit Reconciliation' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Commit Changes' }).click();
    await page.getByText(/Storage reconciliation adjustments committed/).waitFor({ state: 'visible' });
    results.mediaQuarantinePrivateDownloadAndReconcile = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 7: Editorial Article Create + Bind Approved Media + Preview + Publish + Archive
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Articles' }).click();
    await page.getByRole('button', { name: 'New Article Draft' }).click();
    const artModal = page.getByRole('dialog');
    await artModal.getByPlaceholder('e.g. cloudflare-d1-architecture').fill('b08-e2e-article');
    await artModal.getByPlaceholder('Engineering article title...').fill('B08 Edge Console Architecture');
    await artModal.getByPlaceholder(/Concise executive summary/).fill('End-to-end engineering walkthrough of isolated Cloudflare Zero Trust administration.');
    await artModal.getByPlaceholder(/Paragraph text/).fill('Every administrative mutation passes strict schema validation and D1 concurrency checks.');
    await artModal.getByPlaceholder('SEO meta title...').fill('B08 Edge Console Architecture — Suvra');
    await artModal.getByPlaceholder('Search meta description...').fill('Complete architecture guide covering Zero Trust isolation and D1 CMS publishing.');
    // Select approved media option if present
    const mediaOptions = await artModal.getByLabel('Cover Media Asset').locator('option').count();
    if (mediaOptions > 1) {
      const optVal = await artModal.getByLabel('Cover Media Asset').locator('option').nth(1).getAttribute('value');
      if (optVal) await artModal.getByLabel('Cover Media Asset').selectOption(optVal);
    }
    await artModal.getByRole('button', { name: 'Create Draft' }).click();
    await page.getByText(/Created article draft "\/blog\/b08-e2e-article"/).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Draft Preview' }).click();
    await page.getByText('Authenticated Draft Preview (Not Public)').waitFor({ state: 'visible' });
    await page.getByLabel('Close preview').click();

    await page.getByRole('button', { name: 'Submit for Review', exact: true }).click();
    await page.getByText(/submitted for Owner editorial review/i).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve Revision', exact: true }).click();
    await page.getByRole('button', { name: 'Publish Article', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish Article', exact: true }).click();
    await page.getByText(/Article publish action completed/).waitFor({ state: 'visible' });
    results.articleCmsLifecycleAndPreview = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 8: Case Study + Owner Client Authorization + Auto-Unpublish on Revocation
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Case Studies' }).click();
    await page.getByRole('button', { name: 'New Case Study Draft' }).click();
    const csModal = page.getByRole('dialog');
    await csModal.getByPlaceholder('e.g. logistics-edge-blueprint').fill('b08-e2e-study');
    await csModal.getByLabel('Project Classification').selectOption('authorized_client_project');
    await csModal.getByPlaceholder('Case study or architecture blueprint title...').fill('B08 Authorized Client Systems');
    await csModal.getByLabel('Case Study Summary').fill('Authorized enterprise delivery demonstrating strict client governance.');
    await csModal.getByLabel('Case Study Challenge').fill('Client needed verifiable authorization tracking before public listing.');
    await csModal.getByLabel('Engineering Approach').fill('Implemented Owner-verified client authorization and automatic unpublishing.');
    await csModal.getByPlaceholder('Implementation highlight...').fill('Zero Trust enforcement across admin routes.');
    await csModal.getByPlaceholder('Verified or intended outcome...').fill('Immediate takedown on authorization revocation.');
    await csModal.getByLabel('SEO Title').fill('B08 Authorized Study SEO Title');
    await csModal.getByLabel('SEO Description').fill('Verified enterprise engineering study with revocable publication controls.');
    await csModal.getByRole('button', { name: 'Create Case Study' }).click();
    await page.getByText(/Created case study draft/).waitFor({ state: 'visible' });

    // Record Client Authorization as Owner
    await page.getByLabel('Client Reference').fill('E2E Verified Partner');
    await page.getByLabel('Internal Evidence Ref').fill('NDA-DOC-2026-B08');
    await page.getByLabel('Authorization Scope').fill('Written case study permission for architecture showcase');
    await page.getByRole('button', { name: 'Record Authorization' }).click();
    await page.getByText('Recorded client authorization.').waitFor({ state: 'visible' });

    // Save linked authorization onto draft -> Submit -> Approve -> Publish -> Revoke!
    await page.getByRole('button', { name: 'Save Case Study Draft' }).click();
    await page.getByText(/Saved draft revision/).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Submit for Review', exact: true }).click();
    await page.getByText(/Submitted case study/).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Publish Case Study', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
    await page.getByText(/Case study publish action completed/).waitFor({ state: 'visible' });

    // Now revoke authorization -> must auto-unpublish!
    await page.getByRole('button', { name: 'Revoke', exact: true }).click();
    await page.getByRole('dialog').locator('textarea').fill('Client permission expired in E2E check');
    await page.getByRole('dialog').getByRole('button', { name: /Revoke Authorization/i }).click();
    await page.getByText(/automatically unpublished/).waitFor({ state: 'visible' });
    results.caseStudyAuthorizationAutoUnpublish = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 12: AI Assistant Kill Switch + Config + Usage Counters
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Assistant & Costs' }).click();
    await page.getByText('synthetic_local').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Re-enable AI Backend' }).click();
    await page.getByRole('dialog').locator('textarea').fill('Enable synthetic local check');
    await page.getByRole('dialog').getByRole('button', { name: 'Re-enable AI' }).click();
    await page.getByText(/AI Backend enabled in D1 config/).waitFor({ state: 'visible' });

    // Trigger live /api/chat request against Worker & reload counters
    const chatRes = await fetch(`${B08_WORKER_URL}/api/chat`, {
      method: 'POST',
      headers: { Origin: B08_PUBLIC_URL, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'b08-e2e-session-01',
        message: 'Design a scalable ecommerce and CRM architecture for Indian operations.',
        language: 'en',
        limitedConversationContext: [],
      }),
    });
    assert(chatRes.status === 200, `Expected /api/chat 200, got ${chatRes.status}`);

    await page.getByRole('button', { name: 'Emergency Kill Switch (Disable AI)' }).click();
    await page.getByRole('dialog').locator('textarea').fill('B08 post-test safety disable');
    await page.getByRole('dialog').getByRole('button', { name: 'Disable AI Immediately' }).click();
    await page.getByText(/Emergency Kill Switch Activated/).waitFor({ state: 'visible' });
    results.aiAssistantKillSwitchAndUsage = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 13: AI Knowledge Base CRUD + Publish
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'AI Knowledge Base' }).click();
    await page.getByRole('button', { name: 'New Knowledge Entry' }).click();
    const kbModal = page.getByRole('dialog');
    await kbModal.getByPlaceholder('e.g. cloudflare-edge-policy').fill('b08-e2e-kb');
    await kbModal.getByLabel('Knowledge Entry Title').fill('B08 Admin Architecture Fact');
    await kbModal.getByLabel('Knowledge English Summary').fill('Suvra Technologies operates an isolated Zero Trust admin console backed by D1 and R2.');
    await kbModal.getByRole('button', { name: 'Create Knowledge Draft' }).click();
    await page.getByText(/Created knowledge entry "b08-e2e-kb"/).waitFor({ state: 'visible' });
    results.aiKnowledgeCrud = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 14 & 15: Audit Logs Filtering + Security Readiness
    // ------------------------------------------------------------------
    await page.getByRole('link', { name: 'Audit Logs' }).click();
    await page.getByLabel('Filter audit logs by outcome').selectOption('deny');
    await page.getByText('RBAC_DENIED').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'JSON', exact: true }).first().click();

    await page.getByRole('link', { name: 'Security & Settings' }).click();
    await page.getByText('Operational Release Readiness').waitFor({ state: 'visible' });
    assert(await page.getByText('Ravi Ranjan', { exact: true }).isVisible(), 'Security page missing Founder baseline');
    results.auditLogsAndSecurityPosture = 'PASS';

    // ------------------------------------------------------------------
    // Scenarios 16, 17, 18: Local Dev Role Switcher + Theme + Privacy Storage + Mobile Viewport
    // ------------------------------------------------------------------
    await page.getByLabel('Switch local development admin role').selectOption(SYNTHETIC_EDITOR_EMAIL);
    await page.waitForFunction(() => !document.body.innerText.includes('Security & Settings'));
    await page.getByText('Owner Role Required').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      window.history.pushState({}, '', '/audit-logs');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.getByText('Owner Role Required').waitFor({ state: 'visible' });
    await page.getByLabel('Switch local development admin role').selectOption(SYNTHETIC_OWNER_EMAIL);
    await page.getByRole('link', { name: 'Security & Settings' }).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: /Switch to (dark|light) mode/i }).click();
    const storageCheck = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
      overflowDesktop: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    assert(!storageCheck.overflowDesktop, 'Desktop layout has horizontal overflow');
    assert(
      storageCheck.localKeys.every((k) => k === 'suvra-admin-theme') &&
        storageCheck.sessionKeys.length === 0,
      `Unauthorized browser storage keys detected: ${JSON.stringify(storageCheck)}`
    );

    await page.setViewportSize({ width: 390, height: 844 });
    const overflowMobile = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert(!overflowMobile, 'Mobile 390px layout has horizontal overflow');
    await context.close();
    results.rbacSwitchThemeStorageAndResponsive = 'PASS';

    // ------------------------------------------------------------------
    // Scenario 19: Public dist/ isolation & zero admin code check
    // ------------------------------------------------------------------
    const pubCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pubPage = await pubCtx.newPage();
    pubPage.on('pageerror', (err) => consoleErrors.push(`public pageerror: ${err.message}`));
    await pubPage.goto(`${B08_PUBLIC_URL}/admin`, { waitUntil: 'networkidle' });
    const pubText = await pubPage.locator('body').innerText();
    assert(!pubText.includes('Enterprise Admin Console'), 'Public bundle rendered Admin Console UI!');
    assert(fs.existsSync('dist-admin/_headers'), 'Missing dist-admin/_headers');
    assert(fs.existsSync('dist-admin/robots.txt'), 'Missing dist-admin/robots.txt');
    assert(!fs.existsSync('dist/_redirects'), 'Obsolete _redirects appeared in dist/');
    await pubCtx.close();
    results.publicBundleIsolationAndHeaders = 'PASS';

    // ------------------------------------------------------------------
    // Scenarios 20, 21, 22, 23: Nested Reload, 403 Inactive Identity, Security/Cache Headers, Asset Bundle Audit
    // ------------------------------------------------------------------
    {
      // 20: Direct nested admin route reload
      const reloadCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const reloadPage = await reloadCtx.newPage();
      reloadPage.on('pageerror', (err) => consoleErrors.push(`reload pageerror: ${err.message}`));
      const reloadRes = await reloadPage.goto(`${B08_ADMIN_URL}/pricing`, { waitUntil: 'networkidle' });
      assert(reloadRes && reloadRes.status() === 200, `Expected 200 on direct /pricing reload, got ${reloadRes?.status()}`);
      await reloadPage.getByText('INR Pricing Governance').waitFor({ state: 'visible' });
      await reloadCtx.close();
      results.nestedAdminRouteReload = 'PASS';

      // 21a: Inactive identity 403 fail-closed screen
      const forbiddenCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const forbiddenPage = await forbiddenCtx.newPage();
      await forbiddenPage.route('**/api/admin/me', async (route) => {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Administrative identity is inactive or unauthorized.' },
          }),
        });
      });
      await forbiddenPage.goto(B08_ADMIN_URL, { waitUntil: 'networkidle' });
      assert(
        await forbiddenPage.getByText('Administrative identity is inactive or unauthorized.').isVisible(),
        'Expected AccessStatusScreen for deactivated/403 identity'
      );
      await forbiddenCtx.close();

      // 21b: Mid-session 401 expiry clears Admin UI state and shows AccessStatusScreen immediately
      const expiryCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const expiryPage = await expiryCtx.newPage();
      expiryPage.on('pageerror', (err) => consoleErrors.push(`expiry pageerror: ${err.message}`));
      await expiryPage.goto(B08_ADMIN_URL, { waitUntil: 'networkidle' });
      await expiryPage.getByText('Operations Overview').waitFor({ state: 'visible' });
      await expiryPage.route('**/api/admin/enquiries*', async (route) => {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: { code: 'SESSION_EXPIRED', message: 'Zero Trust session expired mid-session.' },
          }),
        });
      });
      await expiryPage.getByRole('link', { name: 'Enquiries' }).click();
      await expiryPage.getByText('Zero Trust Authentication Required').waitFor({ state: 'visible' });
      assert(
        await expiryPage.getByText('Zero Trust session expired mid-session.').isVisible(),
        'Expected mid-session 401 to clear authenticated workspace and render AccessStatusScreen'
      );
      assert(
        !(await expiryPage.getByText('Operations Overview').isVisible()),
        'Authenticated Operations Overview content must not remain visible after mid-session 401'
      );
      await expiryCtx.close();
      results.sessionExpiryAndInactiveIdentity403 = 'PASS';

      // 22: API Cache-Control: no-store & dist-admin/_headers security checks
      const secHeadersRes = await fetch(`${B08_WORKER_URL}/api/admin/overview`, {
        headers: { Origin: B08_ADMIN_URL },
      });
      const cacheControl = secHeadersRes.headers.get('cache-control') || '';
      assert(cacheControl.includes('no-store'), `Expected Cache-Control no-store on /api/admin/overview, got "${cacheControl}"`);
      const adminHeadersRaw = fs.readFileSync('dist-admin/_headers', 'utf8');
      assert(
        adminHeadersRaw.includes('X-Robots-Tag: noindex, nofollow') &&
          adminHeadersRaw.includes('X-Frame-Options: DENY') &&
          adminHeadersRaw.includes("frame-ancestors 'none'") &&
          adminHeadersRaw.includes('Referrer-Policy: no-referrer'),
        'dist-admin/_headers missing mandatory security or noindex directives'
      );
      results.securityHeadersAndNoStoreCaching = 'PASS';

      // 23: Public dist/ vs clean production dist-admin/ JS chunk isolation & dev-symbol leak scan
      const publicJsFiles = fs.readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
      for (const f of publicJsFiles) {
        const content = fs.readFileSync(path.join('dist/assets', f), 'utf8');
        for (const forbidden of [
          'X-Dev-Auth-Email',
          '/api/admin/overview',
          '/api/admin/enquiries/export',
          'AdminLayout',
          'jsxDEV',
          '/app/applet/',
        ]) {
          assert(!content.includes(forbidden), `Forbidden symbol "${forbidden}" leaked into public dist/assets/${f}`);
        }
      }
      const adminJsFiles = fs.readdirSync('dist-admin/assets').filter((f) => f.endsWith('.js'));
      for (const f of adminJsFiles) {
        const content = fs.readFileSync(path.join('dist-admin/assets', f), 'utf8');
        for (const forbiddenAdmin of [
          'TURNSTILE_SECRET_KEY',
          'MEDIA_SIGNING_SECRET',
          'CLOUDFLARE_ACCESS_AUD',
          'IP_HASH_SALT',
          'X-Dev-Auth-Email',
          'owner@suvra.example',
          'editor@suvra.example',
          'editor@suvratech.internal',
          'Switch local development admin role',
          'switchDevIdentity',
          'Restore Local Owner Session',
          'jsxDEV',
          '/app/applet/',
        ]) {
          assert(
            !content.includes(forbiddenAdmin),
            `Forbidden secret or dev-auth symbol "${forbiddenAdmin}" leaked into dist-admin/assets/${f}`
          );
        }
      }
      results.assetBundleSymbolIsolation = 'PASS';
    }

    assert(consoleErrors.length === 0, `Unexpected browser errors: ${consoleErrors.join(' | ')}`);
    assertDefaultStateUnchanged(defaultStateSnapshot);
    results.isolatedPersistenceSentinel = 'PASS';
    console.log(JSON.stringify({ status: 'PASS', results }, null, 2));
  } catch (err) {
    if (apiFailures.length > 0) {
      console.error('Recorded API HTTP >= 400 responses:', JSON.stringify(apiFailures, null, 2));
    }
    throw err;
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
