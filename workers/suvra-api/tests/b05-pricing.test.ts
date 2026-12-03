import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabaseClient } from '../src/db/client';
import { VERIFIED_SERVICE_SLUGS } from '../src/db/constants';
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

async function setupPricingHarness(d1: D1Database, overrides?: Partial<WorkerBindings>) {
  const db = createDatabaseClient(d1);
  const adminRepo = createAdminIdentitiesRepository(db);
  await adminRepo.registerExplicitIdentity({
    id: 'b05-owner-01',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b05-owner',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'owner@suvratechnologies.in',
    role: 'owner',
    isActive: true,
  });
  await adminRepo.registerExplicitIdentity({
    id: 'b05-editor-01',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b05-editor',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'editor@suvratechnologies.in',
    role: 'editor',
    isActive: true,
  });

  const ec = await generateEcSigner('ec-b05-pricing');
  const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
  const app = createApp({
    logSink: () => {},
    jwtVerifier,
    allowTestAdaptersForTesting: true,
  });

  const now = Math.floor(Date.now() / 1_000);
  const ownerJwt = await signEcJwt(ec.privateKey, 'ec-b05-pricing', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b05-owner',
    email: 'owner@suvratechnologies.in',
    exp: now + 600,
  });
  const editorJwt = await signEcJwt(ec.privateKey, 'ec-b05-pricing', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b05-editor',
    email: 'editor@suvratechnologies.in',
    exp: now + 600,
  });

  const bindings: WorkerBindings = {
    APP_ENV: 'local',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    ADMIN_ALLOWED_ORIGINS: 'http://localhost:3000',
    ENABLE_PRICING_PUBLICATION: 'true',
    ENABLE_PUBLIC_CMS_API: 'true',
    ENFORCE_ZERO_TRUST: 'true',
    CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies.in',
    IP_HASH_SALT: 'b05-local-pricing-salt-16ch',
    DB: d1,
    ...overrides,
  };

  return { app, bindings, ownerJwt, editorJwt };
}

