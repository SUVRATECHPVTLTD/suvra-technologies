import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { validateRuntimeConfig } from '../src/config/env';
import { createDatabaseClient } from '../src/db/client';
import {
  createAdminIdentitiesRepository,
  createAuditLogsRepository,
  createEnquiriesRepository,
  D1EnquiryTransactionService,
  runBoundedRetentionCleanup,
} from '../src/db/repositories';
import { createZeroTrustJwtVerifier, type JwkKeyRecord } from '../src/lib/auth/jwt';
import {
  CanonicalEnquiryPayloadSchema,
  normalizeAndValidateEnquiry,
} from '../src/lib/enquiries/validation';
import type { StructuredLogEntry } from '../src/lib/logger';
import type { EnquiryNotificationAdapter } from '../src/lib/notifications/enquiryNotifier';
import type { TurnstileVerifier } from '../src/lib/security/turnstile';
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

function buildValidEnquiryPayload(overrides?: Record<string, unknown>) {
  return {
    sourceChannel: 'start_project',
    fullName: 'Åsa Lindqvist-Śarmā',
    email: 'Asa.Lindqvist@NordicExample.org',
    phone: '+46 70 123 45 67',
    companyName: 'Nordic Logistics AB',
    services: ['website-development', 'cloud-devops', 'website-development'],
    projectDescription: 'Multi-region B2B portal and Cloudflare edge telemetry architecture.',
    budgetRange: '₹3,50,000 – ₹10,00,000',
    timeline: '2 – 4 Months',
    enquiryNoticeAcknowledged: true,
    processingConsent: true,
    marketingConsent: false,
    privacyNoticeVersion: 'b04-local-test-v1',
    turnstileToken: 'test-valid-turnstile-token-001',
    ...overrides,
  };
}

function buildLocalIntakeBindings(
  d1: D1Database,
  overrides?: Partial<WorkerBindings>
): WorkerBindings {
  return {
    APP_ENV: 'local',
    ENABLE_ENQUIRY_INTAKE: 'true',
    ENQUIRY_PROCESSING_BASIS: 'consent',
    ALLOWED_PRIVACY_NOTICE_VERSIONS: 'b04-local-test-v1,v0.2.0-local-test',
    ENQUIRY_RETENTION_DAYS: '365',
    ENFORCE_TURNSTILE: 'false',
    ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    IP_HASH_SALT: 'b04-local-testing-salt-16ch',
    DB: d1,
    ...overrides,
  };
}

