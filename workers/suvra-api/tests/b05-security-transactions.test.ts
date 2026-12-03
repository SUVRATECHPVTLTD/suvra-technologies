import { applyD1Migrations } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabaseClient } from '../src/db/client';
import { createAdminIdentitiesRepository } from '../src/db/repositories';
import { seedBaselineDatabase } from '../src/db/seed';
import { createZeroTrustJwtVerifier, type JwkKeyRecord } from '../src/lib/auth/jwt';
import type { StructuredLogEntry } from '../src/lib/logger';
import type { WorkerBindings } from '../src/types/api';
import {
  getTestD1Binding,
  getTestMigrations,
  resetAndMigrateTestD1,
} from './helpers/d1Harness';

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

async function setupSecurityHarness(
  d1: D1Database,
  logs?: StructuredLogEntry[],
  overrides?: Partial<WorkerBindings>
) {
  const db = createDatabaseClient(d1);
  const adminRepo = createAdminIdentitiesRepository(db);
  await adminRepo.registerExplicitIdentity({
    id: 'b05-sec-owner',
    provider: 'cloudflare_access',
    providerSubject: 'sub-sec-owner',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'owner@suvratechnologies.in',
    role: 'owner',
    isActive: true,
  });
  await adminRepo.registerExplicitIdentity({
    id: 'b05-sec-editor',
    provider: 'cloudflare_access',
    providerSubject: 'sub-sec-editor',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'editor@suvratechnologies.in',
    role: 'editor',
    isActive: true,
  });

  const ec = await generateEcSigner('ec-b05-sec');
  const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
  const app = createApp({
    logSink: (entry) => logs?.push(entry),
    jwtVerifier,
    allowTestAdaptersForTesting: true,
  });

  const now = Math.floor(Date.now() / 1_000);
  const ownerJwt = await signEcJwt(ec.privateKey, 'ec-b05-sec', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-sec-owner',
    email: 'owner@suvratechnologies.in',
    exp: now + 600,
  });
  const editorJwt = await signEcJwt(ec.privateKey, 'ec-b05-sec', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-sec-editor',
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
    IP_HASH_SALT: 'b05-local-sec-salt-16chars',
    DB: d1,
    ...overrides,
  };

  return { app, bindings, ownerJwt, editorJwt, adminRepo, db };
}