describe('Suvra API Worker — B05 Service Pricing Management, Confidentiality & Approval Workflow', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Preserves fourteen baseline unpublished INR records and fails closed on public pricing when disabled or unpublished', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt } = await setupPricingHarness(d1, {
      ENABLE_PRICING_PUBLICATION: 'false',
    });

    const adminList = await app.request(
      '/api/admin/pricing',
      { headers: { 'CF-Access-Jwt-Assertion': ownerJwt } },
      bindings
    );
    expect(adminList.status).toBe(200);
    expect(adminList.headers.get('cache-control')).toBe('no-store');
    const adminBody = (await adminList.json()) as {
      data: {
        items: Array<{
          serviceId: string;
          currency: string;
          startingPrice: number | null;
          pricingStatus: string;
          isPublished: number | boolean;
        }>;
      };
    };

    expect(adminBody.data.items).toHaveLength(VERIFIED_SERVICE_SLUGS.length);
    for (const item of adminBody.data.items) {
      expect(item.currency).toBe('INR');
      expect(item.startingPrice).toBeNull();
      expect(item.pricingStatus).toBe('unpublished');
      expect(item.isPublished).toBe(0);
    }

    const publicList = await app.request('/api/pricing', undefined, bindings);
    expect(publicList.status).toBe(200);
    expect(publicList.headers.get('cache-control')).toBe('no-store');
    expect(await publicList.json()).toEqual({
      success: true,
      data: {
        publicationEnabled: false,
        mode: 'published_only',
        currency: 'INR',
        locale: 'en-IN',
        services: [],
      },
    });

    const publicSingle = await app.request('/api/pricing/website-development', undefined, bindings);
    expect(publicSingle.status).toBe(200);
    const singleJson = (await publicSingle.json()) as {
      data: { published: boolean; startingPrice: number | null; displayLabel: string };
    };
    expect(singleJson.data.published).toBe(false);
    expect(singleJson.data.startingPrice).toBeNull();
    expect(singleJson.data.displayLabel).toBe('Custom Pricing');
  });

  it('2. Enforces strict INR currency, positive integer bounds, and interval compatibility on draft pricing edits', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, editorJwt } = await setupPricingHarness(d1);

    const invalidCases: Array<{ name: string; body: Record<string, unknown> }> = [
      {
        name: 'non-INR USD currency',
        body: {
          pricingType: 'starting_price',
          startingPrice: 45000,
          currency: 'USD',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: '4 weeks',
          includedDeliverables: ['Responsive build'],
          exclusions: ['Domain fee'],
          changeSummary: 'Attempt USD price',
          expectedVersion: 1,
        },
      },
      {
        name: 'negative amount',
        body: {
          pricingType: 'starting_price',
          startingPrice: -1500,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: '4 weeks',
          includedDeliverables: ['Responsive build'],
          exclusions: ['Domain fee'],
          changeSummary: 'Attempt negative amount',
          expectedVersion: 1,
        },
      },
      {
        name: 'fractional paise amount',
        body: {
          pricingType: 'fixed_project',
          startingPrice: 25000.5,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: '4 weeks',
          includedDeliverables: ['Responsive build'],
          exclusions: ['Domain fee'],
          changeSummary: 'Attempt fractional amount',
          expectedVersion: 1,
        },
      },
      {
        name: 'incompatible billing interval',
        body: {
          pricingType: 'monthly_retainer',
          startingPrice: 25000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: 'Monthly',
          includedDeliverables: ['Retainer'],
          exclusions: ['Ad spend'],
          changeSummary: 'Attempt incompatible interval',
          expectedVersion: 1,
        },
      },
      {
        name: 'numeric price on custom_quotation',
        body: {
          pricingType: 'custom_quotation',
          startingPrice: 10000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'custom',
          estimatedDuration: 'Custom',
          includedDeliverables: ['Discovery'],
          exclusions: ['Hardware'],
          changeSummary: 'Attempt numeric price on custom_quotation',
          expectedVersion: 1,
        },
      },
    ];

    for (const c of invalidCases) {
      const res = await app.request(
        '/api/admin/pricing/website-development/draft',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'CF-Access-Jwt-Assertion': editorJwt,
          },
          body: JSON.stringify(c.body),
        },
        bindings
      );
      expect(res.status, `Expected 400 for ${c.name}`).toBe(400);
    }
  });

  it('3. Runs full draft -> submit -> Editor denial -> Owner approve -> Owner publish -> draft isolation -> unpublish lifecycle', async () => {
    const d1 = getTestD1Binding();
    const { app, bindings, ownerJwt, editorJwt } = await setupPricingHarness(d1);

    // Editor saves draft v1 (version becomes 2)
    const draftRes = await app.request(
      '/api/admin/pricing/website-development/draft',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          pricingType: 'starting_price',
          startingPrice: 45000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: '3-5 weeks',
          includedDeliverables: ['Responsive UI', 'SEO Foundations'],
          exclusions: ['Domain renewal'],
          changeSummary: 'Initial INR starting rate draft for review',
          expectedVersion: 1,
        }),
      },
      bindings
    );
    expect(draftRes.status).toBe(200);
    const draftJson = (await draftRes.json()) as {
      data: { config: { version: number }; revision: { id: string; revisionNumber: number; reviewStatus: string } };
    };
    const rev1Id = draftJson.data.revision.id;
    expect(draftJson.data.config.version).toBe(2);
    expect(draftJson.data.revision.reviewStatus).toBe('draft');

    // Public pricing must NOT leak internal draft before approval & publication
    const publicBeforePublish = await app.request('/api/pricing', undefined, bindings);
    expect(((await publicBeforePublish.json()) as { data: { services: unknown[] } }).data.services).toEqual([]);

    // Editor submits for review (version becomes 3)
    const submitRes = await app.request(
      '/api/admin/pricing/website-development/submit-review',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 2 }),
      },
      bindings
    );
    expect(submitRes.status).toBe(200);
    expect(((await submitRes.json()) as { data: { config: { version: number } } }).data.config.version).toBe(3);

    // Editor CANNOT approve or publish (403 FORBIDDEN)
    const editorApprove = await app.request(
      '/api/admin/pricing/website-development/approve',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 3 }),
      },
      bindings
    );
    expect(editorApprove.status).toBe(403);

    const editorPublish = await app.request(
      '/api/admin/pricing/website-development/publish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 3 }),
      },
      bindings
    );
    expect(editorPublish.status).toBe(403);

    // Owner approves (version becomes 4)
    const ownerApprove = await app.request(
      '/api/admin/pricing/website-development/approve',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          revisionId: rev1Id,
          expectedVersion: 3,
          approvalNote: 'Commercial founder signoff in INR',
        }),
      },
      bindings
    );
    expect(ownerApprove.status).toBe(200);

    // Owner publish fails closed if ENABLE_PRICING_PUBLICATION is false
    const disabledPublish = await app.request(
      '/api/admin/pricing/website-development/publish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 4 }),
      },
      { ...bindings, ENABLE_PRICING_PUBLICATION: 'false' }
    );
    expect(disabledPublish.status).toBe(400);

    // Owner publishes with ENABLE_PRICING_PUBLICATION=true (version becomes 5)
    const ownerPublish = await app.request(
      '/api/admin/pricing/website-development/publish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: rev1Id, expectedVersion: 4 }),
      },
      bindings
    );
    expect(ownerPublish.status).toBe(200);

    // Public pricing exposes ONLY safe approved snapshot (no actor emails, internal notes, or approval notes)
    const publicList = await app.request('/api/pricing', undefined, bindings);
    const publicJson = (await publicList.json()) as {
      data: { publicationEnabled: boolean; services: Array<Record<string, unknown>> };
    };
    expect(publicJson.data.publicationEnabled).toBe(true);
    expect(publicJson.data.services).toHaveLength(1);
    expect(publicJson.data.services[0]).toMatchObject({
      serviceId: 'website-development',
      pricingType: 'starting_price',
      startingPrice: 45000,
      currency: 'INR',
      locale: 'en-IN',
      billingInterval: 'one_time',
    });
    const serializedPublic = JSON.stringify(publicJson);
    expect(serializedPublic).not.toContain('owner@suvratechnologies.in');
    expect(serializedPublic).not.toContain('Commercial founder signoff');
    expect(serializedPublic).not.toContain('approvalNote');

    // Editor saves a NEW draft (₹99,000, rev2, version becomes 6): public API MUST still serve immutable ₹45,000 snapshot!
    const draftV2 = await app.request(
      '/api/admin/pricing/website-development/draft',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          pricingType: 'starting_price',
          startingPrice: 99000,
          currency: 'INR',
          locale: 'en-IN',
          billingInterval: 'one_time',
          estimatedDuration: '6-8 weeks',
          includedDeliverables: ['Enterprise Redesign'],
          exclusions: ['Third-party hosting'],
          changeSummary: 'Proposed Q4 revision draft',
          expectedVersion: 5,
        }),
      },
      bindings
    );
    expect(draftV2.status).toBe(200);
    const rev2Id = ((await draftV2.json()) as { data: { revision: { id: string } } }).data.revision.id;

    // Attempting to publish unapproved rev2 MUST fail
    const publishUnapprovedV2 = await app.request(
      '/api/admin/pricing/website-development/publish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ revisionId: rev2Id, expectedVersion: 6 }),
      },
      bindings
    );
    expect(publishUnapprovedV2.status).toBe(400);

    // Public pricing still strictly serves ₹45,000 and NOT ₹99,000
    const publicDuringDraft = await app.request('/api/pricing', undefined, bindings);
    const duringText = JSON.stringify(await publicDuringDraft.json());
    expect(duringText).toContain('45000');
    expect(duringText).not.toContain('99000');

    // Owner unpublishes (version 6 -> 7): public projection reverts cleanly
    const unpubRes = await app.request(
      '/api/admin/pricing/website-development/unpublish',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          expectedVersion: 6,
          reason: 'Reverting to custom quotation while scoping updates',
        }),
      },
      bindings
    );
    expect(unpubRes.status).toBe(200);

    const publicAfterUnpublish = await app.request('/api/pricing', undefined, bindings);
    expect(((await publicAfterUnpublish.json()) as { data: { services: unknown[] } }).data.services).toEqual([]);
  });
});
