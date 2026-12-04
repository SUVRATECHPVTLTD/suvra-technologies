import { beforeEach, describe, expect, it } from 'vitest';
import { issueMediaDownloadToken } from '../src/lib/media/tokens';
import { resetAndMigrateTestD1 } from './helpers/d1Harness';
import {
  buildValidPdfBytes,
  buildValidPngBytes,
  setupMediaHarness,
  uploadCompleteMediaAsset,
} from './helpers/mediaHarness';

describe('B06 Media Authorization, Private Attachment RBAC & Signed Download Streaming', () => {
  let d1: D1Database;

  beforeEach(async () => {
    ({ d1 } = await resetAndMigrateTestD1({ seed: true }));
  });

  it('1. Blocks unauthenticated requests across all admin media endpoints (401 UNAUTHORIZED) and 405 unsupported methods', async () => {
    const { app, bindings } = await setupMediaHarness(d1);

    const endpoints: Array<[string, string]> = [
      ['GET', '/api/admin/media'],
      ['POST', '/api/admin/media/uploads'],
      ['GET', '/api/admin/media/uploads/00000000-0000-4000-8000-000000000001'],
      ['PUT', '/api/admin/media/uploads/00000000-0000-4000-8000-000000000001/content'],
      ['POST', '/api/admin/media/uploads/00000000-0000-4000-8000-000000000001/complete'],
      ['POST', '/api/admin/media/reconcile'],
      ['GET', '/api/admin/media/00000000-0000-4000-8000-000000000001'],
      ['PATCH', '/api/admin/media/00000000-0000-4000-8000-000000000001/metadata'],
      ['POST', '/api/admin/media/00000000-0000-4000-8000-000000000001/submit-review'],
      ['POST', '/api/admin/media/00000000-0000-4000-8000-000000000001/approve'],
      ['POST', '/api/admin/media/00000000-0000-4000-8000-000000000001/withdraw'],
      ['POST', '/api/admin/media/00000000-0000-4000-8000-000000000001/delete'],
      ['POST', '/api/admin/media/00000000-0000-4000-8000-000000000001/download-token'],
      ['GET', '/api/admin/media/00000000-0000-4000-8000-000000000001/download'],
    ];

    for (const [method, url] of endpoints) {
      const res = await app.request(
        url,
        {
          method,
          ...(method !== 'GET' ? { body: JSON.stringify({}) } : {}),
        },
        bindings
      );
      expect(res.status, `${method} ${url}`).toBe(401);
      await res.arrayBuffer();
    }

    const mna = await app.request(
      '/api/media/00000000-0000-4000-8000-000000000001',
      { method: 'DELETE' },
      bindings
    );
    expect(mna.status).toBe(405);
    expect(mna.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
    await mna.arrayBuffer();
  });

  it('2. Restricts Editor strictly to public_cms upload/read/edit/submit-review and denies private_attachments, approve, withdraw, delete, reconcile, and download', async () => {
    const { app, bindings, ownerJwt, editorJwt } = await setupMediaHarness(d1);

    // Owner uploads a private PDF and a public PNG
    const privatePdf = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: ownerJwt,
      bucketScope: 'private_attachments',
      category: 'private_client_attachment',
      filename: 'client-architecture.pdf',
      mimeType: 'application/pdf',
      bytes: buildValidPdfBytes('Confidential client RFP'),
    });

    const publicPng = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: editorJwt,
      bucketScope: 'public_cms',
      category: 'cms_article_cover',
      filename: 'editor-cover.png',
      mimeType: 'image/png',
      bytes: buildValidPngBytes(1200, 630),
      altText: 'Original editor alt text',
    });

    // Editor can list/get/edit/submit public_cms
    const editorListPublic = await app.request(
      '/api/admin/media',
      {
        method: 'GET',
        headers: { 'Cf-Access-Jwt-Assertion': editorJwt },
      },
      bindings
    );
    expect(editorListPublic.status).toBe(200);
    const listJson = (await editorListPublic.json()) as {
      data: { items: Array<{ id: string; bucketScope: string }>; storageCounters: Array<{ bucketScope: string }> };
    };
    expect(listJson.data.items.every((i) => i.bucketScope === 'public_cms')).toBe(true);
    expect(listJson.data.items.some((i) => i.id === privatePdf.asset.id)).toBe(false);
    expect(listJson.data.storageCounters.map((c) => c.bucketScope)).toEqual(['public_cms']);

    const editorEditMeta = await app.request(
      `/api/admin/media/${publicPng.asset.id}/metadata`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          expectedVersion: publicPng.asset.version,
          altText: 'Updated architectural diagram alt text',
        }),
      },
      bindings
    );
    expect(editorEditMeta.status).toBe(200);
    const edited = (await editorEditMeta.json()) as { data: { asset: { version: number } } };

    const editorSubmit = await app.request(
      `/api/admin/media/${publicPng.asset.id}/submit-review`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ expectedVersion: edited.data.asset.version }),
      },
      bindings
    );
    expect(editorSubmit.status).toBe(200);
    const submitted = (await editorSubmit.json()) as { data: { asset: { version: number } } };

    // Editor gets 403 on all Owner-only controls and private_attachments
    const forbiddenRequests: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/media?bucketScope=private_attachments'],
      [
        'POST',
        '/api/admin/media/uploads',
        {
          bucketScope: 'private_attachments',
          category: 'private_client_attachment',
          originalFilename: 'blocked.pdf',
          declaredMimeType: 'application/pdf',
          declaredMaxBytes: 4096,
        },
      ],
      ['GET', `/api/admin/media/uploads/${privatePdf.uploadId}`],
      ['GET', `/api/admin/media/${privatePdf.asset.id}`],
      ['PATCH', `/api/admin/media/${privatePdf.asset.id}/metadata`, { expectedVersion: 1, altText: 'nope' }],
      ['POST', `/api/admin/media/${publicPng.asset.id}/approve`, { expectedVersion: submitted.data.asset.version }],
      ['POST', `/api/admin/media/${publicPng.asset.id}/withdraw`, { expectedVersion: submitted.data.asset.version, reason: 'No authority' }],
      ['POST', `/api/admin/media/${publicPng.asset.id}/delete`, { expectedVersion: submitted.data.asset.version }],
      ['POST', `/api/admin/media/${privatePdf.asset.id}/download-token`],
      ['GET', `/api/admin/media/${privatePdf.asset.id}/download?token=dummy`],
      ['POST', '/api/admin/media/reconcile', { dryRun: true }],
    ];

    for (const [method, url, body] of forbiddenRequests) {
      const res = await app.request(
        url,
        {
          method,
          headers: {
            'Cf-Access-Jwt-Assertion': editorJwt,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
        bindings
      );
      expect(res.status, `Editor ${method} ${url}`).toBe(403);
      await res.arrayBuffer();
    }
  });

  it('3. Owner issues short-lived download token and streams private PDF with attachment disposition, nosniff, no-store, and audit log', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1);
    const pdfBytes = buildValidPdfBytes('Suvra Signed Contract Appendix A');

    const privatePdf = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: ownerJwt,
      bucketScope: 'private_attachments',
      category: 'client_authorization_evidence',
      filename: 'Signed Auth Agreement!.pdf',
      mimeType: 'application/pdf',
      bytes: pdfBytes,
    });

    // Public media endpoint must NEVER serve private_attachments assets
    const publicProbe = await app.request(
      `/api/media/${privatePdf.asset.id}`,
      { method: 'GET' },
      bindings
    );
    expect(publicProbe.status).toBe(404);
    await publicProbe.arrayBuffer();

    const tokenRes = await app.request(
      `/api/admin/media/${privatePdf.asset.id}/download-token`,
      {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': ownerJwt },
      },
      bindings
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {
      data: { assetId: string; downloadUrl: string; downloadToken: string; expiresInSeconds: number };
    };
    expect(tokenJson.data.downloadToken).toBeTruthy();

    // Missing or tampered token fails 401
    const noTok = await app.request(
      tokenJson.data.downloadUrl,
      {
        method: 'GET',
        headers: { 'Cf-Access-Jwt-Assertion': ownerJwt },
      },
      bindings
    );
    expect(noTok.status).toBe(401);
    await noTok.arrayBuffer();

    const badTok = await app.request(
      tokenJson.data.downloadUrl,
      {
        method: 'GET',
        headers: {
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Download-Token': `${tokenJson.data.downloadToken}x`,
        },
      },
      bindings
    );
    expect(badTok.status).toBe(401);
    await badTok.arrayBuffer();

    // Expired download token rejected with 401
    const expiredToken = await issueMediaDownloadToken({
      assetId: privatePdf.asset.id,
      bucketScope: 'private_attachments',
      objectKey: privatePdf.asset.objectKey,
      actorEmail: 'owner@suvratechnologies.in',
      actorRole: 'owner',
      nonce: crypto.randomUUID(),
      ttlSeconds: 30,
      secret: bindings.MEDIA_SIGNING_SECRET!,
      nowEpochSeconds: Math.floor(Date.now() / 1000) - 120,
    });
    const expRes = await app.request(
      tokenJson.data.downloadUrl,
      {
        method: 'GET',
        headers: {
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Download-Token': expiredToken.token,
        },
      },
      bindings
    );
    expect(expRes.status).toBe(401);
    await expRes.arrayBuffer();

    // Valid Owner HEAD check (uses bucket.head cleanly without draining body)
    const headRes = await app.request(
      tokenJson.data.downloadUrl,
      {
        method: 'HEAD',
        headers: {
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Download-Token': tokenJson.data.downloadToken,
        },
      },
      bindings
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-disposition')).toContain('attachment;');
    await headRes.arrayBuffer();

    // Valid Owner GET download check
    const dlRes = await app.request(
      tokenJson.data.downloadUrl,
      {
        method: 'GET',
        headers: {
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Download-Token': tokenJson.data.downloadToken,
        },
      },
      bindings
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-type')).toBe('application/pdf');
    expect(dlRes.headers.get('content-disposition')).toContain('attachment; filename="');
    expect(dlRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(dlRes.headers.get('cache-control')).toBe('no-store');
    const downloadedBytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(downloadedBytes).toEqual(pdfBytes);

    const auditTypes = await d1
      .prepare(
        `SELECT event_type FROM audit_logs WHERE target_id = ? AND event_type IN ('MEDIA_DOWNLOAD_TOKEN_ISSUED', 'MEDIA_DOWNLOADED')`
      )
      .bind(privatePdf.asset.id)
      .all<{ event_type: string }>();
    expect((auditTypes.results ?? []).map((r) => r.event_type).sort()).toEqual([
      'MEDIA_DOWNLOADED',
      'MEDIA_DOWNLOAD_TOKEN_ISSUED',
    ]);
  });

  it('4. Rejects download token issuance on quarantined/flagged assets', async () => {
    const { app, bindings, ownerJwt } = await setupMediaHarness(d1);

    const iRes = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          bucketScope: 'private_attachments',
          category: 'private_client_attachment',
          originalFilename: 'quarantined.pdf',
          declaredMimeType: 'application/pdf',
          declaredMaxBytes: 4096,
        }),
      },
      bindings
    );
    const iJson = (await iRes.json()) as {
      data: { assetId: string; uploadUrl: string; uploadToken: string };
    };

    const putRes = await app.request(
      iJson.data.uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/pdf',
          'Cf-Access-Jwt-Assertion': ownerJwt,
          'X-Upload-Token': iJson.data.uploadToken,
        },
        body: buildValidPdfBytes('SUVRA_TEST_MALWARE_FLAG'),
      },
      bindings
    );
    expect(putRes.status).toBe(422);
    await putRes.arrayBuffer();

    const dlTokenAttempt = await app.request(
      `/api/admin/media/${iJson.data.assetId}/download-token`,
      {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': ownerJwt },
      },
      bindings
    );
    expect(dlTokenAttempt.status).toBe(409);
    await dlTokenAttempt.arrayBuffer();
  });
});
