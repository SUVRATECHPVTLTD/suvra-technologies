import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const playwrightPath = fs.existsSync('/usr/local/share/bun-global/node_modules/playwright-core')
  ? '/usr/local/share/bun-global/node_modules/playwright-core'
  : 'playwright-core';
const { chromium } = require(playwrightPath);

const DEFAULT_FRONTEND_URL = process.env.DEFAULT_FRONTEND_URL || 'http://localhost:3000';
const B06_FRONTEND_URL = 'http://127.0.0.1:4174';
const B06_WORKER_URL = 'http://127.0.0.1:8788';
const B06_DIST_DIR = 'dist-b06-e2e';

const CHROMIUM_EXEC =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell')
    ? '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
    : undefined);

function assert(cond, message) {
  if (!cond) {
    throw new Error(`B06 E2E ASSERTION FAILED: ${message}`);
  }
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createDecodablePngBuffer(width = 1200, height = 675) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Fill a subtle gradient so deflate stays compact while painting cleanly in Chromium
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    const blue = Math.min(255, 160 + Math.floor((y / height) * 75));
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = 15;
      raw[px + 1] = 45;
      raw[px + 2] = blue;
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createMinimalPdfBuffer() {
  return Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
    'ascii'
  );
}

function queryLocalD1(sql) {
  const raw = execFileSync(
    'bun',
    [
      'x',
      '--cwd',
      'workers/suvra-api',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      '--command',
      sql,
    ],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(raw);
  return parsed?.[0]?.results ?? [];
}

function cleanupSyntheticB06Rows() {
  try {
    queryLocalD1(`
      UPDATE cms_articles SET status = 'draft', published_revision_id = NULL, current_revision_id = NULL
      WHERE slug LIKE 'b06-e2e-%';
      DELETE FROM cms_article_revisions
      WHERE article_id IN (SELECT id FROM cms_articles WHERE slug LIKE 'b06-e2e-%');
      DELETE FROM cms_articles WHERE slug LIKE 'b06-e2e-%';

      UPDATE cms_case_studies SET status = 'draft', published_revision_id = NULL, current_revision_id = NULL
      WHERE slug LIKE 'b06-e2e-%';
      DELETE FROM cms_case_study_revisions
      WHERE case_study_id IN (SELECT id FROM cms_case_studies WHERE slug LIKE 'b06-e2e-%');
      DELETE FROM cms_case_studies WHERE slug LIKE 'b06-e2e-%';

      DELETE FROM media_upload_sessions
      WHERE created_by_actor LIKE '%@suvra.example'
         OR media_asset_id IN (SELECT id FROM media_assets WHERE original_filename_sanitized LIKE 'b06-e2e-%');
      DELETE FROM media_assets
      WHERE created_by_actor LIKE '%@suvra.example' OR original_filename_sanitized LIKE 'b06-e2e-%';
      UPDATE storage_usage_counters
      SET active_object_count = 0, active_bytes = 0, reserved_bytes = 0, pending_session_count = 0;
      DELETE FROM audit_logs WHERE actor_email_masked LIKE '%@suvra.example';
    `);
    execFileSync('bun', ['--cwd=workers/suvra-api', 'run', 'db:seed:local'], {
      stdio: 'pipe',
    });
  } catch (err) {
    console.error('Warning during B06 D1 cleanup:', err);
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
  const res = await fetch(`${B06_WORKER_URL}${path}`, {
    method,
    headers: {
      Origin: B06_FRONTEND_URL,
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
  if (!proc || proc.killed) return;
  proc.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!proc.killed) {
        proc.kill('SIGKILL');
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function startLocalWorker(flags) {
  const vars = [
    'APP_ENV:local',
    `ENABLE_PUBLIC_CMS_API:${flags.enablePublicCmsApi}`,
    `ENABLE_MEDIA_STORAGE:${flags.enableMediaStorage}`,
    `ENABLE_PUBLIC_MEDIA_DELIVERY:${flags.enablePublicMediaDelivery}`,
    `ENABLE_PRIVATE_ATTACHMENTS:${flags.enablePrivateAttachments}`,
    'MEDIA_SCREENING_MODE:synthetic_local',
    'MEDIA_STORAGE_TIER_POLICY:standard_only',
    'MEDIA_SIGNING_SECRET:local-b06-e2e-signing-secret-must-be-at-least-32-chars!!',
    'DEV_AUTH_BYPASS:true',
    'DEV_AUTH_EMAIL:owner@suvra.example',
    'ADMIN_OWNER_EMAILS:owner@suvra.example',
    `ALLOWED_ORIGINS:${B06_FRONTEND_URL},http://localhost:3000`,
    `ADMIN_ALLOWED_ORIGINS:${B06_FRONTEND_URL},http://localhost:3000`,
    'IP_HASH_SALT:local-b06-e2e-salt-must-be-32-chars!!',
  ];
  const args = ['x', '--cwd', 'workers/suvra-api', 'wrangler', 'dev', '--local', '--port', '8788', '--ip', '127.0.0.1'];
  for (const v of vars) {
    args.push('--var', v);
  }
  return spawn('bun', args, { stdio: 'pipe' });
}

async function run() {
  cleanupSyntheticB06Rows();

  let workerProc = null;
  let b06PreviewProc = null;
  let defaultPreviewProc = null;
  const browser = await chromium.launch({
    ...(CHROMIUM_EXEC ? { executablePath: CHROMIUM_EXEC } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const consoleErrors = [];
  const results = {};

  try {
    // 1. Default static flags mode (VITE_ENABLE_MEDIA_API=false): zero /api/media calls
    let defaultUrl = DEFAULT_FRONTEND_URL;
    if (!(await isReachable(defaultUrl))) {
      execFileSync('bun', ['run', 'build'], { stdio: 'pipe' });
      defaultUrl = 'http://127.0.0.1:4172';
      defaultPreviewProc = spawn(
        'bun',
        ['x', 'vite', 'preview', '--port', '4172', '--strictPort', '--host', '127.0.0.1'],
        { stdio: 'pipe' }
      );
      await waitForHttpOk(defaultUrl);
    }

    const defaultContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const defaultPage = await defaultContext.newPage();
    const defaultMediaOrCmsCalls = [];
    defaultPage.on('request', (req) => {
      const url = req.url();
      if (url.includes('/api/media') || url.includes('/api/articles') || url.includes('/api/case-studies')) {
        defaultMediaOrCmsCalls.push(url);
      }
    });
    defaultPage.on('pageerror', (err) => consoleErrors.push(`default pageerror: ${err.message}`));

    await defaultPage.goto(`${defaultUrl}/blog`, { waitUntil: 'networkidle' });
    assert((await defaultPage.locator('a[href^="/blog/"]').count()) === 4, 'Default /blog expected 4 articles');
    await defaultPage.goto(`${defaultUrl}/portfolio`, { waitUntil: 'networkidle' });
    assert((await defaultPage.locator('a[href^="/case-studies/"]').count()) === 4, 'Default /portfolio expected 4 blueprints');
    assert(
      defaultMediaOrCmsCalls.length === 0,
      `Default static mode must emit zero /api/media or CMS calls, saw: ${defaultMediaOrCmsCalls.join(', ')}`
    );
    await defaultContext.close();
    results.defaultDisabledMediaMode = 'PASS';

    // 2. Verify /api/media/:assetId returns 503 when ENABLE_PUBLIC_MEDIA_DELIVERY=false
    workerProc = startLocalWorker({
      enablePublicCmsApi: 'true',
      enableMediaStorage: 'true',
      enablePublicMediaDelivery: 'false',
      enablePrivateAttachments: 'false',
    });
    await waitForHttpOk(`${B06_WORKER_URL}/api/health`);

    const disabledMediaRes = await fetch(`${B06_WORKER_URL}/api/media/nonexistent-asset-1234`, {
      headers: { Origin: B06_FRONTEND_URL },
    });
    assert(
      disabledMediaRes.status === 503,
      `Expected 503 when ENABLE_PUBLIC_MEDIA_DELIVERY=false, got ${disabledMediaRes.status}`
    );
    results.disabledPublicDelivery503 = 'PASS';
    await stopProcess(workerProc);
    workerProc = null;

    // 3. Build opt-in B06 E2E frontend bundle & start full local R2+D1 Worker
    execFileSync('bun', ['run', 'build', '--', '--outDir', B06_DIST_DIR], {
      stdio: 'pipe',
      env: {
        ...process.env,
        VITE_API_BASE_URL: B06_WORKER_URL,
        VITE_ENABLE_CMS_API: 'true',
        VITE_ENABLE_PRICING_API: 'false',
        VITE_ENABLE_MEDIA_API: 'true',
        VITE_ENABLE_ENQUIRY_API: 'false',
        VITE_ALLOW_INDEXING: 'false',
      },
    });

    b06PreviewProc = spawn(
      'bun',
      [
        'x',
        'vite',
        'preview',
        '--outDir',
        B06_DIST_DIR,
        '--port',
        '4174',
        '--strictPort',
        '--host',
        '127.0.0.1',
      ],
      { stdio: 'pipe' }
    );
    await waitForHttpOk(B06_FRONTEND_URL);

    workerProc = startLocalWorker({
      enablePublicCmsApi: 'true',
      enableMediaStorage: 'true',
      enablePublicMediaDelivery: 'true',
      enablePrivateAttachments: 'true',
    });
    await waitForHttpOk(`${B06_WORKER_URL}/api/health`);

    // 4. Upload real decodable PNG to local Miniflare R2 quarantine -> promote -> review -> approve
    const pngBytes = createDecodablePngBuffer(1200, 675);
    const pngSha256 = crypto.createHash('sha256').update(pngBytes).digest('hex');

    const initUpload = await adminJson('/api/admin/media/uploads', 'POST', {
      bucketScope: 'public_cms',
      category: 'cms_article_cover',
      originalFilename: 'b06-e2e-cover.png',
      declaredMimeType: 'image/png',
      declaredMaxBytes: Math.max(4096, pngBytes.byteLength + 512),
      altText: 'Verified R2 edge media visual for E2E verification',
      caption: 'Rendered directly from local Cloudflare R2 storage',
    });

    const uploadId = initUpload.data.uploadId;
    const assetId = initUpload.data.assetId;
    const uploadToken = initUpload.data.uploadToken;

    const putRes = await fetch(`${B06_WORKER_URL}/api/admin/media/uploads/${uploadId}/content`, {
      method: 'PUT',
      headers: {
        Origin: B06_FRONTEND_URL,
        'Content-Type': 'image/png',
        'Content-Length': String(pngBytes.byteLength),
        'X-Upload-Token': uploadToken,
        'X-Content-Sha256': pngSha256,
      },
      body: pngBytes,
    });
    assert(putRes.ok, `Quarantine PUT failed with status ${putRes.status}: ${await putRes.text()}`);

    const completed = await adminJson(`/api/admin/media/uploads/${uploadId}/complete`, 'POST', {});
    assert(completed.data.asset.lifecycleStatus === 'validated', 'Expected validated lifecycle status');

    const submittedMedia = await adminJson(`/api/admin/media/${assetId}/submit-review`, 'POST', {
      expectedVersion: completed.data.asset.version,
    });
    const approvedMedia = await adminJson(`/api/admin/media/${assetId}/approve`, 'POST', {
      expectedVersion: submittedMedia.data.asset.version,
    });
    assert(approvedMedia.data.asset.lifecycleStatus === 'approved', 'Expected approved media status');

    // Unlinked approved asset must still return 404 publicly
    const unlinkedPublicRes = await fetch(`${B06_WORKER_URL}/api/media/${assetId}`, {
      headers: { Origin: B06_FRONTEND_URL },
    });
    assert(unlinkedPublicRes.status === 404, `Unlinked approved media must return 404, got ${unlinkedPublicRes.status}`);

    // 5. Link approved PNG to a published CMS article & verify Chromium paints naturalWidth === 1200
    const artCreate = await adminJson('/api/admin/articles', 'POST', {
      slug: 'b06-e2e-media-article',
      title: 'Synthetic B06 Media Integration Article',
      category: 'Architecture',
      summary: 'Verifies end-to-end local R2 image rendering on published articles and immediate withdrawal.',
      readTime: '4 min read',
      authorAttribution: 'Suvra Technologies Engineering',
      mediaAssetId: assetId,
      sections: [
        {
          heading: 'R2 quarantine and public gating',
          body: ['Verified R2 assets become publicly accessible only when Owner-approved and bound to a published CMS entry.'],
        },
      ],
      relatedSlugs: ['designing-backend-ready-frontends'],
      seoTitle: 'Synthetic B06 Media Article SEO',
      seoDescription: 'End-to-end R2 image rendering verification for Suvra Technologies.',
      noindex: false,
      changeSummary: 'Create B06 E2E article linked to approved PNG media asset',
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

    const publicArtRes = await fetch(`${B06_WORKER_URL}/api/articles/b06-e2e-media-article`, {
      headers: { Origin: B06_FRONTEND_URL },
    });
    const publicArtJson = await publicArtRes.json();
    assert(
      publicArtRes.ok && publicArtJson?.data?.article?.media?.assetId === assetId,
      `Public article API must project verified media object, got (${publicArtRes.status}): ${JSON.stringify(publicArtJson)}`
    );

    const publicMediaHead = await fetch(`${B06_WORKER_URL}/api/media/${assetId}`, {
      headers: { Origin: B06_FRONTEND_URL },
    });
    assert(
      publicMediaHead.ok && publicMediaHead.headers.get('Content-Type') === 'image/png',
      `Public /api/media/${assetId} must serve image/png 200, got ${publicMediaHead.status} (${publicMediaHead.headers.get('Content-Type')})`
    );

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const browserNetworkLog = [];
    page.on('requestfailed', (req) =>
      browserNetworkLog.push(`FAILED ${req.method()} ${req.url()} -> ${req.failure()?.errorText}`)
    );
    page.on('response', async (res) => {
      if (res.url().includes('/api/')) {
        browserNetworkLog.push(`${res.status()} ${res.url()} corp=${res.headers()['cross-origin-resource-policy'] ?? 'none'}`);
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(`b06 pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(`b06 console.error: ${msg.text()}`);
      }
    });

    await page.goto(`${B06_FRONTEND_URL}/blog/b06-e2e-media-article`, { waitUntil: 'networkidle' });
    const headingVisible = await page.getByRole('heading', { name: 'Synthetic B06 Media Integration Article' }).isVisible();
    assert(headingVisible, `Article heading not rendered; body text: ${await page.locator('body').innerText()}`);

    const renderedImg = page.locator(`img[src="${B06_WORKER_URL}/api/media/${assetId}"]`);
    const imgCount = await renderedImg.count();
    assert(
      imgCount === 1,
      `Expected <img> in DOM, found ${imgCount}. network=${JSON.stringify(browserNetworkLog)} console=${JSON.stringify(consoleErrors)} publicArtJson=${JSON.stringify(publicArtJson.data.article.media)}`
    );
    await renderedImg.waitFor({ state: 'visible', timeout: 10_000 });
    const imgMetrics = await renderedImg.evaluate((el) => ({
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
      alt: el.alt,
    }));
    assert(
      imgMetrics.complete && imgMetrics.naturalWidth === 1200 && imgMetrics.naturalHeight === 675,
      `Expected decoded 1200x675 R2 PNG in Chromium, got: ${JSON.stringify(imgMetrics)}`
    );
    assert(
      await page.getByText('Rendered directly from local Cloudflare R2 storage').isVisible(),
      'Expected media caption on article detail page'
    );
    results.publicR2ImageRenderedInBrowser = 'PASS';

    // 6. Verify immediate media withdrawal -> /api/media returns 404 -> article cleanly hides withdrawn visual
    const withdrawnMedia = await adminJson(`/api/admin/media/${assetId}/withdraw`, 'POST', {
      expectedVersion: approvedMedia.data.asset.version,
      reason: 'E2E withdrawal verification',
    });
    const afterWithdrawMediaRes = await fetch(`${B06_WORKER_URL}/api/media/${assetId}`, {
      headers: { Origin: B06_FRONTEND_URL },
    });
    assert(
      afterWithdrawMediaRes.status === 404,
      `Withdrawn media must immediately return 404, got ${afterWithdrawMediaRes.status}`
    );

    await page.goto(`${B06_FRONTEND_URL}/blog/b06-e2e-media-article`, { waitUntil: 'networkidle' });
    assert(
      (await page.locator(`img[src*="/api/media/${assetId}"]`).count()) === 0,
      'Withdrawn media image must not be rendered on published article detail page'
    );
    results.mediaWithdrawalImmediateRemoval = 'PASS';

    // 7. Private PDF upload -> Owner download-token -> authenticated binary download verification
    const pdfBytes = createMinimalPdfBuffer();
    const pdfSha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');
    const privInit = await adminJson('/api/admin/media/uploads', 'POST', {
      bucketScope: 'private_attachments',
      category: 'private_client_attachment',
      originalFilename: 'b06-e2e-private.pdf',
      declaredMimeType: 'application/pdf',
      declaredMaxBytes: 4096,
    });
    const privPut = await fetch(`${B06_WORKER_URL}/api/admin/media/uploads/${privInit.data.uploadId}/content`, {
      method: 'PUT',
      headers: {
        Origin: B06_FRONTEND_URL,
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdfBytes.byteLength),
        'X-Upload-Token': privInit.data.uploadToken,
        'X-Content-Sha256': pdfSha256,
      },
      body: pdfBytes,
    });
    assert(privPut.ok, `Private PDF PUT failed (${privPut.status})`);
    const privComplete = await adminJson(`/api/admin/media/uploads/${privInit.data.uploadId}/complete`, 'POST', {});

    const dlTokenRes = await adminJson(`/api/admin/media/${privInit.data.assetId}/download-token`, 'POST', {});
    const dlStreamRes = await fetch(`${B06_WORKER_URL}/api/admin/media/${privInit.data.assetId}/download`, {
      headers: {
        Origin: B06_FRONTEND_URL,
        'X-Download-Token': dlTokenRes.data.downloadToken,
      },
    });
    assert(dlStreamRes.ok, `Private download failed with ${dlStreamRes.status}`);
    assert(
      (dlStreamRes.headers.get('Content-Disposition') || '').includes('attachment'),
      'Private download must set Content-Disposition: attachment'
    );
    const downloadedBuf = Buffer.from(await dlStreamRes.arrayBuffer());
    const downloadedSha256 = crypto.createHash('sha256').update(downloadedBuf).digest('hex');
    assert(downloadedSha256 === pdfSha256, 'Private downloaded PDF checksum mismatch');
    results.privatePdfTokenAndDownload = 'PASS';

    // 8. Unpublish article -> delete both R2 assets cleanly -> reconcile -> verify storage quota counter returns to 0
    await adminJson(`/api/admin/articles/${artCreate.data.article.id}/unpublish`, 'POST', {
      expectedVersion: artPublished.data.article.version,
      reason: 'Cleanup after B06 E2E run',
    });
    await adminJson(`/api/admin/media/${assetId}/delete`, 'POST', {
      expectedVersion: withdrawnMedia.data.asset.version,
    });
    await adminJson(`/api/admin/media/${privInit.data.assetId}/delete`, 'POST', {
      expectedVersion: privComplete.data.asset.version,
    });
    const reconcileReport = await adminJson('/api/admin/media/reconcile', 'POST', { dryRun: false });
    assert(reconcileReport.data.dryRun === false, 'Expected non-dry-run reconcile report');

    const countersCheck = queryLocalD1(
      'SELECT bucket_scope, active_object_count, active_bytes, reserved_bytes, pending_session_count FROM storage_usage_counters'
    );
    for (const c of countersCheck) {
      assert(
        Number(c.active_object_count) === 0 &&
          Number(c.active_bytes) === 0 &&
          Number(c.reserved_bytes) === 0 &&
          Number(c.pending_session_count) === 0,
        `Expected zero residual quota counters after cleanup, got ${JSON.stringify(c)}`
      );
    }
    results.lifecycleCleanupAndReconcile = 'PASS';

    // 9. Browser storage & bundle confidentiality check
    const storageAudit = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
    }));
    assert(
      storageAudit.localKeys.every((k) => k === 'suvra-theme') && storageAudit.sessionKeys.length === 0,
      `Unexpected browser storage keys: ${JSON.stringify(storageAudit)}`
    );

    const jsDir = `${B06_DIST_DIR}/assets`;
    for (const file of fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
      const content = fs.readFileSync(`${jsDir}/${file}`, 'utf8');
      assert(
        !content.includes('MEDIA_SIGNING_SECRET') &&
          !content.includes('PRIVATE_ATTACHMENTS_BUCKET') &&
          !content.includes('local-b06-e2e-signing-secret'),
        `Sensitive backend media secret/binding leaked into ${file}`
      );
    }
    results.bundleAndStorageIsolation = 'PASS';

    await context.close();
    assert(consoleErrors.length === 0, `Unexpected browser errors: ${consoleErrors.join(' | ')}`);
    console.log(JSON.stringify({ status: 'PASS', results }, null, 2));
  } finally {
    await browser.close();
    await stopProcess(workerProc);
    await stopProcess(b06PreviewProc);
    await stopProcess(defaultPreviewProc);
    fs.rmSync(B06_DIST_DIR, { recursive: true, force: true });
    cleanupSyntheticB06Rows();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
