import { beforeEach, describe, expect, it } from 'vitest';
import { computeSha256Hex } from '../src/lib/media/fileValidation';
import { resetAndMigrateTestD1 } from './helpers/d1Harness';
import {
  buildValidJpegBytes,
  buildValidPdfBytes,
  buildValidPngBytes,
  buildValidWebpBytes,
  setupMediaHarness,
} from './helpers/mediaHarness';

describe('B06 Upload Validation, Magic-Byte Sniffing, Quarantine & Screening Security', () => {
  let d1: D1Database;

  beforeEach(async () => {
    ({ d1 } = await resetAndMigrateTestD1({ seed: true }));
  });

  it('1. Rejects path traversal filenames, blocked extensions (.svg/.html/.exe), and scope/MIME mismatches', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1);

    const badPayloads = [
      {
        bucketScope: 'public_cms',
        category: 'cms_article_cover',
        originalFilename: '../../etc/passwd.png',
        declaredMimeType: 'image/png',
        declaredMaxBytes: 4096,
        expectedStatus: 400,
      },
      {
        bucketScope: 'public_cms',
        category: 'cms_article_cover',
        originalFilename: 'vector.svg',
        declaredMimeType: 'image/png',
        declaredMaxBytes: 4096,
        expectedStatus: 415,
      },
      {
        bucketScope: 'public_cms',
        category: 'cms_article_cover',
        originalFilename: 'doc.pdf',
        declaredMimeType: 'application/pdf',
        declaredMaxBytes: 4096,
        expectedStatus: 415,
      },
      {
        bucketScope: 'public_cms',
        category: 'private_client_attachment',
        originalFilename: 'shot.png',
        declaredMimeType: 'image/png',
        declaredMaxBytes: 4096,
        expectedStatus: 400,
      },
      {
        bucketScope: 'public_cms',
        category: 'cms_article_cover',
        originalFilename: 'mismatch.webp',
        declaredMimeType: 'image/png',
        declaredMaxBytes: 4096,
        expectedStatus: 400,
      },
    ];

    for (const item of badPayloads) {
      const { expectedStatus, ...body } = item;
      const res = await app.request(
        '/api/admin/media/uploads',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cf-Access-Jwt-Assertion': ownerJwt,
          },
          body: JSON.stringify(body),
        },
        bindings
      );
      expect(res.status).toBe(expectedStatus);
      await res.arrayBuffer();
    }
  });

  it('2. Rejects spoofed PNGs (SVG/HTML/EXE/ZIP), truncated headers, oversized dimensions, and SHA-256 mismatches', async () => {
    const { app, bindings, ownerJwt, publicBucket } = await setupMediaHarness(d1);

    const initiateSession = async (declaredMaxBytes = 4096, declaredSha256?: string) => {
      const initRes = await app.request(
        '/api/admin/media/uploads',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cf-Access-Jwt-Assertion': ownerJwt,
          },
          body: JSON.stringify({
            bucketScope: 'public_cms',
            category: 'cms_article_cover',
            originalFilename: 'probe.png',
            declaredMimeType: 'image/png',
            declaredMaxBytes,
            ...(declaredSha256 ? { declaredSha256 } : {}),
          }),
        },
        bindings
      );
      expect(initRes.status).toBe(201);
      return (await initRes.json()) as {
        data: { uploadId: string; assetId: string; uploadToken: string; uploadUrl: string };
      };
    };

    const invalidBinaries: Array<{ bytes: Uint8Array<ArrayBuffer>; expectedStatus: number; label: string }> = [
      {
        label: 'svg-spoofed-as-png',
        bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        expectedStatus: 422,
      },
      {
        label: 'html-spoofed-as-png',
        bytes: new TextEncoder().encode('<!doctype html><html><body>xss</body></html>'),
        expectedStatus: 422,
      },
      {
        label: 'pe-exe-spoofed',
        bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04]),
        expectedStatus: 422,
      },
      {
        label: 'zip-spoofed',
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
        expectedStatus: 422,
      },
      {
        label: 'truncated-png',
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        expectedStatus: 422,
      },
      {
        label: 'oversized-dimensions-png',
        bytes: buildValidPngBytes(5000, 5000),
        expectedStatus: 422,
      },
    ];

    for (const sample of invalidBinaries) {
      const s = await initiateSession(4096);
      const putRes = await app.request(
        s.data.uploadUrl,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'image/png',
            'Cf-Access-Jwt-Assertion': ownerJwt,
            'X-Upload-Token': s.data.uploadToken,
          },
          body: sample.bytes,
        },
        bindings
      );
      expect(putRes.status, sample.label).toBe(sample.expectedStatus);
      await putRes.arrayBuffer();
    }

    // Streaming overrun exceeding declaredMaxBytes aborts cleanly with 413 and releases quota
    const sOverrun = await initiateSession(1024);
    const overrunBytes = buildValidPngBytes(800, 600, 'z'.repeat(1500));
    const overrunStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(overrunBytes.slice(0, 600));
        controller.enqueue(overrunBytes.slice(600));
        controller.close();
      },
    });
    const overrunRes = await app.request(
      sOverrun.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': sOverrun.data.uploadToken,
        },
        body: overrunStream,
        duplex: 'half',
      } as RequestInit,
      bindings
    );
    expect(overrunRes.status).toBe(413);
    await overrunRes.arrayBuffer();

    // SHA-256 mismatch check
    const sSha = await initiateSession(4096, 'f'.repeat(64));
    const shaMismatchRes = await app.request(
      sSha.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': sSha.data.uploadToken,
        },
        body: buildValidPngBytes(640, 480),
      },
      bindings
    );
    expect(shaMismatchRes.status).toBe(422);
    await shaMismatchRes.arrayBuffer();

    // Verify no rejected binaries leaked into R2
    const listed = await publicBucket.list();
    expect(listed.objects).toHaveLength(0);
  });

  it('3. Rejects PDFs containing active JS/OpenAction tokens while accepting clean private PDFs, PNG, JPEG, and WebP', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1);

    // Active JS PDF rejected
    const badPdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF\n'
    );
    const badInit = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'private_attachments',
          category: 'private_admin_document',
          originalFilename: 'active-js.pdf',
          declaredMimeType: 'application/pdf',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    expect(badInit.status).toBe(201);
    const badJson = (await badInit.json()) as { data: { uploadUrl: string; uploadToken: string } };
    const badPut = await app.request(
      badJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/pdf',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': badJson.data.uploadToken,
        },
        body: badPdf,
      },
      bindings
    );
    expect(badPut.status).toBe(422);
    await badPut.arrayBuffer();

    // Valid PNG, JPEG, WebP, and clean PDF all validate and complete
    const validSamples = [
      {
        bucketScope: 'public_cms' as const,
        category: 'cms_article_cover' as const,
        filename: 'cover.png',
        mimeType: 'image/png',
        bytes: buildValidPngBytes(1200, 630),
        expectedW: 1200,
        expectedH: 630,
      },
      {
        bucketScope: 'public_cms' as const,
        category: 'cms_portfolio_asset' as const,
        filename: 'photo.jpg',
        mimeType: 'image/jpeg',
        bytes: buildValidJpegBytes(1024, 768),
        expectedW: 1024,
        expectedH: 768,
      },
      {
        bucketScope: 'public_cms' as const,
        category: 'cms_case_study_visual' as const,
        filename: 'hero.webp',
        mimeType: 'image/webp',
        bytes: buildValidWebpBytes(1600, 900),
        expectedW: 1600,
        expectedH: 900,
      },
      {
        bucketScope: 'private_attachments' as const,
        category: 'client_authorization_evidence' as const,
        filename: 'signed-auth.pdf',
        mimeType: 'application/pdf',
        bytes: buildValidPdfBytes('Client signed PDF'),
        expectedW: null,
        expectedH: null,
      },
    ];

    for (const s of validSamples) {
      const sha = await computeSha256Hex(s.bytes);
      const iRes = await app.request(
        '/api/admin/media/uploads',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cf-Access-Jwt-Assertion': ownerJwt,
          },
          body: JSON.stringify({
            bucketScope: s.bucketScope,
            category: s.category,
            originalFilename: s.filename,
            declaredMimeType: s.mimeType,
            declaredMaxBytes: 4096,
            declaredSha256: sha,
          }),
        },
        bindings
      );
      expect(iRes.status).toBe(201);
      const iJson = (await iRes.json()) as {
        data: { uploadId: string; uploadUrl: string; uploadToken: string };
      };

      const pRes = await app.request(
        iJson.data.uploadUrl,
        {
          method: 'PUT',
          headers: {
            'Content-Type': s.mimeType,
            'Cf-Access-Jwt-Assertion': ownerJwt,
            'X-Upload-Token': iJson.data.uploadToken,
          },
          body: s.bytes,
        },
        bindings
      );
      expect(pRes.status).toBe(200);
      const pJson = (await pRes.json()) as {
        data: { width: number | null; height: number | null; sha256: string };
      };
      expect(pJson.data.width).toBe(s.expectedW);
      expect(pJson.data.height).toBe(s.expectedH);
      expect(pJson.data.sha256).toBe(sha);
    }
  });

  it('4. Confines flagged synthetic malware inside quarantine key and blocks promotion or approval', async () => {
    const { app, bindings, ownerJwt, publicBucket } = await setupMediaHarness(d1);

    const flaggedPng = buildValidPngBytes(800, 600, 'SUVRA_TEST_MALWARE_FLAG');
    const iRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'flagged.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    expect(iRes.status).toBe(201);
    const iJson = (await iRes.json()) as {
      data: { uploadId: string; assetId: string; uploadUrl: string; uploadToken: string; objectKey: string };
    };

    const pRes = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': iJson.data.uploadToken,
        },
        body: flaggedPng,
      },
      bindings
    );
    expect(pRes.status).toBe(422);
    await pRes.arrayBuffer();

    // Verify quarantine key holds the object, final object key does NOT exist, and complete fails 409
    const finalHead = await publicBucket.head(iJson.data.objectKey);
    expect(finalHead).toBeNull();
    const listAll = await publicBucket.list();
    expect(listAll.objects.some((o) => o.key.startsWith('quarantine/'))).toBe(true);

    const completeAttempt = await app.request(
      `/api/admin/media/uploads/${iJson.data.uploadId}/complete`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({}),
      },
      bindings
    );
    expect(completeAttempt.status).toBe(409);
    await completeAttempt.arrayBuffer();

    const auditRow = await d1
      .prepare(`SELECT event_type, outcome FROM audit_logs WHERE target_id = ? AND event_type = 'MEDIA_QUARANTINED'`)
      .bind(iJson.data.assetId)
      .first<{ event_type: string; outcome: string }>();
    expect(auditRow).toEqual({ event_type: 'MEDIA_QUARANTINED', outcome: 'deny' });
  });

  it('5. Rejects tampered, missing, or cross-actor HMAC upload tokens and promotes clean objects out of quarantine', async () => {
    const { app, bindings, ownerJwt, editorJwt, publicBucket } = await setupMediaHarness(d1);

    const iRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'diagram.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    expect(iRes.status).toBe(201);
    const iJson = (await iRes.json()) as {
      data: { uploadId: string; assetId: string; uploadUrl: string; uploadToken: string; objectKey: string };
    };

    const validPng = buildValidPngBytes(900, 500);

    // Tampered token rejected
    const tamperedPut = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': editorJwt,
          'X-Upload-Token': `${iJson.data.uploadToken}tamper`,
        },
        body: validPng,
      },
      bindings
    );
    expect(tamperedPut.status).toBe(401);
    await tamperedPut.arrayBuffer();

    // Cross-actor attempt by Owner using Editor's upload session fails 403
    const crossActorPut = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'X-Upload-Token': iJson.data.uploadToken,
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: validPng,
      },
      bindings
    );
    expect(crossActorPut.status).toBe(403);
    await crossActorPut.arrayBuffer();

    // Real Editor uploads -> quarantined key present -> complete promotes to final objectKey and deletes quarantine key
    const goodPut = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'X-Upload-Token': iJson.data.uploadToken,
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: validPng,
      },
      bindings
    );
    expect(goodPut.status).toBe(200);
    await goodPut.arrayBuffer();

    const completeRes = await app.request(
      `/api/admin/media/uploads/${iJson.data.uploadId}/complete`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({}),
      },
      bindings
    );
    expect(completeRes.status).toBe(200);
    await completeRes.arrayBuffer();

    const listed = await publicBucket.list();
    expect(listed.objects.map((o) => o.key)).toEqual([iJson.data.objectKey]);
  });

  it('6. Fails closed with 503 SERVICE_UNAVAILABLE when screening is fail_closed_unconfigured', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1, {
      overrides: { MEDIA_SCREENING_MODE: 'fail_closed_unconfigured' },
    });

    const iRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'blocked.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    expect(iRes.status).toBe(201);
    const iJson = (await iRes.json()) as { data: { uploadUrl: string; uploadToken: string } };

    const putRes = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': iJson.data.uploadToken,
        },
        body: buildValidPngBytes(400, 300),
      },
      bindings
    );
    expect(putRes.status).toBe(503);
    await putRes.arrayBuffer();
  });
});
