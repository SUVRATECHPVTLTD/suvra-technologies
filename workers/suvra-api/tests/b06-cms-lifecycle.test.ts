import { beforeEach, describe, expect, it } from 'vitest';
import { resetAndMigrateTestD1 } from './helpers/d1Harness';
import {
  buildValidPdfBytes,
  buildValidPngBytes,
  setupMediaHarness,
  uploadCompleteMediaAsset,
} from './helpers/mediaHarness';

function articleDraftPayload(slug: string, mediaAssetId: string | null) {
  return {
    slug,
    title: 'Production Media Integrity in Edge Publishing Workflows',
    category: 'Architecture',
    summary: 'How quarantine-staged object storage protects editorial CMS publications at the edge.',
    readTime: '6 min read',
    authorAttribution: 'Suvra Technologies Engineering',
    sections: [
      {
        heading: 'Quarantine and Approval Separation',
        body: [
          'Only Owner-approved public media assets may be published onto public article snapshots.',
        ],
      },
    ],
    relatedSlugs: [],
    mediaRef: null,
    mediaAssetId,
    seoTitle: 'Production Media Integrity — Suvra Technologies',
    seoDescription: 'Architecture overview of quarantine-first media storage and CMS approval gates.',
    noindex: false,
    changeSummary: 'Draft linking public_cms media asset',
  };
}