describe('Suvra API Worker — B04 Customer Enquiries, Atomic D1 Persistence & Lead Management', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Validates canonical enquiry payloads, international contacts, deduplicates services, supports empty general contact services, and rejects invalid/unexpected fields', async () => {
    const d1 = getTestD1Binding();
    const app = createApp({ logSink: () => {} });
    const bindings = buildLocalIntakeBindings(d1);

    // Valid international start_project submission with duplicate service & optional empty fields
    const validRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-valid-intl-001',
        },
        body: JSON.stringify(
          buildValidEnquiryPayload({
            phone: '',
            companyName: '   ',
            projectDescription: '',
          })
        ),
      },
      bindings
    );
    expect(validRes.status).toBe(201);
    const validJson = (await validRes.json()) as {
      success: true;
      data: {
        mode: string;
        referenceCode: string;
        status: string;
        timestampIso: string;
        notice: string;
      };
    };
    expect(validJson.success).toBe(true);
    expect(validJson.data.mode).toBe('submitted');
    expect(validJson.data.referenceCode).toMatch(/^SUV-\d{4}-[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(validJson.data.status).toBe('new');
    expect(Object.keys(validJson.data).sort()).toEqual([
      'mode',
      'notice',
      'referenceCode',
      'status',
      'timestampIso',
    ]);

    // Verify stored row normalized optional empties to null and deduplicated services
    const savedRow = await d1
      .prepare('SELECT phone, company_name, project_description, services_json FROM enquiries WHERE reference_code = ?')
      .bind(validJson.data.referenceCode)
      .first<{
        phone: string | null;
        company_name: string | null;
        project_description: string | null;
        services_json: string;
      }>();
    expect(savedRow).toEqual({
      phone: null,
      company_name: null,
      project_description: null,
      services_json: '["website-development","cloud-devops"]',
    });

    // POST /api/contact supports general enquiry with empty services array & omitted budget/timeline
    const contactRes = await app.request(
      '/api/contact',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-valid-contact-001',
        },
        body: JSON.stringify({
          fullName: 'Kenji Takahashi',
          email: 'kenji@tokyo-studio.jp',
          phone: '+81 3-5555-0123',
          services: [],
          projectDescription: 'General partnership and technical consultation inquiry.',
          enquiryNoticeAcknowledged: true,
          processingConsent: true,
          privacyNoticeVersion: 'b04-local-test-v1',
        }),
      },
      bindings
    );
    expect(contactRes.status).toBe(201);
    const contactJson = (await contactRes.json()) as { data: { referenceCode: string } };
    const contactRow = await d1
      .prepare('SELECT source_channel, services_json, budget_range, timeline FROM enquiries WHERE reference_code = ?')
      .bind(contactJson.data.referenceCode)
      .first<{
        source_channel: string;
        services_json: string;
        budget_range: string;
        timeline: string;
      }>();
    expect(contactRow).toEqual({
      source_channel: 'contact_page',
      services_json: '[]',
      budget_range: 'Custom Pricing — Request a Quote',
      timeline: 'Flexible / Exploratory',
    });

    // Negative validation matrix
    const invalidCases: Array<{ label: string; body: Record<string, unknown> }> = [
      { label: 'invalid email', body: buildValidEnquiryPayload({ email: 'not-an-email' }) },
      { label: 'invalid phone', body: buildValidEnquiryPayload({ phone: '123' }) },
      {
        label: 'unverified service slug',
        body: buildValidEnquiryPayload({ services: ['fabricated-service'] }),
      },
      {
        label: 'empty services on start_project',
        body: buildValidEnquiryPayload({ services: [] }),
      },
      {
        label: 'invalid timeline',
        body: buildValidEnquiryPayload({ timeline: 'Next Tuesday' }),
      },
      {
        label: 'oversized project description',
        body: buildValidEnquiryPayload({ projectDescription: 'x'.repeat(4001) }),
      },
      {
        label: 'unexpected administrative field (status)',
        body: buildValidEnquiryPayload({ status: 'contacted' }),
      },
      {
        label: 'unexpected administrative field (lawfulBasis)',
        body: buildValidEnquiryPayload({ lawfulBasis: 'legitimate_interest' }),
      },
      {
        label: 'missing privacy notice acknowledgement',
        body: buildValidEnquiryPayload({ enquiryNoticeAcknowledged: false }),
      },
      {
        label: 'missing processing consent when consent basis active',
        body: buildValidEnquiryPayload({ processingConsent: false }),
      },
      {
        label: 'unapproved privacy notice version',
        body: buildValidEnquiryPayload({ privacyNoticeVersion: 'v99.9.9-unknown' }),
      },
    ];

    for (let idx = 0; idx < invalidCases.length; idx += 1) {
      const testCase = invalidCases[idx]!;
      const res = await app.request(
        '/api/enquiries',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `b04-invalid-case-${idx}-0001`,
            'CF-Connecting-IP': `198.51.100.${10 + idx}`,
          },
          body: JSON.stringify(testCase.body),
        },
        bindings
      );
      expect(res.status, `Expected 400 for ${testCase.label}`).toBe(400);
      const errBody = (await res.json()) as { success: boolean; error: { code: string } };
      expect(errBody.success).toBe(false);
      expect(errBody.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('2. Enforces intake activation gates, Idempotency-Key, Turnstile failure/timeout, CORS isolation, rate limiting, unavailable DB, and production config safeguards', async () => {
    const d1 = getTestD1Binding();
    const appNoTurnstile = createApp({ logSink: () => {} });

    // Intake disabled by default -> 503
    const disabledRes = await appNoTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-disabled-key-01',
        },
        body: JSON.stringify(buildValidEnquiryPayload()),
      },
      {
        APP_ENV: 'local',
        ENFORCE_TURNSTILE: 'false',
        ENABLE_DEV_TURNSTILE_BYPASS: 'true',
        DB: d1,
      }
    );
    expect(disabledRes.status).toBe(503);

    // Missing Idempotency-Key -> 400
    const missingKeyRes = await appNoTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildValidEnquiryPayload()),
      },
      buildLocalIntakeBindings(d1)
    );
    expect(missingKeyRes.status).toBe(400);

    // Missing D1 binding -> 503
    const noDbRes = await appNoTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-nodb-key-0001',
        },
        body: JSON.stringify(buildValidEnquiryPayload()),
      },
      {
        APP_ENV: 'local',
        ENABLE_ENQUIRY_INTAKE: 'true',
        ENFORCE_TURNSTILE: 'false',
        ENABLE_DEV_TURNSTILE_BYPASS: 'true',
      }
    );
    expect(noDbRes.status).toBe(503);

    // Rejected CORS origin -> 403
    const badCorsRes = await appNoTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-site.example',
          'Idempotency-Key': 'b04-badcors-key-01',
        },
        body: JSON.stringify(buildValidEnquiryPayload()),
      },
      buildLocalIntakeBindings(d1)
    );
    expect(badCorsRes.status).toBe(403);

    // Turnstile invalid token / provider timeout handling -> 403 and releases reservation for safe retry
    let turnstileShouldTimeout = true;
    const mockTurnstile: TurnstileVerifier = {
      async verify(input) {
        if (turnstileShouldTimeout) {
          throw new (await import('../src/lib/errors')).ApiError(
            403,
            'TURNSTILE_FAILED',
            'Human verification challenge timed out.'
          );
        }
        if (input.expectedAction !== 'enquiry_submit') {
          throw new Error('Unexpected action');
        }
        return { verified: true, mode: 'cloudflare_siteverify', action: 'enquiry_submit' };
      },
    };
    const appWithTurnstile = createApp({ logSink: () => {}, turnstileVerifier: mockTurnstile });
    const turnstileBindings = buildLocalIntakeBindings(d1, {
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_SECRET_KEY: 'local-test-secret',
      TURNSTILE_ALLOWED_HOSTNAMES: 'localhost',
    });

    const tsFailRes = await appWithTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-turnstile-retry-01',
        },
        body: JSON.stringify(buildValidEnquiryPayload()),
      },
      turnstileBindings
    );
    expect(tsFailRes.status).toBe(403);

    // Retry with same Idempotency-Key after Turnstile failure recovers cleanly
    turnstileShouldTimeout = false;
    const tsRetryRes = await appWithTurnstile.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-turnstile-retry-01',
        },
        body: JSON.stringify(
          buildValidEnquiryPayload({ turnstileToken: 'fresh-valid-token-after-timeout' })
        ),
      },
      turnstileBindings
    );
    expect(tsRetryRes.status).toBe(201);

    // Rate limiting: enquiry policy allows 5 requests per IP bucket, 6th returns 429 + Retry-After
    const rateLimitedBindings = buildLocalIntakeBindings(d1);
    for (let i = 1; i <= 5; i += 1) {
      const r = await appNoTurnstile.request(
        '/api/contact',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.77',
            'Idempotency-Key': `b04-ratelimit-000${i}`,
          },
          body: JSON.stringify(
            buildValidEnquiryPayload({
              sourceChannel: 'contact_page',
              email: `rl${i}@example.in`,
            })
          ),
        },
        rateLimitedBindings
      );
      expect(r.status).toBe(201);
    }
    const rlBlocked = await appNoTurnstile.request(
      '/api/contact',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.77',
          'Idempotency-Key': 'b04-ratelimit-0006',
        },
        body: JSON.stringify(
          buildValidEnquiryPayload({ sourceChannel: 'contact_page', email: 'rl6@example.in' })
        ),
      },
      rateLimitedBindings
    );
    expect(rlBlocked.status).toBe(429);
    expect(Number(rlBlocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // Production config rejection: cannot enable intake without approved notice versions + explicit retention, or enable dev bypass
    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: 'https://suvratechnologies.example',
        ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.example',
        ENABLE_ENQUIRY_INTAKE: 'true',
        TURNSTILE_SECRET_KEY: 'secret',
        TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.example',
        CLOUDFLARE_ACCESS_AUD: 'aud',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
        ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.example',
      })
    ).toThrow(/privacy notice versions and explicit retention/i);

    expect(() =>
      validateRuntimeConfig({
        APP_ENV: 'production',
        ALLOWED_ORIGINS: 'https://suvratechnologies.example',
        ALLOWED_PRIVACY_NOTICE_VERSIONS: 'b04-local-test-v1',
      })
    ).toThrow(/Draft or local-test privacy notice versions/i);
  });

  it('3. Guarantees atomic D1 persistence under concurrency, replay without re-consuming Turnstile, collision recovery, pre-commit rollback, stale fencing, and non-blocking notification failure', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    let turnstileVerifyCount = 0;
    const countingTurnstile: TurnstileVerifier = {
      async verify() {
        turnstileVerifyCount += 1;
        return { verified: true, mode: 'cloudflare_siteverify', action: 'enquiry_submit' };
      },
    };

    const app = createApp({
      logSink: () => {},
      turnstileVerifier: countingTurnstile,
    });
    const bindings = buildLocalIntakeBindings(d1, {
      ENFORCE_TURNSTILE: 'true',
      ENABLE_DEV_TURNSTILE_BYPASS: 'false',
      TURNSTILE_SECRET_KEY: 'local-test-secret',
      TURNSTILE_ALLOWED_HOSTNAMES: 'localhost',
    });

    const payloadA = buildValidEnquiryPayload({ email: 'concurrent@example.in' });

    // Concurrent identical requests -> one 201 commit, one 409 in-flight
    const [conc1, conc2] = await Promise.all([
      app.request(
        '/api/enquiries',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': 'b04-conc-same-001',
          },
          body: JSON.stringify(payloadA),
        },
        bindings
      ),
      app.request(
        '/api/enquiries',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': 'b04-conc-same-001',
          },
          body: JSON.stringify(payloadA),
        },
        bindings
      ),
    ]);
    expect([conc1.status, conc2.status].sort()).toEqual([201, 409]);
    expect(turnstileVerifyCount).toBe(1);

    const committedRes = conc1.status === 201 ? conc1 : conc2;
    const committedBody = (await committedRes.json()) as {
      data: { referenceCode: string };
    };

    // Replay with reordered JSON keys & fresh/different Turnstile token -> 201 replay WITHOUT calling Turnstile again
    const reorderedPayload = {
      turnstileToken: 'refreshed-second-turnstile-token',
      privacyNoticeVersion: payloadA.privacyNoticeVersion,
      marketingConsent: false,
      processingConsent: true,
      enquiryNoticeAcknowledged: true,
      timeline: payloadA.timeline,
      budgetRange: payloadA.budgetRange,
      projectDescription: payloadA.projectDescription,
      services: payloadA.services,
      companyName: payloadA.companyName,
      phone: payloadA.phone,
      email: payloadA.email,
      fullName: payloadA.fullName,
      sourceChannel: payloadA.sourceChannel,
    };

    const replayRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-conc-same-001',
        },
        body: JSON.stringify(reorderedPayload),
      },
      bindings
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get('x-idempotency-replayed')).toBe('true');
    const replayBody = (await replayRes.json()) as { data: { referenceCode: string } };
    expect(replayBody.data.referenceCode).toBe(committedBody.data.referenceCode);
    expect(turnstileVerifyCount).toBe(1); // Never re-consumed Turnstile on completed replay!

    // Different payload with same key + same customer -> 409 CONFLICT
    const mismatchRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-conc-same-001',
        },
        body: JSON.stringify({
          ...payloadA,
          projectDescription: 'Completely altered scope that must be rejected.',
        }),
      },
      bindings
    );
    expect(mismatchRes.status).toBe(409);

    // Same Idempotency-Key from a DIFFERENT customer email -> isolated acquisition (prevents cross-customer replay!)
    const otherCustomerRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-conc-same-001',
        },
        body: JSON.stringify({
          ...payloadA,
          email: 'other.person@example.in',
        }),
      },
      bindings
    );
    expect(otherCustomerRes.status).toBe(201);
    const otherCustomerBody = (await otherCustomerRes.json()) as { data: { referenceCode: string } };
    expect(otherCustomerBody.data.referenceCode).not.toBe(committedBody.data.referenceCode);

    // Direct transaction service tests: reference collision recovery, pre-commit failure, stale fencing, and failing notification adapter
    const txService = new D1EnquiryTransactionService();
    const config = validateRuntimeConfig(bindings);
    const normalizedForTx = normalizeAndValidateEnquiry(
      CanonicalEnquiryPayloadSchema.parse(
        buildValidEnquiryPayload({ email: 'tx.atomic@example.in' })
      ),
      { endpoint: 'enquiries', config }
    );

    // Reference collision retry: returns existing referenceCode twice, unique third time
    let genCall = 0;
    const collisionResult = await txService.submitAtomic({
      d1,
      config,
      requestId: crypto.randomUUID(),
      idempotencyKey: 'b04-tx-collision-01',
      normalized: normalizedForTx,
      turnstileExpectedAction: 'enquiry_submit',
      remoteIp: '203.0.113.10',
      ipHash: 'c'.repeat(64),
      turnstileVerifier: countingTurnstile,
      generateReferenceCode: () => {
        genCall += 1;
        return genCall <= 2 ? committedBody.data.referenceCode : 'SUV-2026-UNIQUE9999';
      },
    });
    expect(collisionResult.confirmation.referenceCode).toBe('SUV-2026-UNIQUE9999');

    // Pre-commit failure releases reservation cleanly -> subsequent retry succeeds without duplicate rows
    const preCommitNormalized = normalizeAndValidateEnquiry(
      CanonicalEnquiryPayloadSchema.parse(
        buildValidEnquiryPayload({ email: 'precommit@example.in' })
      ),
      { endpoint: 'enquiries', config }
    );
    await expect(
      txService.submitAtomic({
        d1,
        config,
        requestId: crypto.randomUUID(),
        idempotencyKey: 'b04-tx-precommit-01',
        normalized: preCommitNormalized,
        turnstileExpectedAction: 'enquiry_submit',
        remoteIp: '203.0.113.11',
        ipHash: 'd'.repeat(64),
        turnstileVerifier: countingTurnstile,
        beforeCommitHook: async () => {
          throw new Error('Simulated pre-commit crash');
        },
      })
    ).rejects.toThrow('Simulated pre-commit crash');

    const countBeforeRetry = await d1
      .prepare("SELECT COUNT(*) as total FROM enquiries WHERE email = 'precommit@example.in'")
      .first<{ total: number }>();
    expect(countBeforeRetry?.total).toBe(0);

    const afterPreCommitRetry = await txService.submitAtomic({
      d1,
      config,
      requestId: crypto.randomUUID(),
      idempotencyKey: 'b04-tx-precommit-01',
      normalized: preCommitNormalized,
      turnstileExpectedAction: 'enquiry_submit',
      remoteIp: '203.0.113.11',
      ipHash: 'd'.repeat(64),
      turnstileVerifier: countingTurnstile,
    });
    expect(afterPreCommitRetry.replayed).toBe(false);

    // Stale reservation fencing: newer owner claims reservation token while older request pauses before batch commit
    const staleNormalized = normalizeAndValidateEnquiry(
      CanonicalEnquiryPayloadSchema.parse(
        buildValidEnquiryPayload({ email: 'fencing@example.in' })
      ),
      { endpoint: 'enquiries', config }
    );
    await expect(
      txService.submitAtomic({
        d1,
        config,
        requestId: crypto.randomUUID(),
        idempotencyKey: 'b04-tx-stale-01',
        normalized: staleNormalized,
        turnstileExpectedAction: 'enquiry_submit',
        remoteIp: '203.0.113.12',
        ipHash: 'e'.repeat(64),
        turnstileVerifier: countingTurnstile,
        beforeCommitHook: async ({ scopedKey }) => {
          // Newer request overwrites reservation_token
          await d1
            .prepare("UPDATE idempotency_keys SET reservation_token = ? WHERE scoped_key = ?")
            .bind('newer-owner-reservation-token-9999', scopedKey)
            .run();
        },
      })
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    const staleEnquiryRows = await d1
      .prepare("SELECT COUNT(*) as total FROM enquiries WHERE email = 'fencing@example.in'")
      .first<{ total: number }>();
    expect(staleEnquiryRows?.total).toBe(0);

    // Notification failure MUST NOT roll back or fail committed enquiry (201 Created), schedules retry + logs audit event
    const failingNotifier: EnquiryNotificationAdapter = {
      async send() {
        throw Object.assign(new Error('Downstream SMTP outage'), { code: 'PROVIDER_TIMEOUT' });
      },
    };
    const notifyFailApp = createApp({
      logSink: () => {},
      notificationAdapter: failingNotifier,
    });
    const notifyFailRes = await notifyFailApp.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-notify-fail-001',
        },
        body: JSON.stringify(buildValidEnquiryPayload({ email: 'notifyfail@example.in' })),
      },
      buildLocalIntakeBindings(d1)
    );
    expect(notifyFailRes.status).toBe(201);
    const notifyFailJson = (await notifyFailRes.json()) as { data: { referenceCode: string } };
    const storedFailRow = await d1
      .prepare('SELECT id, notification_status FROM enquiries WHERE reference_code = ?')
      .bind(notifyFailJson.data.referenceCode)
      .first<{ id: string; notification_status: string }>();
    expect(storedFailRow?.notification_status).toBe('failed');

    const outboxJob = await d1
      .prepare('SELECT status, attempt_count, next_retry_at, last_error_code FROM enquiry_notifications WHERE enquiry_id = ?')
      .bind(storedFailRow!.id)
      .first<{
        status: string;
        attempt_count: number;
        next_retry_at: string | null;
        last_error_code: string | null;
      }>();
    expect(outboxJob?.status).toBe('failed');
    expect(outboxJob?.attempt_count).toBe(1);
    expect(outboxJob?.next_retry_at).toBeTruthy();
    expect(outboxJob?.last_error_code).toBe('PROVIDER_TIMEOUT');

    const auditLogsRepo = createAuditLogsRepository(db);
    const notifyAudits = await auditLogsRepo.listBounded({ eventType: 'ENQUIRY_NOTIFICATION_FAILED' });
    expect(notifyAudits.items).toHaveLength(1);
    const replayAudits = await auditLogsRepo.listBounded({ eventType: 'ENQUIRY_DUPLICATE_REPLAYED' });
    expect(replayAudits.items.length).toBeGreaterThanOrEqual(1);
  });

  it('4. Enforces Zero Trust JWT, RBAC, inactive-identity email-allowlist block, bounded pagination, detail access, status transitions, and optimistic concurrency locks on /api/admin/enquiries/*', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const enquiriesRepo = createEnquiriesRepository(db);
    const adminRepo = createAdminIdentitiesRepository(db);

    await enquiriesRepo.create(
      {
        sourceChannel: 'start_project',
        fullName: 'Vikram Joshi',
        email: 'vikram@example.in',
        phone: '+91 9876543211',
        companyName: 'Joshi FinTech',
        services: ['custom-software-development'],
        projectDescription: 'Internal compliance ledger automation portal.',
        budgetRange: '₹3,50,000 – ₹10,00,000',
        timeline: '4 – 8 Weeks',
        lawfulBasis: 'consent',
        enquiryNoticeAcknowledged: true,
        processingConsent: true,
        marketingConsent: false,
        privacyNoticeVersion: 'b04-local-test-v1',
      },
      { id: 'enq-admin-0001', referenceCode: 'SUV-2026-ADM1234567' }
    );

    const ec = await generateEcSigner('b04-admin-ec-1');
    const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
    const app = createApp({
      logSink: () => {},
      jwtVerifier,
      allowTestAdaptersForTesting: true,
    });

    const prodAdminBindings: WorkerBindings = {
      APP_ENV: 'production',
      ALLOWED_ORIGINS: 'https://suvratechnologies.example',
      ADMIN_ALLOWED_ORIGINS: 'https://admin.suvratechnologies.example',
      ENFORCE_TURNSTILE: 'true',
      TURNSTILE_SECRET_KEY: 'prod-turnstile-secret',
      TURNSTILE_ALLOWED_HOSTNAMES: 'suvratechnologies.example',
      ENFORCE_ZERO_TRUST: 'true',
      CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
      ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.example,deactivated.owner@suvratechnologies.example',
      ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies.example',
      IP_HASH_SALT: 'prod-admin-salt-value-16ch',
      DB: d1,
    };

    const now = Math.floor(Date.now() / 1000);
    const signToken = (email: string, sub: string) =>
      signEcJwt(ec.privateKey, 'b04-admin-ec-1', {
        iss: 'https://suvra.cloudflareaccess.com',
        aud: 'suvra-admin-aud',
        sub,
        email,
        exp: now + 300,
      });

    // Missing & malformed auth -> 401
    expect(
      (await app.request('/api/admin/enquiries', undefined, prodAdminBindings)).status
    ).toBe(401);
    expect(
      (
        await app.request(
          '/api/admin/enquiries',
          { headers: { 'CF-Access-Jwt-Assertion': 'invalid.jwt.token' } },
          prodAdminBindings
        )
      ).status
    ).toBe(401);

    // Non-admin email -> 403
    const outsiderToken = await signToken('outsider@example.com', 'sub-outsider');
    expect(
      (
        await app.request(
          '/api/admin/enquiries',
          { headers: { 'CF-Access-Jwt-Assertion': outsiderToken } },
          prodAdminBindings
        )
      ).status
    ).toBe(403);

    // Inactive persistent identity CANNOT bypass via ADMIN_OWNER_EMAILS fallback even if sub changed!
    await adminRepo.registerExplicitIdentity({
      id: 'admin-deact-01',
      provider: 'cloudflare_access',
      providerSubject: 'sub-old-registered',
      issuer: 'https://suvra.cloudflareaccess.com',
      verifiedEmail: 'deactivated.owner@suvratechnologies.example',
      role: 'owner',
      isActive: false,
    });
    const deactivatedToken = await signToken(
      'deactivated.owner@suvratechnologies.example',
      'sub-reissued-new'
    );
    expect(
      (
        await app.request(
          '/api/admin/enquiries',
          { headers: { 'CF-Access-Jwt-Assertion': deactivatedToken } },
          prodAdminBindings
        )
      ).status
    ).toBe(403);

    // Active editor can list with bounded pagination & inspect detail
    const editorToken = await signToken('editor@suvratechnologies.example', 'sub-editor-01');

    // Out-of-bounds pagination limit > 50 rejected -> 400
    expect(
      (
        await app.request(
          '/api/admin/enquiries?limit=51',
          { headers: { 'CF-Access-Jwt-Assertion': editorToken } },
          prodAdminBindings
        )
      ).status
    ).toBe(400);

    const listRes = await app.request(
      '/api/admin/enquiries?limit=10&status=new',
      { headers: { 'CF-Access-Jwt-Assertion': editorToken } },
      prodAdminBindings
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toBe('no-store');
    const listJson = (await listRes.json()) as {
      data: { items: Array<Record<string, unknown>> };
    };
    expect(listJson.data.items).toHaveLength(1);
    // Minimal projection omits private projectDescription, internalNotes, phone, ipHash
    expect(listJson.data.items[0]).not.toHaveProperty('projectDescription');
    expect(listJson.data.items[0]).not.toHaveProperty('internalNotes');
    expect(listJson.data.items[0]).not.toHaveProperty('phone');

    // Detail endpoint
    const detailRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001',
      { headers: { 'CF-Access-Jwt-Assertion': editorToken } },
      prodAdminBindings
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      data: { enquiry: { version: number; status: string; projectDescription: string } };
    };
    expect(detailJson.data.enquiry.version).toBe(1);
    expect(detailJson.data.enquiry.projectDescription).toContain('compliance ledger');

    // Valid status transition: new -> reviewing (version 1 -> 2)
    const ownerToken = await signToken('owner@suvratechnologies.example', 'sub-owner-01');
    const patchRes1 = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerToken,
        },
        body: JSON.stringify({
          status: 'reviewing',
          expectedVersion: 1,
          internalNotes: 'Sensitive private triage note for Ravi only.',
        }),
      },
      prodAdminBindings
    );
    expect(patchRes1.status).toBe(200);
    const patchJson1 = (await patchRes1.json()) as {
      data: { enquiry: { status: string; version: number } };
    };
    expect(patchJson1.data.enquiry.status).toBe('reviewing');
    expect(patchJson1.data.enquiry.version).toBe(2);

    // Stale expectedVersion (1) fails cleanly with 409 CONFLICT
    const stalePatchRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': editorToken,
        },
        body: JSON.stringify({
          status: 'contacted',
          expectedVersion: 1,
        }),
      },
      prodAdminBindings
    );
    expect(stalePatchRes.status).toBe(409);

    // Archive then attempt disallowed direct jump archived -> contacted -> 400
    const archiveRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerToken,
        },
        body: JSON.stringify({ status: 'archived', expectedVersion: 2 }),
      },
      prodAdminBindings
    );
    expect(archiveRes.status).toBe(200);

    const invalidTransitionRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerToken,
        },
        body: JSON.stringify({ status: 'contacted', expectedVersion: 3 }),
      },
      prodAdminBindings
    );
    expect(invalidTransitionRes.status).toBe(400);

    // Cookie-authenticated mutating admin request without Origin or with cross-site Sec-Fetch-Site -> 403 CSRF guard
    const cookieNoOriginRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `CF_Authorization=${ownerToken}`,
        },
        body: JSON.stringify({ status: 'reviewing', expectedVersion: 3 }),
      },
      prodAdminBindings
    );
    expect(cookieNoOriginRes.status).toBe(403);

    const crossSiteFetchRes = await app.request(
      '/api/admin/enquiries/enq-admin-0001/status',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'CF-Access-Jwt-Assertion': ownerToken,
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ status: 'reviewing', expectedVersion: 3 }),
      },
      prodAdminBindings
    );
    expect(crossSiteFetchRes.status).toBe(403);

    // Audit records exist and contain ZERO private internal notes or raw customer email
    const audits = await createAuditLogsRepository(db).listBounded({
      eventType: 'ENQUIRY_STATUS_UPDATED',
    });
    expect(audits.items.length).toBeGreaterThanOrEqual(2);
    const auditSerialized = JSON.stringify(audits.items);
    expect(auditSerialized).not.toContain('Sensitive private triage note');
    expect(auditSerialized).not.toContain('vikram@example.in');
  });

  it('5. Protects privacy in logs, enforces server-determined metadata & consent separation, and purges expired notifications/enquiries while preserving legal hold', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const logs: StructuredLogEntry[] = [];
    const app = createApp({ logSink: (entry) => logs.push(entry) });
    const bindings = buildLocalIntakeBindings(d1, {
      ENQUIRY_RETENTION_DAYS: '30',
    });

    const submitRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-privacy-test-01',
        },
        body: JSON.stringify(
          buildValidEnquiryPayload({
            fullName: 'Deepak Confidential Name',
            email: 'deepak.secret@example.in',
            phone: '+91 9811122233',
            projectDescription: 'Highly confidential architecture scope description.',
            marketingConsent: false,
          })
        ),
      },
      bindings
    );
    expect(submitRes.status).toBe(201);
    const body = (await submitRes.json()) as { data: { referenceCode: string } };

    // Verify structured logs contain zero PII
    const allLogsJson = JSON.stringify(logs);
    expect(allLogsJson).not.toContain('Deepak Confidential Name');
    expect(allLogsJson).not.toContain('deepak.secret@example.in');
    expect(allLogsJson).not.toContain('9811122233');
    expect(allLogsJson).not.toContain('Highly confidential architecture scope');

    // Verify server-determined consent & retention fields
    const saved = await d1
      .prepare(
        'SELECT id, lawful_basis, processing_consent, marketing_consent, privacy_notice_version, retention_until, ip_hash, notification_status FROM enquiries WHERE reference_code = ?'
      )
      .bind(body.data.referenceCode)
      .first<{
        id: string;
        lawful_basis: string;
        processing_consent: number;
        marketing_consent: number;
        privacy_notice_version: string;
        retention_until: string | null;
        ip_hash: string | null;
        notification_status: string;
      }>();
    expect(saved?.lawful_basis).toBe('consent');
    expect(saved?.processing_consent).toBe(1);
    expect(saved?.marketing_consent).toBe(0);
    expect(saved?.privacy_notice_version).toBe('b04-local-test-v1');
    expect(saved?.retention_until).toBeTruthy();
    expect(saved?.ip_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(saved?.notification_status).toBe('skipped'); // Local noop adapter sets skipped, never fake 'sent'

    // Submit a second enquiry placed under legal_hold = 1
    const holdRes = await app.request(
      '/api/enquiries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'b04-privacy-hold-02',
        },
        body: JSON.stringify(
          buildValidEnquiryPayload({
            email: 'legal.hold@example.in',
            marketingConsent: true,
          })
        ),
      },
      bindings
    );
    expect(holdRes.status).toBe(201);
    const holdJson = (await holdRes.json()) as { data: { referenceCode: string } };
    await d1
      .prepare('UPDATE enquiries SET legal_hold = 1 WHERE reference_code = ?')
      .bind(holdJson.data.referenceCode)
      .run();

    // Run cleanup 45 days in the future: first enquiry & its notification purge; legal_hold enquiry + its notification remain untouched
    const futureCutoff = new Date(Date.now() + 45 * 86_400_000).toISOString();
    const dryRun = await runBoundedRetentionCleanup(db, {
      dryRun: true,
      enquiryCutoffIso: futureCutoff,
    });
    expect(dryRun.eligibleOrPurged.enquiries).toBe(1);
    expect(dryRun.eligibleOrPurged.enquiryNotifications).toBe(1);

    const cleanup = await runBoundedRetentionCleanup(db, {
      dryRun: false,
      enquiryCutoffIso: futureCutoff,
      requestId: 'req-b04-cleanup-01',
    });
    expect(cleanup.eligibleOrPurged.enquiries).toBe(1);
    expect(cleanup.eligibleOrPurged.enquiryNotifications).toBe(1);

    const remainingEnquiries = await d1
      .prepare('SELECT reference_code FROM enquiries')
      .all<{ reference_code: string }>();
    expect(remainingEnquiries.results.map((r) => r.reference_code)).toEqual([
      holdJson.data.referenceCode,
    ]);

    const cleanupAudit = await createAuditLogsRepository(db).listBounded({
      eventType: 'ENQUIRY_RETENTION_CLEANUP',
    });
    expect(cleanupAudit.items).toHaveLength(1);
  });
});
