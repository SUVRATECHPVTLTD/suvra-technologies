import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabaseClient } from '../src/db/client';
import { createAdminIdentitiesRepository } from '../src/db/repositories';
import { createZeroTrustJwtVerifier, type JwkKeyRecord } from '../src/lib/auth/jwt';
import type { WorkerBindings } from '../src/types/api';
import { getTestD1Binding, resetAndMigrateTestD1 } from './helpers/d1Harness';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generateEcSigner(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const publicJwk: JwkKeyRecord = {
    ...exported,
    kty: 'EC',
    crv: 'P-256',
    kid,
    alg: 'ES256',
    use: 'sig',
  };
  return { privateKey: pair.privateKey, publicJwk };
}

async function signEcJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>
): Promise<string> {
  const headerSeg = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }))
  );
  const payloadSeg = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const input = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, input);
  return `${headerSeg}.${payloadSeg}.${toBase64Url(new Uint8Array(sig))}`;
}

async function setupCmsHarness(d1: D1Database, overrides?: Partial<WorkerBindings>) {
  const db = createDatabaseClient(d1);
  const adminRepo = createAdminIdentitiesRepository(db);
  await adminRepo.registerExplicitIdentity({
    id: 'b05-cms-owner',
    provider: 'cloudflare_access',
    providerSubject: 'sub-cms-owner',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'owner@suvratechnologies.in',
    role: 'owner',
    isActive: true,
  });
  await adminRepo.registerExplicitIdentity({
    id: 'b05-cms-editor',
    provider: 'cloudflare_access',
    providerSubject: 'sub-cms-editor',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'editor@suvratechnologies.in',
    role: 'editor',
    isActive: true,
  });

  const ec = await generateEcSigner('ec-b05-cms');
  const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
  const app = createApp({
    logSink: () => {},
    jwtVerifier,
    allowTestAdaptersForTesting: true,
  });

  const now = Math.floor(Date.now() / 1_000);
  const ownerJwt = await signEcJwt(ec.privateKey, 'ec-b05-cms', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-cms-owner',
    email: 'owner@suvratechnologies.in',
    exp: now + 600,
  });
  const editorJwt = await signEcJwt(ec.privateKey, 'ec-b05-cms', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-cms-editor',
    email: 'editor@suvratechnologies.in',
    exp: now + 600,
  });

  const bindings: WorkerBindings = {
    APP_ENV: 'local',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    ADMIN_ALLOWED_ORIGINS: 'http://localhost:3000',
    ENABLE_PUBLIC_CMS_API: 'true',
    ENABLE_PRICING_PUBLICATION: 'true',
    ENFORCE_ZERO_TRUST: 'true',
    CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies.in',
    IP_HASH_SALT: 'b05-local-cms-salt-16chars',
    DB: d1,
    ...overrides,
  };

  return { app, bindings, ownerJwt, editorJwt };
}

function buildValidArticleDraft(slug: string, overrides?: Record<string, unknown>) {
  return {
    slug,
    title: 'Zero-Egress Edge Engineering Notes for Distributed Systems',
    category: 'Architecture',
    summary:
      'Detailed architectural guide covering edge stateless verification and immutable snapshots.',
    readTime: '6 min read',
    authorAttribution: 'Suvra Technologies Engineering',
    sections: [
      {
        heading: 'Immutable Snapshot Separation',
        body: [
          'Separating editorial draft revisions from immutable published snapshots ensures draft changes never leak prematurely.',
        ],
      },
    ],
    relatedSlugs: ['designing-backend-ready-frontends'],
    mediaRef: null,
    seoTitle: 'Zero-Egress Edge Engineering Notes — Suvra Technologies',
    seoDescription:
      'Architectural guide covering edge verification and immutable snapshot workflows for distributed systems.',
    noindex: false,
    changeSummary: 'Initial technical article draft',
    ...overrides,
  };
}