describe('B06 CMS Media Binding, Public Delivery Gating, Quotas, Safe Deletion & Reconciliation', () => {
  let d1: D1Database;

  beforeEach(async () => {
    ({ d1 } = await resetAndMigrateTestD1({ seed: true }));
  });

  it('1. Requires Owner approval on linked public_cms media before CMS approval/publish, delivers via /api/media/:id, and immediately suppresses on withdrawal', async () => {
    const { app, bindings, ownerJwt, editorJwt } = await setupMediaHarness(d1);

    // Upload private PDF -> linking private_attachments to CMS article must fail
    const privPdf = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: ownerJwt,
      bucketScope: 'private_attachments',
      category: 'private_client_attachment',
      filename: 'internal-only.pdf',
      mimeType: 'application/pdf',
      bytes: buildValidPdfBytes('Internal file'),
    });

    const linkPrivAttempt = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify(articleDraftPayload('priv-link-blocked', privPdf.asset.id)),
      },
      bindings
    );
    expect(linkPrivAttempt.status).toBe(400);
    await linkPrivAttempt.arrayBuffer();

    // Upload validated (not yet approved!) public_cms PNG
    const pngBytes = buildValidPngBytes(1200, 630, 'cms-hero-v1');
    const pubPng = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: editorJwt,
      bucketScope: 'public_cms',
      category: 'cms_article_cover',
      filename: 'cms-hero.png',
      mimeType: 'image/png',
      bytes: pngBytes,
      altText: 'Architecture flow diagram showing R2 quarantine promotion',
    });

    // Editor can bind validated asset in draft and submit article for review
    const createArtRes = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify(articleDraftPayload('media-integrated-essay', pubPng.asset.id)),
      },
      bindings
    );
    expect(createArtRes.status).toBe(201);
    const created = (await createArtRes.json()) as {
      data: { article: { id: string; version: number }; revision: { id: string } };
    };
    const articleId = created.data.article.id;
    const revId = created.data.revision.id;

    const subArtRes = await app.request(
      `/api/admin/articles/${articleId}/submit-review`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 1 }),
      },
      bindings
    );
    expect(subArtRes.status).toBe(200);
    await subArtRes.arrayBuffer();

    // Unlinked / unapproved media returns 404 on public /api/media/:assetId
    const preApprovePublic = await app.request(`/api/media/${pubPng.asset.id}`, undefined, bindings);
    expect(preApprovePublic.status).toBe(404);
    await preApprovePublic.arrayBuffer();

    // Owner cannot approve CMS article while linked media asset is still only 'validated' (not 'approved')
    const blockedApproveArt = await app.request(
      `/api/admin/articles/${articleId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    expect(blockedApproveArt.status).toBe(400);
    await blockedApproveArt.arrayBuffer();

    // Now Editor submits media -> Owner approves media -> Owner approves & publishes article
    const subMediaRes = await app.request(
      `/api/admin/media/${pubPng.asset.id}/submit-review`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ expectedVersion: pubPng.asset.version }),
      },
      bindings
    );
    expect(subMediaRes.status).toBe(200);
    const subMediaJson = (await subMediaRes.json()) as { data: { asset: { version: number } } };

    const appMediaRes = await app.request(
      `/api/admin/media/${pubPng.asset.id}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: subMediaJson.data.asset.version }),
      },
      bindings
    );
    expect(appMediaRes.status).toBe(200);
    const approvedMedia = (await appMediaRes.json()) as { data: { asset: { version: number } } };

    // Approved but not yet published in CMS -> public /api/media/:assetId still 404!
    const prePublishMedia = await app.request(`/api/media/${pubPng.asset.id}`, undefined, bindings);
    expect(prePublishMedia.status).toBe(404);
    await prePublishMedia.arrayBuffer();

    // Approve + publish article
    const appArtRes = await app.request(
      `/api/admin/articles/${articleId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    expect(appArtRes.status).toBe(200);
    await appArtRes.arrayBuffer();

    const pubArtRes = await app.request(
      `/api/admin/articles/${articleId}/publish`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 3 }),
      },
      bindings
    );
    expect(pubArtRes.status).toBe(200);
    await pubArtRes.arrayBuffer();

    // Public article list + detail return safe media projection; /api/media/:assetId streams image cleanly!
    const pubDetail = await app.request('/api/articles/media-integrated-essay', undefined, bindings);
    expect(pubDetail.status).toBe(200);
    const pubJson = (await pubDetail.json()) as {
      data: {
        article: {
          mediaAssetId: string | null;
          media: { assetId: string; url: string; mimeType: string; width: number; height: number; altText: string } | null;
        };
      };
    };
    expect(pubJson.data.article.media).toEqual({
      assetId: pubPng.asset.id,
      url: `/api/media/${pubPng.asset.id}`,
      mimeType: 'image/png',
      width: 1200,
      height: 630,
      altText: 'Architecture flow diagram showing R2 quarantine promotion',
      caption: null,
    });

    const headPublicMedia = await app.request(
      `/api/media/${pubPng.asset.id}`,
      { method: 'HEAD' },
      bindings
    );
    expect(headPublicMedia.status).toBe(200);
    expect(headPublicMedia.headers.get('content-type')).toBe('image/png');
    await headPublicMedia.arrayBuffer();

    const getPublicMedia = await app.request(`/api/media/${pubPng.asset.id}`, undefined, bindings);
    expect(getPublicMedia.status).toBe(200);
    expect(getPublicMedia.headers.get('x-content-type-options')).toBe('nosniff');
    expect(getPublicMedia.headers.get('cache-control')).toBe('no-store');
    expect(new Uint8Array(await getPublicMedia.arrayBuffer())).toEqual(pngBytes);

    // Owner withdraws media asset -> /api/media/:assetId immediately returns 404 & CMS article suppresses media to null
    const withdrawRes = await app.request(
      `/api/admin/media/${pubPng.asset.id}/withdraw`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          expectedVersion: approvedMedia.data.asset.version,
          reason: 'Diagram outdated per quarterly architecture review.',
        }),
      },
      bindings
    );
    expect(withdrawRes.status).toBe(200);
    await withdrawRes.arrayBuffer();

    const postWithdrawMedia = await app.request(`/api/media/${pubPng.asset.id}`, undefined, bindings);
    expect(postWithdrawMedia.status).toBe(404);
    await postWithdrawMedia.arrayBuffer();

    const postWithdrawDetail = await app.request(
      '/api/articles/media-integrated-essay',
      undefined,
      bindings
    );
    expect(postWithdrawDetail.status).toBe(200);
    const postWithdrawJson = (await postWithdrawDetail.json()) as {
      data: { article: { media: unknown } };
    };
    expect(postWithdrawJson.data.article.media).toBeNull();
  });

  it('2. Suppresses client-project case study media when client authorization is revoked', async () => {
    const { app, bindings, ownerJwt, editorJwt } = await setupMediaHarness(d1);

    const media = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: editorJwt,
      bucketScope: 'public_cms',
      category: 'cms_case_study_visual',
      filename: 'client-portal.png',
      mimeType: 'image/png',
      bytes: buildValidPngBytes(1440, 900),
      approveWithJwt: ownerJwt,
    });

    // Create real client case study draft linking media
    const csRes = await app.request(
      '/api/admin/case-studies',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          slug: 'authorized-client-media-case',
          title: 'Authorized Client Platform Deployment',
          category: 'Enterprise Systems',
          projectClassification: 'authorized_client_project',
          summary: 'Verified delivery summary approved by authorized client stakeholders across sites.',
          challenge: 'Disparate legacy workflows lacked verified audit checkpoints across hubs.',
          approach: 'Implemented modular Workers + D1 operations portal with audit gates.',
          implementation: ['Role-scoped admin portal', 'Audit-logged file exports'],
          intendedOutcomes: ['Unified operations telemetry across sites'],
          stack: ['TypeScript', 'Cloudflare Workers', 'D1'],
          mediaRef: null,
          mediaAssetId: media.asset.id,
          clientAuthorizationId: null,
          seoTitle: 'Authorized Client Case Study — Suvra Technologies',
          seoDescription: 'Verified client delivery showcase by Suvra Technologies.',
          noindex: false,
          changeSummary: 'Link approved media to client case study',
        }),
      },
      bindings
    );
    expect(csRes.status).toBe(201);
    const csJson = (await csRes.json()) as {
      data: { caseStudy: { id: string }; revision: { id: string } };
    };
    const caseId = csJson.data.caseStudy.id;
    const revId = csJson.data.revision.id;

    // Owner records verified client authorization, links to draft, then approves & publishes
    const authRes = await app.request(
      `/api/admin/case-studies/${caseId}/authorizations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          clientReference: 'Authorized Manufacturing Ref',
          authorizationScope: 'public_case_study',
          verifyImmediately: true,
          internalEvidenceRef: 'SIGNED-NDA-2026',
        }),
      },
      bindings
    );
    expect(authRes.status).toBe(201);
    const authJson = (await authRes.json()) as { data: { authorization: { id: string } } };

    const bindRes = await app.request(
      `/api/admin/case-studies/${caseId}/draft`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          title: 'Authorized Client Platform Deployment',
          category: 'Enterprise Systems',
          projectClassification: 'authorized_client_project',
          summary: 'Verified delivery summary approved by authorized client stakeholders across sites.',
          challenge: 'Disparate legacy workflows lacked verified audit checkpoints across hubs.',
          approach: 'Implemented modular Workers + D1 operations portal with audit gates.',
          implementation: ['Role-scoped admin portal', 'Audit-logged file exports'],
          intendedOutcomes: ['Unified operations telemetry across sites'],
          stack: ['TypeScript', 'Cloudflare Workers', 'D1'],
          mediaRef: null,
          mediaAssetId: media.asset.id,
          clientAuthorizationId: authJson.data.authorization.id,
          seoTitle: 'Authorized Client Case Study — Suvra Technologies',
          seoDescription: 'Verified client delivery showcase by Suvra Technologies.',
          noindex: false,
          changeSummary: 'Bind verified client authorization with approved media',
          expectedVersion: 1,
        }),
      },
      bindings
    );
    expect(bindRes.status).toBe(200);
    const bindJson = (await bindRes.json()) as { data: { revision: { id: string }; caseStudy: { version: number } } };
    const finalRevId = bindJson.data.revision.id;

    // Submit review (v2 -> v3), Approve (v3 -> v4), Publish (v4 -> v5)
    const subCs = await app.request(
      `/api/admin/case-studies/${caseId}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ revisionId: finalRevId, expectedVersion: bindJson.data.caseStudy.version }),
      },
      bindings
    );
    expect(subCs.status).toBe(200);
    const subJson = (await subCs.json()) as { data: { caseStudy: { version: number } } };

    const appCs = await app.request(
      `/api/admin/case-studies/${caseId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: finalRevId, expectedVersion: subJson.data.caseStudy.version }),
      },
      bindings
    );
    expect(appCs.status).toBe(200);
    const appJson = (await appCs.json()) as { data: { caseStudy: { version: number } } };

    const pubCs = await app.request(
      `/api/admin/case-studies/${caseId}/publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: finalRevId, expectedVersion: appJson.data.caseStudy.version }),
      },
      bindings
    );
    expect(pubCs.status).toBe(200);
    await pubCs.arrayBuffer();

    // Public media stream works while authorization verified
    const activeMedia = await app.request(`/api/media/${media.asset.id}`, undefined, bindings);
    expect(activeMedia.status).toBe(200);
    await activeMedia.arrayBuffer();

    // Owner revokes authorization -> case study AND its media stop being publicly accessible
    const revokeRes = await app.request(
      `/api/admin/case-studies/${caseId}/authorizations/${authJson.data.authorization.id}/revoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revocationReason: 'Authorization term ended per client request.' }),
      },
      bindings
    );
    expect(revokeRes.status).toBe(200);
    await revokeRes.arrayBuffer();

    const revokedMediaRes = await app.request(`/api/media/${media.asset.id}`, undefined, bindings);
    expect(revokedMediaRes.status).toBe(404);
    await revokedMediaRes.arrayBuffer();
  });

  it('3. Blocks deletion under legalHold or published CMS reference, and cleanly deletes R2 object & releases quota once unlinked and hold cleared', async () => {
    const { app, bindings, ownerJwt, editorJwt, publicBucket } = await setupMediaHarness(d1);

    const media = await uploadCompleteMediaAsset({
      app,
      bindings,
      jwt: ownerJwt,
      bucketScope: 'public_cms',
      category: 'cms_article_cover',
      filename: 'held-cover.png',
      mimeType: 'image/png',
      bytes: buildValidPngBytes(1200, 630),
      approveWithJwt: ownerJwt,
      legalHold: true,
    });

    // Delete blocked by legalHold = 1
    const delHoldRes = await app.request(
      `/api/admin/media/${media.asset.id}/delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: media.asset.version }),
      },
      bindings
    );
    expect(delHoldRes.status).toBe(400);
    await delHoldRes.arrayBuffer();

    // Clear legalHold, then publish article referencing it -> still blocked!
    const clearHold = await app.request(
      `/api/admin/media/${media.asset.id}/metadata`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: media.asset.version, legalHold: false }),
      },
      bindings
    );
    expect(clearHold.status).toBe(200);
    const afterClear = (await clearHold.json()) as { data: { asset: { version: number } } };

    const createArt = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify(articleDraftPayload('delete-guard-essay', media.asset.id)),
      },
      bindings
    );
    const created = (await createArt.json()) as {
      data: { article: { id: string }; revision: { id: string } };
    };
    const artId = created.data.article.id;
    const revId = created.data.revision.id;
    const rSub = await app.request(
      `/api/admin/articles/${artId}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 1 }),
      },
      bindings
    );
    await rSub.arrayBuffer();
    const rApp = await app.request(
      `/api/admin/articles/${artId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    await rApp.arrayBuffer();
    const rPub = await app.request(
      `/api/admin/articles/${artId}/publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 3 }),
      },
      bindings
    );
    await rPub.arrayBuffer();

    const delPubRef = await app.request(
      `/api/admin/media/${media.asset.id}/delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: afterClear.data.asset.version }),
      },
      bindings
    );
    expect(delPubRef.status).toBe(400);
    await delPubRef.arrayBuffer();

    // Unpublish article -> delete now succeeds, removes R2 object, zeroes active_bytes
    const unpub = await app.request(
      `/api/admin/articles/${artId}/unpublish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: 4, reason: 'Retiring post before deleting asset.' }),
      },
      bindings
    );
    expect(unpub.status).toBe(200);
    await unpub.arrayBuffer();

    const delOk = await app.request(
      `/api/admin/media/${media.asset.id}/delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: afterClear.data.asset.version }),
      },
      bindings
    );
    expect(delOk.status).toBe(200);
    const delJson = (await delOk.json()) as { data: { asset: { lifecycleStatus: string } } };
    expect(delJson.data.asset.lifecycleStatus).toBe('deleted');

    expect(await publicBucket.head(media.asset.objectKey)).toBeNull();
    const counter = await d1
      .prepare(`SELECT active_bytes, active_object_count FROM storage_usage_counters WHERE bucket_scope = 'public_cms'`)
      .first<{ active_bytes: number; active_object_count: number }>();
    expect(counter).toEqual({ active_bytes: 0, active_object_count: 0 });
  });

  it('4. Enforces atomic bucket quota & pending upload session caps, and cleans expired sessions + orphaned R2 objects via reconciliation', async () => {
    const { app, bindings, ownerJwt, publicBucket } = await setupMediaHarness(d1, {
      overrides: {
        MAX_PUBLIC_MEDIA_BUCKET_BYTES: '65536',
        MAX_PENDING_MEDIA_UPLOADS: '2',
      },
    });

    // Reserve 2 pending upload sessions of 32768 bytes each (fills 65536 quota & 2 pending cap)
    const initOne = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'q1.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 32768,
        }),
      },
      bindings
    );
    expect(initOne.status).toBe(201);
    const s1 = (await initOne.json()) as { data: { uploadId: string } };

    const initTwo = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'q2.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 32768,
        }),
      },
      bindings
    );
    expect(initTwo.status).toBe(201);
    const s2 = (await initTwo.json()) as { data: { uploadId: string } };

    // 3rd initiation hits quota / pending limit (409 CONFLICT) and records MEDIA_QUOTA_EXCEEDED
    const initThree = await app.request(
      '/api/admin/media/uploads',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          bucketScope: 'public_cms',
          category: 'cms_article_cover',
          originalFilename: 'q3.png',
          declaredMimeType: 'image/png',
          declaredMaxBytes: 1024,
        }),
      },
      bindings
    );
    expect(initThree.status).toBe(409);
    await initThree.arrayBuffer();

    const quotaAudit = await d1
      .prepare(`SELECT event_type, outcome FROM audit_logs WHERE event_type = 'MEDIA_QUOTA_EXCEEDED'`)
      .first<{ event_type: string; outcome: string }>();
    expect(quotaAudit).toEqual({ event_type: 'MEDIA_QUOTA_EXCEEDED', outcome: 'deny' });

    // Seed an expired session + orphaned R2 object directly, then verify dryRun=true vs dryRun=false
    await d1
      .prepare(`UPDATE media_upload_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id IN (?, ?)`)
      .bind(s1.data.uploadId, s2.data.uploadId)
      .run();

    await publicBucket.put('orphan/untracked-object.png', buildValidPngBytes(100, 100));

    const dryRunRes = await app.request(
      '/api/admin/media/reconcile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ bucketScope: 'public_cms', dryRun: true, maxItemsPerBucket: 50 }),
      },
      bindings
    );
    expect(dryRunRes.status).toBe(200);
    const dryJson = (await dryRunRes.json()) as {
      data: {
        dryRun: boolean;
        buckets: Array<{
          expiredSessionsFound: number;
          expiredSessionsCleaned: number;
          orphanedR2ObjectsFound: number;
          orphanedR2ObjectsDeleted: number;
        }>;
      };
    };
    expect(dryJson.data.dryRun).toBe(true);
    expect(dryJson.data.buckets[0]?.expiredSessionsFound).toBe(2);
    expect(dryJson.data.buckets[0]?.expiredSessionsCleaned).toBe(0);
    expect(dryJson.data.buckets[0]?.orphanedR2ObjectsFound).toBe(1);
    expect(dryJson.data.buckets[0]?.orphanedR2ObjectsDeleted).toBe(0);

    // Apply reconciliation (dryRun: false)
    const applyRes = await app.request(
      '/api/admin/media/reconcile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ bucketScope: 'public_cms', dryRun: false, maxItemsPerBucket: 50 }),
      },
      bindings
    );
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      data: {
        buckets: Array<{
          expiredSessionsCleaned: number;
          orphanedR2ObjectsDeleted: number;
          recomputedReservedBytes: number;
          recomputedPendingSessionCount: number;
        }>;
      };
    };
    expect(applyJson.data.buckets[0]?.expiredSessionsCleaned).toBe(2);
    expect(applyJson.data.buckets[0]?.orphanedR2ObjectsDeleted).toBe(1);
    expect(applyJson.data.buckets[0]?.recomputedReservedBytes).toBe(0);
    expect(applyJson.data.buckets[0]?.recomputedPendingSessionCount).toBe(0);
    expect(await publicBucket.head('orphan/untracked-object.png')).toBeNull();
  });
});
