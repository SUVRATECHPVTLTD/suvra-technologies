import { applyD1Migrations, reset } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { VERIFIED_SERVICE_SLUGS } from '../src/db/constants';
import { createDatabaseClient } from '../src/db/client';
import {
  D1IdempotencyAdapter,
  D1SecurityAuditSink,
  createAdminIdentitiesRepository,
  createAssistantConfigRepository,
  createAssistantUsageRepository,
  createAuditLogsRepository,
  createEnquiriesRepository,
  createIdempotencyRepository,
  createPricingRepository,
  runBoundedRetentionCleanup,
} from '../src/db/repositories';
import { seedBaselineDatabase } from '../src/db/seed';
import type { JwkKeyRecord } from '../src/lib/auth/jwt';
import { createZeroTrustJwtVerifier } from '../src/lib/auth/jwt';
import { computeRequestFingerprint } from '../src/lib/security/idempotency';
import type { WorkerBindings } from '../src/types/api';
import {
  getTestD1Binding,
  getTestMigrations,
  resetAndMigrateTestD1,
} from './helpers/d1Harness';

const TEST_IP_HASH_A = 'a'.repeat(64);
const TEST_IP_HASH_B = 'b'.repeat(64);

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

describe('Suvra API Worker — B03 D1 Database, Drizzle ORM, Constraints & Persistence', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Applies SQL migrations idempotently, creates all 7 tables, and repeats non-destructive seeding safely', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);

    // Repeat migrations without error
    await applyD1Migrations(d1, getTestMigrations());

    const tableRows = await d1
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY name"
      )
      .all<{ name: string }>();

    expect(tableRows.results.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        'admin_identities',
        'assistant_config',
        'assistant_usage_logs',
        'audit_logs',
        'client_authorizations',
        'cms_article_revisions',
        'cms_articles',
        'cms_case_studies',
        'cms_case_study_revisions',
        'enquiries',
        'enquiry_notifications',
        'idempotency_keys',
        'pricing_configs',
        'pricing_revisions',
      ])
    );

    // Modify one pricing record to internal draft, then re-seed: must NOT overwrite existing row
    const pricingRepo = createPricingRepository(db);
    await pricingRepo.updatePricingConfig({
      serviceId: 'website-development',
      pricingType: 'starting_price',
      startingPrice: 25000,
      billingInterval: 'one_time',
      pricingStatus: 'internal_draft',
      estimatedDuration: '3-5 weeks',
      includedDeliverables: ['Discovery', 'Responsive Frontend'],
      exclusions: ['Paid Stock Licenses'],
      isPublished: false,
      updatedByActor: 'ravi.owner@suvratechnologies.in',
    });

    await seedBaselineDatabase(db);
    await seedBaselineDatabase(db);

    const allPricing = await pricingRepo.listAllForAdmin();
    expect(allPricing).toHaveLength(VERIFIED_SERVICE_SLUGS.length);
    const updatedRow = allPricing.find((row) => row.serviceId === 'website-development');
    expect(updatedRow?.pricingStatus).toBe('internal_draft');
    expect(updatedRow?.startingPrice).toBe(25000);
  });

  it('2. Persists enquiries with explicit compliance fields, safe projections, triage updates, and retention cleanup respecting legal hold', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const enquiriesRepo = createEnquiriesRepository(db);
    const auditRepo = createAuditLogsRepository(db);

    const created = await enquiriesRepo.create(
      {
        sourceChannel: 'start_project',
        fullName: 'Aarav Sharma',
        email: 'Aarav@Example.IN',
        phone: '+91 9876543210',
        companyName: 'Vanguard Logistics',
        services: ['website-development', 'cloud-devops'],
        projectDescription: 'Building a fast corporate web platform and cloud pipeline.',
        budgetRange: '₹50,000 – ₹1,50,000',
        timeline: '4 – 8 Weeks',
        lawfulBasis: 'consent',
        enquiryNoticeAcknowledged: true,
        marketingConsent: false,
        privacyNoticeVersion: 'v0.2.0-draft',
        ipHash: TEST_IP_HASH_A,
        retentionUntil: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'enq-test-0001',
        referenceCode: 'SUV-2026-TST001',
        nowIso: '2026-06-01T10:00:00.000Z',
      }
    );

    expect(created).toEqual({
      referenceCode: 'SUV-2026-TST001',
      status: 'new',
      createdAt: '2026-06-01T10:00:00.000Z',
    });

    const publicLookup = await enquiriesRepo.getPublicConfirmationByReference('SUV-2026-TST001');
    expect(publicLookup).toEqual(created);
    expect(Object.keys(publicLookup ?? {}).sort()).toEqual([
      'createdAt',
      'referenceCode',
      'status',
    ]);

    const adminList1 = await enquiriesRepo.listForAdmin({ limit: 10, offset: 0 });
    expect(adminList1.items).toHaveLength(1);
    expect(adminList1.items[0]?.email).toBe('aarav@example.in');
    expect(adminList1.items[0]?.enquiryNoticeAcknowledged).toBe(true);
    expect(adminList1.items[0]?.marketingConsent).toBe(false);

    const triaged = await enquiriesRepo.updateAdminTriage({
      id: 'enq-test-0001',
      status: 'reviewing',
      internalNotes: 'Initial discovery scheduled.',
      notificationStatus: 'sent',
    });
    expect(triaged).toBe(true);

    // Create a second enquiry with legalHold = 1
    await enquiriesRepo.create(
      {
        sourceChannel: 'contact_page',
        fullName: 'Meera Nair',
        email: 'meera@example.in',
        services: ['it-consulting'],
        projectDescription: 'Enterprise compliance consultation and cloud architecture plan.',
        budgetRange: 'Custom / To Be Discussed',
        timeline: 'Flexible / Exploratory',
        lawfulBasis: 'pre_contractual_request',
        enquiryNoticeAcknowledged: false,
        marketingConsent: false,
        retentionUntil: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'enq-test-0002',
        referenceCode: 'SUV-2026-TST002',
        nowIso: '2026-06-02T10:00:00.000Z',
      }
    );
    await d1.prepare("UPDATE enquiries SET legal_hold = 1 WHERE id = 'enq-test-0002'").run();

    // Verify CHECK constraint rejects invalid status and malformed IP hash
    await expect(
      d1
        .prepare("UPDATE enquiries SET status = 'invalid_stage' WHERE id = 'enq-test-0001'")
        .run()
    ).rejects.toThrow();

    await expect(
      d1.prepare("UPDATE enquiries SET ip_hash = 'short-ip' WHERE id = 'enq-test-0001'").run()
    ).rejects.toThrow();

    // Retention dry-run & bounded purge
    const dryRun = await runBoundedRetentionCleanup(db, {
      dryRun: true,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(dryRun.eligibleOrPurged.enquiries).toBe(1);

    const purged = await runBoundedRetentionCleanup(db, {
      dryRun: false,
      nowIso: '2026-12-01T00:00:00.000Z',
      requestId: 'req-retention-01',
    });
    expect(purged.eligibleOrPurged.enquiries).toBe(1);

    // Legal-hold enquiry must remain intact
    const remaining = await enquiriesRepo.listForAdmin();
    expect(remaining.items.map((item) => item.id)).toEqual(['enq-test-0002']);

    // Retention cleanup wrote an audit record without PII
    const logs = await auditRepo.listBounded({ eventType: 'RETENTION_CLEANUP_EXECUTED' });
    expect(logs.items).toHaveLength(1);
    expect(JSON.stringify(logs.items[0])).not.toContain('aarav@example.in');
  });

  it('3. Enforces unpublished INR pricing defaults, public projection isolation, and commercial CHECK constraints', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const pricingRepo = createPricingRepository(db);

    // Initially nothing is publicly published
    expect(await pricingRepo.listPublicPublished()).toEqual([]);

    // Internal draft stays hidden from public projection
    await pricingRepo.updatePricingConfig({
      serviceId: 'cloud-devops',
      pricingType: 'monthly_retainer',
      startingPrice: 35000,
      billingInterval: 'monthly',
      pricingStatus: 'internal_draft',
      estimatedDuration: 'Monthly',
      includedDeliverables: ['CI/CD Setup'],
      exclusions: ['Third-party cloud billing'],
      isPublished: false,
      updatedByActor: 'owner@suvratechnologies.in',
    });
    expect(await pricingRepo.listPublicPublished()).toEqual([]);

    // Approve & publish website-development only
    await pricingRepo.updatePricingConfig({
      serviceId: 'website-development',
      pricingType: 'starting_price',
      startingPrice: 24999,
      billingInterval: 'one_time',
      pricingStatus: 'approved',
      estimatedDuration: '4 weeks',
      includedDeliverables: ['Responsive Pages', 'SEO Metadata'],
      exclusions: ['Domain Registration'],
      isPublished: true,
      updatedByActor: 'owner@suvratechnologies.in',
    });

    const publicPublished = await pricingRepo.listPublicPublished();
    expect(publicPublished).toHaveLength(1);
    expect(publicPublished[0]).toMatchObject({
      serviceId: 'website-development',
      pricingType: 'starting_price',
      startingPrice: 24999,
      currency: 'INR',
      locale: 'en-IN',
      billingInterval: 'one_time',
    });
    expect(Object.keys(publicPublished[0]!)).not.toContain('updatedByActor');
    expect(Object.keys(publicPublished[0]!)).not.toContain('updatedByIdentityId');

    // SQL CHECK constraints block draft publishing, non-INR currency, and negative price
    await expect(
      d1
        .prepare(
          "UPDATE pricing_configs SET is_published = 1 WHERE service_id = 'cloud-devops'"
        )
        .run()
    ).rejects.toThrow();

    await expect(
      d1
        .prepare(
          "UPDATE pricing_configs SET currency = 'USD' WHERE service_id = 'website-development'"
        )
        .run()
    ).rejects.toThrow();

    await expect(
      d1
        .prepare(
          "UPDATE pricing_configs SET starting_price = -500 WHERE service_id = 'cloud-devops'"
        )
        .run()
    ).rejects.toThrow();
  });

  it('4. Persists Zero Trust admin identities, blocks duplicates, and enforces immediate revocation in auth middleware', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const adminRepo = createAdminIdentitiesRepository(db);

    const identity = await adminRepo.registerExplicitIdentity({
      id: 'admin-id-owner-01',
      provider: 'cloudflare_access',
      providerSubject: 'sub-ravi-001',
      issuer: 'https://suvra.cloudflareaccess.com',
      verifiedEmail: 'Ravi.Owner@SuvraTechnologies.in',
      role: 'owner',
      isActive: true,
    });

    expect(identity.verifiedEmail).toBe('ravi.owner@suvratechnologies.in');

    const resolved = await adminRepo.resolveActiveRoleBySubject({
      issuer: 'https://suvra.cloudflareaccess.com',
      providerSubject: 'sub-ravi-001',
    });
    expect(resolved).toEqual({
      identityId: 'admin-id-owner-01',
      role: 'owner',
      verifiedEmail: 'ravi.owner@suvratechnologies.in',
    });

    // Duplicate email rejected
    await expect(
      adminRepo.registerExplicitIdentity({
        providerSubject: 'sub-other-999',
        issuer: 'https://suvra.cloudflareaccess.com',
        verifiedEmail: 'ravi.owner@suvratechnologies.in',
        role: 'editor',
      })
    ).rejects.toThrow();

    // Auth middleware succeeds while active & populates identityId
    const ec = await generateEcSigner('ec-admin-b03');
    const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
    const app = createApp({
      logSink: () => {},
      jwtVerifier,
      allowTestAdaptersForTesting: true,
    });
    const prodBindings: WorkerBindings = {
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://suvratechnologies.in',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.in',
      ENFORCE_TURNSTILE: 'true',
      TURNSTILE_SECRET_KEY: 'prod-secret',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.in',
      ENFORCE_ZERO_TRUST: 'true',
      CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'ravi.owner@suvratechnologies.in',
      IP_HASH_SALT: 'prod-salt-value-at-least-16ch',
      DB: d1,
    };

    const now = Math.floor(Date.now() / 1_000);
    const token = await signEcJwt(ec.privateKey, 'ec-admin-b03', {
      iss: 'https://suvra.cloudflareaccess.com',
      aud: 'suvra-admin-aud',
      sub: 'sub-ravi-001',
      email: 'ravi.owner@suvratechnologies.in',
      exp: now + 300,
    });

    const activeRes = await app.request(
      '/api/admin/me',
      { headers: { 'CF-Access-Jwt-Assertion': token } },
      prodBindings
    );
    expect(activeRes.status).toBe(200);
    const activeJson = (await activeRes.json()) as { data: { identityId?: string; role: string } };
    expect(activeJson.data.identityId).toBe('admin-id-owner-01');

    // Revoke in DB -> even though email stays in ADMIN_OWNER_EMAILS env allowlist, persisted deactivation blocks access
    await adminRepo.setIdentityActiveStatus('admin-id-owner-01', false);
    const revokedRes = await app.request(
      '/api/admin/me',
      { headers: { 'CF-Access-Jwt-Assertion': token } },
      prodBindings
    );
    expect(revokedRes.status).toBe(403);

    // FK ON DELETE SET NULL check: audit_logs keeps historical audit record after admin deletion
    await d1.prepare("DELETE FROM admin_identities WHERE id = 'admin-id-owner-01'").run();
    const auditRows = await createAuditLogsRepository(db).listBounded({ eventType: 'AUTH_SUCCESS' });
    expect(auditRows.items.length).toBeGreaterThanOrEqual(1);
    expect(auditRows.items[0]?.actorIdentityId).toBeNull();
  });

  it('5. Enforces atomic D1 idempotency under concurrency, replay, conflict, failure recovery, expiration, and scope isolation', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const idemRepo = createIdempotencyRepository(db);
    const adapter = new D1IdempotencyAdapter(db);

    const fp1 = await computeRequestFingerprint(
      'POST',
      'POST:diagnostic.verify_request',
      new TextEncoder().encode(JSON.stringify({ probe: 'concurrent-one' }))
    );
    const fp2 = await computeRequestFingerprint(
      'POST',
      'POST:diagnostic.verify_request',
      new TextEncoder().encode(JSON.stringify({ probe: 'tampered-two' }))
    );

    // Concurrent begin race: exactly one wins 'acquired' and second gets 'in_flight'
    const [race1, race2] = await Promise.all([
      adapter.begin('POST:diagnostic.verify_request:ip:hashA:race-key-01', fp1, 60_000, 1_700_000_000_000, {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashA',
        idempotencyKey: 'race-key-01',
      }),
      adapter.begin('POST:diagnostic.verify_request:ip:hashA:race-key-01', fp1, 60_000, 1_700_000_000_000, {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashA',
        idempotencyKey: 'race-key-01',
      }),
    ]);

    const outcomes = [race1.status, race2.status].sort();
    expect(outcomes).toEqual(['acquired', 'in_flight']);

    // Complete -> replay + payload mismatch
    await adapter.complete(
      'POST:diagnostic.verify_request:ip:hashA:race-key-01',
      fp1,
      { status: 200, bodyText: '{"success":true}', contentType: 'application/json' },
      60_000,
      1_700_000_001_000
    );

    const replay = await adapter.begin(
      'POST:diagnostic.verify_request:ip:hashA:race-key-01',
      fp1,
      60_000,
      1_700_000_002_000,
      {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashA',
        idempotencyKey: 'race-key-01',
      }
    );
    expect(replay.status).toBe('replay');

    const conflict = await adapter.begin(
      'POST:diagnostic.verify_request:ip:hashA:race-key-01',
      fp2,
      60_000,
      1_700_000_002_000,
      {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashA',
        idempotencyKey: 'race-key-01',
      }
    );
    expect(conflict.status).toBe('payload_mismatch');

    // Different scope hash with identical key -> isolated acquisition
    const otherScope = await adapter.begin(
      'POST:diagnostic.verify_request:ip:hashB:race-key-01',
      fp2,
      60_000,
      1_700_000_002_000,
      {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashB',
        idempotencyKey: 'race-key-01',
      }
    );
    expect(otherScope.status).toBe('acquired');

    // Failure release allows safe retry
    await adapter.release('POST:diagnostic.verify_request:ip:hashB:race-key-01', fp2, 'failed');
    const retryAfterFail = await adapter.begin(
      'POST:diagnostic.verify_request:ip:hashB:race-key-01',
      fp2,
      60_000,
      1_700_000_003_000,
      {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashB',
        idempotencyKey: 'race-key-01',
      }
    );
    expect(retryAfterFail.status).toBe('acquired');

    // Expired entry is reclaimed cleanly on begin
    const reclaimed = await adapter.begin(
      'POST:diagnostic.verify_request:ip:hashA:race-key-01',
      fp2,
      60_000,
      1_700_000_900_000,
      {
        operation: 'POST:diagnostic.verify_request',
        scopeHash: 'ip:hashA',
        idempotencyKey: 'race-key-01',
      }
    );
    expect(reclaimed.status).toBe('acquired');

    // HTTP end-to-end persistence check via POST /api/security/verify-request + DB
    const app = createApp({ logSink: () => {} });
    const localBindings: WorkerBindings = {
      APP_ENV: 'local',
      ENFORCE_TURNSTILE: 'false',
      ENABLE_DEV_TURNSTILE_BYPASS: 'true',
      DB: d1,
    };
    const httpFirst = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'http-d1-idem-01',
        },
        body: JSON.stringify({ probe: 'http-db-check' }),
      },
      localBindings
    );
    expect(httpFirst.status).toBe(200);

    const httpReplay = await app.request(
      '/api/security/verify-request',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'http-d1-idem-01',
        },
        body: JSON.stringify({ probe: 'http-db-check' }),
      },
      localBindings
    );
    expect(httpReplay.status).toBe(200);
    expect(httpReplay.headers.get('x-idempotency-replayed')).toBe('true');

    const persistedAudit = await createAuditLogsRepository(db).listBounded({
      eventType: 'IDEMPOTENCY_REPLAYED',
    });
    expect(persistedAudit.items.length).toBeGreaterThanOrEqual(1);
    expect(await idemRepo.purgeExpired('2099-01-01T00:00:00.000Z')).toMatchObject({
      purgedCount: 3,
    });
  });

  it('6. Persists sanitized audit logs, protects assistant AI kill-switch singleton, and increments usage counters atomically', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const auditSink = new D1SecurityAuditSink(db);
    const auditRepo = createAuditLogsRepository(db);
    const assistantConfigRepo = createAssistantConfigRepository(db);
    const assistantUsageRepo = createAssistantUsageRepository(db);

    await auditSink.record({
      id: 'audit-record-01',
      timestamp: '2026-12-01T12:00:00.000Z',
      requestId: 'req-audit-0001',
      eventCategory: 'security',
      eventType: 'REQUEST_INTEGRITY_VERIFIED',
      targetCategory: 'route',
      target: 'diagnostic.verify_request',
      outcome: 'allow',
      actorEmail: 'founder@suvratechnologies.in',
      actorRole: 'owner',
      ipHash: TEST_IP_HASH_B,
      metadata: {
        email: 'sensitive@example.com',
        routeScope: 'public_intake',
      },
    });

    const auditRows = await auditRepo.listBounded({ limit: 10 });
    expect(auditRows.items).toHaveLength(1);
    expect(auditRows.items[0]?.actorEmailMasked).toBe('fo***@suvratechnologies.in');
    expect(auditRows.items[0]?.ipHashPrefix).toBe('b'.repeat(12));
    expect(auditRows.items[0]?.metadataJson).toContain('[REDACTED]');
    expect(auditRows.items[0]?.metadataJson).not.toContain('sensitive@example.com');

    // Assistant singleton verification + kill switch
    const publicCfg = await assistantConfigRepo.getPublicSafe();
    expect(publicCfg?.enabled).toBe(true);
    expect(publicCfg?.aiBackendEnabled).toBe(false);

    // Non-default singleton id rejected by SQLite CHECK
    await expect(
      d1
        .prepare(
          "INSERT INTO assistant_config (id, welcome_message, fallback_message, updated_at) VALUES ('other', 'Welcome message long enough', 'Fallback message long enough', '2026-12-01T00:00:00.000Z')"
        )
        .run()
    ).rejects.toThrow();

    // Concurrent atomic counter increments (5 calls x +2 = 10, zero lost updates)
    await Promise.all(
      Array.from({ length: 5 }, () =>
        assistantUsageRepo.incrementAtomicCounters({
          dayBucket: '2026-12-01',
          faqInterceptDelta: 2,
          quotaRejectedDelta: 1,
        })
      )
    );

    const usageRow = await assistantUsageRepo.getByDayBucket('2026-12-01');
    expect(usageRow?.faqInterceptCount).toBe(10);
    expect(usageRow?.quotaRejectedCount).toBe(5);
    expect(usageRow?.aiRequestCount).toBe(0);

    // Negative counter rejected by CHECK constraint
    await expect(
      d1
        .prepare(
          "UPDATE assistant_usage_logs SET ai_request_count = -1 WHERE day_bucket = '2026-12-01'"
        )
        .run()
    ).rejects.toThrow();
  });

  it('7. Exposes /api/ready accurately across healthy, missing, and unmigrated DB states and uses SQLite indexes on hot queries', async () => {
    const d1 = getTestD1Binding();
    const app = createApp({ logSink: () => {} });

    // Healthy local D1 -> 200
    const healthyReady = await app.request('/api/ready', undefined, {
      APP_ENV: 'local',
      DB: d1,
    });
    expect(healthyReady.status).toBe(200);
    expect(await healthyReady.json()).toEqual({
      success: true,
      data: {
        status: 'ready',
        database: 'connected',
      },
    });

    // Missing DB -> 503 SERVICE_UNAVAILABLE without internal leaks
    const missingDbReady = await app.request('/api/ready', undefined, {
      APP_ENV: 'local',
    });
    expect(missingDbReady.status).toBe(503);
    const missingBody = (await missingDbReady.json()) as {
      success: boolean;
      error: { code: string; message: string };
    };
    expect(missingBody.success).toBe(false);
    expect(missingBody.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(missingBody)).not.toContain('suvra-d1-local');

    // Admin security context reports live databaseState ('local_ready' when DB bound, 'not_provisioned' when omitted)
    const adminLocalRes = await app.request(
      '/api/admin/security/context',
      undefined,
      {
        APP_ENV: 'local',
        DEV_AUTH_BYPASS: 'true',
        DEV_AUTH_EMAIL: 'owner@suvratechnologies.in',
        ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
        DB: d1,
      }
    );
    expect(adminLocalRes.status).toBe(200);
    expect(((await adminLocalRes.json()) as { data: { databaseState: string } }).data.databaseState).toBe(
      'local_ready'
    );

    const adminNoDbRes = await app.request(
      '/api/admin/security/context',
      undefined,
      {
        APP_ENV: 'local',
        DEV_AUTH_BYPASS: 'true',
        DEV_AUTH_EMAIL: 'owner@suvratechnologies.in',
        ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
      }
    );
    expect(adminNoDbRes.status).toBe(200);
    expect(((await adminNoDbRes.json()) as { data: { databaseState: string } }).data.databaseState).toBe(
      'not_provisioned'
    );

    // Unmigrated DB -> /api/ready returns 503 SERVICE_UNAVAILABLE
    await reset();
    const unmigratedReady = await app.request('/api/ready', undefined, {
      APP_ENV: 'local',
      DB: getTestD1Binding(),
    });
    expect(unmigratedReady.status).toBe(503);

    // Re-apply migrations cleanly to inspect SQLite EXPLAIN QUERY PLAN index utilization
    await applyD1Migrations(getTestD1Binding(), getTestMigrations());
    const migratedDb = getTestD1Binding();

    const plans = await Promise.all([
      migratedDb
        .prepare("EXPLAIN QUERY PLAN SELECT reference_code, status FROM enquiries WHERE reference_code = 'SUV-2026-TST001'")
        .all<{ detail: string }>(),
      migratedDb
        .prepare("EXPLAIN QUERY PLAN SELECT service_id FROM pricing_configs WHERE pricing_status = 'approved' AND is_published = 1")
        .all<{ detail: string }>(),
      migratedDb
        .prepare("EXPLAIN QUERY PLAN SELECT id FROM idempotency_keys WHERE scoped_key = 'k'")
        .all<{ detail: string }>(),
      migratedDb
        .prepare("EXPLAIN QUERY PLAN SELECT id FROM audit_logs WHERE event_type = 'AUTH_SUCCESS' ORDER BY created_at DESC LIMIT 20")
        .all<{ detail: string }>(),
    ]);

    for (const plan of plans) {
      const joined = plan.results.map((r) => r.detail).join(' | ');
      expect(joined).toMatch(/USING .*INDEX/i);
    }
  });
});