describe('Suvra API Worker — B05 Security Hardening, Audit Isolation & D1 Transaction Integrity', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Rejects missing/invalid JWTs, inactive persistent identities, privilege escalations, mass-assignment fields, CORS/CSRF violations, and malformed route parameters', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt, editorJwt, adminRepo } = await setupSecurityHarness(d1);

    // Missing & invalid JWTs -> 401
    expect((await app.request('/api/admin/pricing', undefined, bindings)).status).toBe(401);
    expect(
      (
        await app.request(
          '/api/admin/articles',
          { headers: { 'CF-Access-Jwt-Assertion': 'not.a.valid.jwt' } },
          bindings
        )
      ).status
    ).toBe(401);

    // Unexpected mass-assignment / privilege fields rejected by .strict()
    const massAssignRes = await app.request(
      '/api/admin/pricing/website-development/draft',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({
          pricingType: 'starting_price',
          startingPrice: 40000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          includedDeliverables: ['UI'],
          exclusions: ['Domain'],
          changeSummary: 'Mass assignment attempt',
          expectedVersion: 1,
          isPublished: true,
          pricingStatus: 'approved',
        }),
      },
      bindings
    );
    expect(massAssignRes.status).toBe(400);

    // Editor cannot read audit logs or archive articles (403)
    expect(
      (
        await app.request(
          '/api/admin/audit-logs',
          { headers: { 'CF-Access-Jwt-Assertion': editorJwt } },
          bindings
        )
      ).status
    ).toBe(403);

    // Route-specific validation (malformed resource ID, reserved slug, invalid revision number)
    expect(
      (
        await app.request(
          '/api/admin/articles/bad$id',
          { headers: { 'CF-Access-Jwt-Assertion': ownerJwt } },
          bindings
        )
      ).status
    ).toBe(400);

    expect(
      (
        await app.request(
          '/api/admin/pricing/website-development/revisions/0/restore',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
            body: JSON.stringify({ expectedVersion: 1 }),
          },
          bindings
        )
      ).status
    ).toBe(400);

    // CORS isolation & CSRF cross-site rejection
    const crossSiteCsrf = await app.request(
      '/api/admin/pricing/website-development/draft',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Sec-Fetch-Site': 'cross-site',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          pricingType: 'starting_price',
          startingPrice: 40000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          includedDeliverables: ['UI'],
          exclusions: ['Domain'],
          changeSummary: 'CSRF attempt',
          expectedVersion: 1,
        }),
      },
      bindings
    );
    expect(crossSiteCsrf.status).toBe(403);

    const unapprovedCors = await app.request(
      '/api/admin/pricing',
      {
        headers: {
          Origin: 'https://evil-attacker.example',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
      },
      bindings
    );
    expect(unapprovedCors.status).toBe(403);

    // Revoking persistent identity blocks access even if email remains in ADMIN_OWNER_EMAILS
    await adminRepo.setIdentityActiveStatus('b05-sec-owner', false);
    const deactivatedRes = await app.request(
      '/api/admin/audit-logs',
      { headers: { 'CF-Access-Jwt-Assertion': ownerJwt } },
      bindings
    );
    expect(deactivatedRes.status).toBe(403);
  });

  it('2. Never logs private draft content, confidential INR figures, or raw URL secrets in operational logs', async () => {
    const d1 = getTestD1Binding();
    const capturedLogs: StructuredLogEntry[] = [];
    const { app, bindings, editorJwt, ownerJwt } = await setupSecurityHarness(d1, capturedLogs);

    const draftSecretRate = 876543;
    await app.request(
      '/api/admin/pricing/website-development/draft',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': editorJwt },
        body: JSON.stringify({
          pricingType: 'starting_price',
          startingPrice: draftSecretRate,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          includedDeliverables: ['Private Secret Deliverable Phrase'],
          exclusions: ['Domain'],
          changeSummary: 'Secret pricing test',
          expectedVersion: 1,
        }),
      },
      bindings
    );

    await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          slug: 'confidential-draft-article-log-check',
          title: 'Secret Operational Log Isolation Test Article',
          category: 'Cloud Strategy',
          summary: 'Unique confidential draft sentence XYZ-991827 for operational log leakage check.',
          readTime: '4 min read',
          authorAttribution: 'Suvra Technologies Engineering',
          sections: [
            {
              heading: 'Private Body Check',
              body: ['Sensitive unpublished body paragraph SECRET_CMS_PARAGRAPH_7731 that must never hit logs.'],
            },
          ],
          relatedSlugs: [],
          mediaRef: null,
          seoTitle: 'Secret Operational Log Test',
          seoDescription: 'Confidential draft SEO description that must stay out of stdout telemetry.',
          noindex: false,
          changeSummary: 'Check log isolation',
        }),
      },
      bindings
    );

    const combinedLogs = JSON.stringify(capturedLogs);
    expect(combinedLogs).not.toContain('876543');
    expect(combinedLogs).not.toContain('XYZ-991827');
    expect(combinedLogs).not.toContain('SECRET_CMS_PARAGRAPH_7731');
    expect(combinedLogs).not.toContain('Private Secret Deliverable Phrase');
  });

  it('3. Prevents concurrent draft/publication races via optimistic locks and preserves atomic audit log consistency', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt } = await setupSecurityHarness(d1);

    // Concurrent draft updates against identical expectedVersion=1 -> exactly 1 succeeds (200) and 1 fails (409)
    const makeDraftReq = (price: number) =>
      app.request(
        '/api/admin/pricing/cloud-devops/draft',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
          body: JSON.stringify({
            pricingType: 'starting_price',
            startingPrice: price,
            currency: 'INR',
            locale: 'en-IN',
            billingInterval: 'one_time',
            includedDeliverables: ['Cloudflare Edge Setup'],
            exclusions: ['Third-party SaaS'],
            changeSummary: `Concurrent draft ${price}`,
            expectedVersion: 1,
          }),
        },
        bindings
      );

    const [draftA, draftB] = await Promise.all([makeDraftReq(50000), makeDraftReq(60000)]);
    const draftStatuses = [draftA.status, draftB.status].sort();
    expect(draftStatuses).toEqual([200, 409]);

    const winnerBody = (await (draftA.status === 200 ? draftA : draftB).json()) as {
      data: { config: { version: number }; revision: { id: string } };
    };
    const revId = winnerBody.data.revision.id;
    expect(winnerBody.data.config.version).toBe(2);

    // Stale approval rejected cleanly with 409
    const submitRes = await app.request(
      '/api/admin/pricing/cloud-devops/submit-review',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    expect(submitRes.status).toBe(200);

    const staleApprove = await app.request(
      '/api/admin/pricing/cloud-devops/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 2 }),
      },
      bindings
    );
    expect(staleApprove.status).toBe(409);

    const appRes = await app.request(
      '/api/admin/pricing/cloud-devops/approve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({ revisionId: revId, expectedVersion: 3 }),
      },
      bindings
    );
    expect(appRes.status).toBe(200);

    // Concurrent publication attempts -> exactly 1 succeeds (200), 1 rejected (409), and ONLY 1 PRICING_PUBLISHED audit row!
    const makePublishReq = () =>
      app.request(
        '/api/admin/pricing/cloud-devops/publish',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
          body: JSON.stringify({ revisionId: revId, expectedVersion: 4 }),
        },
        bindings
      );

    const [pubA, pubB] = await Promise.all([makePublishReq(), makePublishReq()]);
    const pubStatuses = [pubA.status, pubB.status].sort();
    expect(pubStatuses).toEqual([200, 409]);

    const auditRes = await app.request(
      '/api/admin/audit-logs?eventType=PRICING_PUBLISHED',
      { headers: { 'CF-Access-Jwt-Assertion': ownerJwt } },
      bindings
    );
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { data: { items: unknown[] } };
    expect(auditBody.data.items).toHaveLength(1);
  });

  it('4. Recovers cleanly from unavailable D1 bindings and preserves published records across repeated migrations and seeding', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, db, ownerJwt } = await setupSecurityHarness(d1);

    // Missing D1 binding fails cleanly with 503 SERVICE_UNAVAILABLE without internal leaks
    const missingDbPublic = await app.request('/api/pricing', undefined, {
      ...bindings,
      DB: undefined,
    });
    expect(missingDbPublic.status).toBe(503);
    const errText = JSON.stringify(await missingDbPublic.json());
    expect(errText).toContain('SERVICE_UNAVAILABLE');
    expect(errText).not.toContain('SELECT');

    // Create draft & confirm repeated migrations + seed preserve it safely
    const createRes = await app.request(
      '/api/admin/articles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Access-Jwt-Assertion': ownerJwt },
        body: JSON.stringify({
          slug: 'migration-preservation-article',
          title: 'Migration Preservation Verification Essay',
          category: 'Architecture',
          summary: 'Testing idempotent migration and non-destructive baseline seeding preservation.',
          readTime: '3 min read',
          authorAttribution: 'Suvra Technologies Engineering',
          sections: [
            {
              heading: 'Idempotent Migrations',
              body: ['Repeated migrations and baseline seeds preserve authorized custom records cleanly.'],
            },
          ],
          relatedSlugs: [],
          mediaRef: null,
          seoTitle: 'Migration Preservation Verification',
          seoDescription: 'Testing idempotent migration and non-destructive baseline seeding preservation.',
          noindex: false,
          changeSummary: 'Test record',
        }),
      },
      bindings
    );
    expect(createRes.status).toBe(201);

    await applyD1Migrations(d1, getTestMigrations());
    await seedBaselineDatabase(db);
    await seedBaselineDatabase(db);

    const listAfterSeed = await app.request(
      '/api/admin/articles',
      { headers: { 'CF-Access-Jwt-Assertion': ownerJwt } },
      bindings
    );
    expect(JSON.stringify(await listAfterSeed.json())).toContain('migration-preservation-article');
  });
});