describe('Suvra API Worker — B05 CMS Articles, Case Studies & Client Authorization Safeguards', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Enforces CMS activation gate, creates drafts cleanly, blocks duplicate slugs, and rejects unsafe HTML/JS markup', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, editorJwt } = await setupCmsHarness(d1);

    // Public endpoints return 503 when ENABLE_PUBLIC_CMS_API === 'false'
    const disabledArticles = await app.request('/api/articles', undefined, {
      ...bindings,
      ENABLE_PUBLIC_CMS_API: 'false',
    });
    expect(disabledArticles.status).toBe(503);

    const disabledCases = await app.request('/api/case-studies', undefined, {
      ...bindings,
      ENABLE_PUBLIC_CMS_API: 'false',
    });
    expect(disabledCases.status).toBe(503);

    // Seeded baseline returns 4 articles and 4 concept case studies with preserved labels
    const baseArticles = await app.request('/api/articles', undefined, bindings);
    expect(baseArticles.status).toBe(200);
    expect(baseArticles.headers.get('cache-control')).toBe('no-store');
    expect(((await baseArticles.json()) as { data: { items: unknown[] } }).data.items).toHaveLength(4);

    // Reject unsafe script / XSS payload in article summary
    const xssCreate = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify(
          buildValidArticleDraft('xss-probe-article', {
            summary: 'Dangerous summary containing <script>alert(1)</script> injection.',
          })
        ),
      },
      bindings
    );
    expect(xssCreate.status).toBe(400);

    // Create valid draft article
    const createRes = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify(buildValidArticleDraft('edge-snapshot-architecture')),
      },
      bindings
    );
    expect(createRes.status).toBe(201);

    // Duplicate slug rejected with 409 CONFLICT
    const dupRes = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify(buildValidArticleDraft('edge-snapshot-architecture')),
      },
      bindings
    );
    expect(dupRes.status).toBe(409);

    // Draft article stays strictly excluded from public list and detail (404)
    const draftDetailPublic = await app.request(
      '/api/articles/edge-snapshot-architecture',
      undefined,
      bindings
    );
    expect(draftDetailPublic.status).toBe(404);
  });

  it('2. Executes article review, Owner approval/publication, published immutability, revision restore, and archive lifecycle', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt, editorJwt } = await setupCmsHarness(d1);

    const createRes = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify(buildValidArticleDraft('revision-lifecycle-essay')),
      },
      bindings
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { article: { id: string; version: number }; revision: { id: string } };
    };
    const articleId = created.data.article.id;
    const rev1Id = created.data.revision.id;

    // Submit for review (v1 -> v2)
    const subRes = await app.request(
      `/api/admin/articles/${articleId}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 1 }),
      },
      bindings
    );
    expect(subRes.status).toBe(200);

    // Editor cannot approve or publish (403)
    const edApprove = await app.request(
      `/api/admin/articles/${articleId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 2 }),
      },
      bindings
    );
    expect(edApprove.status).toBe(403);

    // Owner approves (v2 -> v3) & publishes (v3 -> v4)
    const owApprove = await app.request(
      `/api/admin/articles/${articleId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 2 }),
      },
      bindings
    );
    expect(owApprove.status).toBe(200);

    const owPublish = await app.request(
      `/api/admin/articles/${articleId}/publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 3 }),
      },
      bindings
    );
    expect(owPublish.status).toBe(200);

    // Public article detail returns v1 published content with derived canonical path
    const pubDetail = await app.request(
      '/api/articles/revision-lifecycle-essay',
      undefined,
      bindings
    );
    expect(pubDetail.status).toBe(200);
    const pubJson = (await pubDetail.json()) as {
      data: { article: { title: string; canonicalPath: string } };
    };
    expect(pubJson.data.article.title).toBe(
      'Zero-Egress Edge Engineering Notes for Distributed Systems'
    );
    expect(pubJson.data.article.canonicalPath).toBe('/blog/revision-lifecycle-essay');

    // Editor saves v2 draft -> public detail MUST remain immutable v1 title!
    const editV2 = await app.request(
      `/api/admin/articles/${articleId}/draft`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({
          title: 'UNPUBLISHED V2 DRAFT TITLE DO NOT LEAK',
          category: 'Architecture',
          summary:
            'Draft v2 summary that must never leak to public API until approved and published.',
          readTime: '7 min read',
          authorAttribution: 'Suvra Technologies Engineering',
          sections: [
            {
              heading: 'Draft Heading Two',
              body: ['Updated body text awaiting review and founder sign-off.'],
            },
          ],
          relatedSlugs: [],
          mediaRef: null,
          seoTitle: 'Draft V2 Title',
          seoDescription: 'Updated SEO description for draft revision two awaiting approval.',
          noindex: false,
          changeSummary: 'Created draft revision 2',
          expectedVersion: 4,
        }),
      },
      bindings
    );
    expect(editV2.status).toBe(200);

    const pubStillV1 = await app.request(
      '/api/articles/revision-lifecycle-essay',
      undefined,
      bindings
    );
    const pubStillText = JSON.stringify(await pubStillV1.json());
    expect(pubStillText).toContain('Zero-Egress Edge Engineering Notes');
    expect(pubStillText).not.toContain('UNPUBLISHED V2 DRAFT TITLE');

    // Restore revision 1 creates NEW draft revision 3 requiring approval (does NOT auto-publish!)
    const restoreRes = await app.request(
      `/api/admin/articles/${articleId}/revisions/1/restore`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ expectedVersion: 5 }),
      },
      bindings
    );
    expect(restoreRes.status).toBe(200);
    const restoredJson = (await restoreRes.json()) as {
      data: { article: { version: number }; revision: { revisionNumber: number; reviewStatus: string } };
    };
    expect(restoredJson.data.revision.revisionNumber).toBe(3);
    expect(restoredJson.data.revision.reviewStatus).toBe('draft');

    // Owner archives article -> excluded from public detail (404) & public list
    const archiveRes = await app.request(
      `/api/admin/articles/${articleId}/archive`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ expectedVersion: restoredJson.data.article.version }),
      },
      bindings
    );
    expect(archiveRes.status).toBe(200);

    const afterArchive = await app.request(
      '/api/articles/revision-lifecycle-essay',
      undefined,
      bindings
    );
    expect(afterArchive.status).toBe(404);
  });

  it('3. Preserves concept labels, enforces verified client authorization before publishing real client work, hides private evidence, and withdraws immediately on revocation', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt, editorJwt } = await setupCmsHarness(d1);

    // Seeded concept projects preserve 'Concept Demonstration' / 'Architecture Blueprint'
    const baseCases = await app.request('/api/case-studies', undefined, bindings);
    expect(baseCases.status).toBe(200);
    const baseJson = (await baseCases.json()) as {
      data: { items: Array<{ label: string; isConcept: boolean }> };
    };
    expect(baseJson.data.items).toHaveLength(4);
    for (const c of baseJson.data.items) {
      expect(c.isConcept).toBe(true);
      expect(['Concept Demonstration', 'Architecture Blueprint']).toContain(c.label);
    }

    // Create an authorized_client_project WITHOUT a client authorization record
    const createClientCase = await app.request(
      '/api/admin/case-studies',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({
          slug: 'enterprise-erp-client-study',
          title: 'Authorized Enterprise Logistics ERP Migration',
          category: 'Enterprise Systems',
          projectClassification: 'authorized_client_project',
          summary:
            'Real client logistics workflow transformation delivered with modular domain APIs.',
          challenge:
            'Disjointed regional warehouse spreadsheets caused reconciliation delays across hubs.',
          approach:
            'Built an edge-authenticated logistics platform with audit-logged dispatch checkpoints.',
          implementation: [
            'Role-scoped operator dashboard',
            'Automated CSV reconciliation pipeline',
          ],
          intendedOutcomes: ['Unified warehouse tracking across three distribution centers'],
          stack: ['TypeScript', 'Cloudflare Workers', 'D1'],
          mediaRef: null,
          clientAuthorizationId: null,
          seoTitle: 'Enterprise Logistics ERP Migration — Suvra Technologies',
          seoDescription:
            'Verified client logistics platform transformation by Suvra Technologies.',
          noindex: false,
          changeSummary: 'Create real client case study draft',
        }),
      },
      bindings
    );
    expect(createClientCase.status).toBe(201);
    const createdCase = (await createClientCase.json()) as {
      data: { caseStudy: { id: string; version: number }; revision: { id: string } };
    };
    const caseId = createdCase.data.caseStudy.id;
    const revId = createdCase.data.revision.id;

    // Submit review (v1 -> v2)
    await app.request(
      `/api/admin/case-studies/${caseId}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 1 }),
      },
      bindings
    );

    // Owner CANNOT approve without verified client authorization record!
    const unauthApprove = await app.request(
      `/api/admin/case-studies/${caseId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    expect(unauthApprove.status).toBe(400);

    // Editor CANNOT create client authorization (403 FORBIDDEN)
    const editorCreateAuth = await app.request(
      `/api/admin/case-studies/${caseId}/authorizations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({
          clientReference: 'Synthetic Client Logistics Ref',
          authorizationScope: 'public_case_study',
          verifyImmediately: true,
          internalEvidenceRef: 'CONFIDENTIAL-CONTRACT-REF-882',
        }),
      },
      bindings
    );
    expect(editorCreateAuth.status).toBe(403);

    // Owner records verified client authorization
    const createAuth = await app.request(
      `/api/admin/case-studies/${caseId}/authorizations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          clientReference: 'Synthetic Client Logistics Ref',
          authorizationScope: 'public_case_study',
          verifyImmediately: true,
          internalEvidenceRef: 'CONFIDENTIAL-CONTRACT-REF-882',
        }),
      },
      bindings
    );
    expect(createAuth.status).toBe(201);
    const authData = (await createAuth.json()) as {
      data: { authorization: { id: string; internalEvidenceRef: string } };
    };
    const authId = authData.data.authorization.id;

    // Editor inspecting GET /admin/case-studies/:id sees REDACTED evidence ref; Owner sees actual ref
    const editorView = await app.request(
      `/api/admin/case-studies/${caseId}`,
      { headers: { 'CF-Access-Jwt-Assertion': editorJwt } },
      bindings
    );
    expect(editorView.status).toBe(200);
    const editorViewText = JSON.stringify(await editorView.json());
    expect(editorViewText).not.toContain('CONFIDENTIAL-CONTRACT-REF-882');
    expect(editorViewText).toContain('[OWNER_RESTRICTED]');

    // Update draft to bind clientAuthorizationId, re-submit, approve, and publish
    const bindDraft = await app.request(
      `/api/admin/case-studies/${caseId}/draft`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          title: 'Authorized Enterprise Logistics ERP Migration',
          category: 'Enterprise Systems',
          projectClassification: 'authorized_client_project',
          summary:
            'Real client logistics workflow transformation delivered with modular domain APIs.',
          challenge:
            'Disjointed regional warehouse spreadsheets caused reconciliation delays across hubs.',
          approach:
            'Built an edge-authenticated logistics platform with audit-logged dispatch checkpoints.',
          implementation: [
            'Role-scoped operator dashboard',
            'Automated CSV reconciliation pipeline',
          ],
          intendedOutcomes: ['Unified warehouse tracking across three distribution centers'],
          stack: ['TypeScript', 'Cloudflare Workers', 'D1'],
          mediaRef: null,
          clientAuthorizationId: authId,
          seoTitle: 'Enterprise Logistics ERP Migration — Suvra Technologies',
          seoDescription:
            'Verified client logistics platform transformation by Suvra Technologies.',
          noindex: false,
          changeSummary: 'Bind verified client authorization',
          expectedVersion: 2,
        }),
      },
      bindings
    );
    expect(bindDraft.status).toBe(200);
    const bindJson = (await bindDraft.json()) as {
      data: { caseStudy: { version: number }; revision: { id: string } };
    };
    const boundRevId = bindJson.data.revision.id;
    let ver = bindJson.data.caseStudy.version;

    await app.request(
      `/api/admin/case-studies/${caseId}/submit-review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: boundRevId, expectedVersion: ver }),
      },
      bindings
    );
    ver += 1;

    const appRes = await app.request(
      `/api/admin/case-studies/${caseId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: boundRevId, expectedVersion: ver }),
      },
      bindings
    );
    expect(appRes.status).toBe(200);
    ver += 1;

    const pubRes = await app.request(
      `/api/admin/case-studies/${caseId}/publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: boundRevId, expectedVersion: ver }),
      },
      bindings
    );
    expect(pubRes.status).toBe(200);

    // Public detail succeeds WITHOUT leaking internalEvidenceRef or clientAuthorizationId
    const pubDetail = await app.request(
      '/api/case-studies/enterprise-erp-client-study',
      undefined,
      bindings
    );
    expect(pubDetail.status).toBe(200);
    const pubDetailText = JSON.stringify(await pubDetail.json());
    expect(pubDetailText).toContain('Authorized Client Project');
    expect(pubDetailText).not.toContain('CONFIDENTIAL-CONTRACT-REF-882');
    expect(pubDetailText).not.toContain('internalEvidenceRef');

    // Revoking authorization immediately withdraws published client project from public endpoints!
    const revokeRes = await app.request(
      `/api/admin/case-studies/${caseId}/authorizations/${authId}/revoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revocationReason: 'Client requested confidentiality withdrawal' }),
      },
      bindings
    );
    expect(revokeRes.status).toBe(200);

    const withdrawnDetail = await app.request(
      '/api/case-studies/enterprise-erp-client-study',
      undefined,
      bindings
    );
    expect(withdrawnDetail.status).toBe(404);

    const listAfterWithdraw = await app.request('/api/case-studies', undefined, bindings);
    const listText = JSON.stringify(await listAfterWithdraw.json());
    expect(listText).not.toContain('enterprise-erp-client-study');
  });
});
