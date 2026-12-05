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

async function setupAdminHarness(d1: D1Database) {
  const db = createDatabaseClient(d1);
  const adminRepo = createAdminIdentitiesRepository(db);
  await adminRepo.registerExplicitIdentity({
    id: 'b07-owner-01',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b07-owner',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'owner@suvratechnologies.in',
    role: 'owner',
    isActive: true,
  });
  await adminRepo.registerExplicitIdentity({
    id: 'b07-editor-01',
    provider: 'cloudflare_access',
    providerSubject: 'sub-b07-editor',
    issuer: 'https://suvra.cloudflareaccess.com',
    verifiedEmail: 'editor@suvratechnologies.in',
    role: 'editor',
    isActive: true,
  });

  const ec = await generateEcSigner('ec-b07-admin');
  const jwtVerifier = createZeroTrustJwtVerifier(async () => ({ keys: [ec.publicJwk] }));
  const app = createApp({
    logSink: () => {},
    jwtVerifier,
    allowTestAdaptersForTesting: true,
  });

  const now = Math.floor(Date.now() / 1_000);
  const ownerJwt = await signEcJwt(ec.privateKey, 'ec-b07-admin', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b07-owner',
    email: 'owner@suvratechnologies.in',
    exp: now + 600,
  });
  const editorJwt = await signEcJwt(ec.privateKey, 'ec-b07-admin', {
    iss: 'https://suvra.cloudflareaccess.com',
    aud: 'suvra-admin-aud',
    sub: 'sub-b07-editor',
    email: 'editor@suvratechnologies.in',
    exp: now + 600,
  });

  const env: WorkerBindings = {
    APP_ENV: 'local',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.7.0-b07',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    ADMIN_ALLOWED_ORIGINS: 'http://localhost:3000',
    ENABLE_ASSISTANT_AI: 'true',
    ASSISTANT_PROVIDER_MODE: 'synthetic_local',
    ASSISTANT_AI_MODEL: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    ASSISTANT_MAX_DAILY_REQUESTS: '500',
    ASSISTANT_MAX_DAILY_NEURONS: '8000',
    ASSISTANT_MAX_SESSION_REQUESTS: '10',
    ASSISTANT_SESSION_WINDOW_SECONDS: '600',
    ASSISTANT_REQUEST_TIMEOUT_MS: '12000',
    ASSISTANT_MAX_INPUT_CHARS: '500',
    ASSISTANT_MAX_OUTPUT_TOKENS: '450',
    ASSISTANT_MAX_CONTEXT_TURNS: '4',
    ENFORCE_ZERO_TRUST: 'true',
    DEV_AUTH_BYPASS: 'false',
    CLOUDFLARE_ACCESS_AUD: 'suvra-admin-aud',
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    ADMIN_EDITOR_EMAILS: 'editor@suvratechnologies.in',
    ENFORCE_TURNSTILE: 'false',
    ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    IP_HASH_SALT: 'b07-admin-salt-value-1234567890',
    DB: d1,
  };

  return { app, env, ownerJwt, editorJwt };
}

describe('Suvra API Worker — B07 Zero Trust Admin Assistant Config & AI Knowledge Lifecycle', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Enforces Zero Trust authentication and Owner vs Editor RBAC on /api/admin/assistant* and kill switch', async () => {
    const d1 = getTestD1Binding();
    const { app, env, ownerJwt, editorJwt } = await setupAdminHarness(d1);

    // Unauthenticated rejected
    const unauth = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant', {
        headers: { Origin: 'http://localhost:3000' },
      }),
      env
    );
    expect(unauth.status).toBe(401);

    // Editor can inspect config and usage
    const editorGet = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant', {
        headers: {
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
      }),
      env
    );
    expect(editorGet.status).toBe(200);
    const getBody = (await editorGet.json()) as {
      data: { config: { version: number; aiBackendEnabled: number }; models: unknown[] };
    };
    expect(getBody.data.config.aiBackendEnabled).toBe(0);
    expect(getBody.data.models.length).toBe(3);

    const editorUsage = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant/usage?days=7', {
        headers: {
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
      }),
      env
    );
    expect(editorUsage.status).toBe(200);

    // Editor cannot toggle kill switch or update config
    const editorKill = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant/kill-switch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ expectedVersion: 1, aiBackendEnabled: true }),
      }),
      env
    );
    expect(editorKill.status).toBe(403);

    // Owner toggles kill switch cleanly
    const ownerKill = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant/kill-switch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          expectedVersion: getBody.data.config.version,
          aiBackendEnabled: true,
          reason: 'Enable local AI preview',
        }),
      }),
      env
    );
    expect(ownerKill.status).toBe(200);
    const killJson = (await ownerKill.json()) as {
      data: { aiBackendEnabled: number; version: number };
    };
    expect(killJson.data.aiBackendEnabled).toBe(1);
    expect(killJson.data.version).toBe(2);

    // Stale version conflict returns 409
    const staleKill = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant/kill-switch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: 1, aiBackendEnabled: false }),
      }),
      env
    );
    expect(staleKill.status).toBe(409);

    // Owner cannot set neuron ceiling above runtime cap (8000)
    const exceedCap = await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({
          expectedVersion: 2,
          enabled: true,
          aiBackendEnabled: true,
          activeModelId: '@cf/meta/llama-3.2-1b-instruct',
          maxInputChars: 500,
          maxOutputTokens: 350,
          maxContextTurns: 4,
          maxSessionAiRequests: 8,
          sessionWindowSeconds: 600,
          dailyAiBudgetRequests: 500,
          dailyNeuronBudget: 9500,
          requestTimeoutMs: 12000,
          welcomeMessage: 'Welcome to Suvra Technologies AI guide!',
          fallbackMessage: 'Please contact us at ofclsuvratech@gmail.com for assistance.',
        }),
      }),
      env
    );
    expect(exceedCap.status).toBe(400);
  });

  it('2. Enforces AI knowledge Draft -> Review -> Owner Approve -> Publish -> Unpublish lifecycle and grounding isolation', async () => {
    const d1 = getTestD1Binding();
    const { app, env, ownerJwt, editorJwt } = await setupAdminHarness(d1);

    // Enable AI backend for grounding verification
    await app.fetch(
      new Request('http://localhost:8787/api/admin/assistant/kill-switch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: 1, aiBackendEnabled: true }),
      }),
      env
    );

    // 1. Editor creates a new draft AI knowledge entry
    const createRes = await app.fetch(
      new Request('http://localhost:8787/api/admin/ai-knowledge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({
          slug: 'industry-healthcare-compliance-guide',
          category: 'industry',
          title: 'Healthcare Workflow Grounding Guide',
          summaryEn:
            'DRAFT_ONLY_SECRET_HEALTHCARE_MARKER: Suvra builds audit-logged clinic appointment and patient portal workflows.',
          summaryHi: 'क्लीनिक और हेल्थकेयर वर्कफ़्लो के लिए सुरक्षित वेब पोर्टल।',
          summaryHinglish: 'Healthcare clinics ke liye audit-ready portals aur scheduling.',
          keywords: ['healthcare', 'clinic', 'patient portal', 'appointment'],
          internalRoute: '/industries',
          changeSummary: 'Initial healthcare KB draft',
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { entry: { id: string; version: number; status: string }; revision: { id: string } };
    };
    const entryId = created.data.entry.id;
    const revId = created.data.revision.id;
    expect(created.data.entry.status).toBe('draft');

    // Draft MUST NOT appear in /api/chat grounding before Owner publishes
    const chatDraftCheck = await app.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
        body: JSON.stringify({
          message: 'Compare clinic healthcare portal architecture trade-offs',
          conversationId: 'conv-kb-draft-check',
          currentPage: '/industries',
          limitedConversationContext: [],
        }),
      }),
      env
    );
    const draftChatBody = (await chatDraftCheck.json()) as { data: { message: string } };
    expect(draftChatBody.data.message).not.toContain('DRAFT_ONLY_SECRET_HEALTHCARE_MARKER');

    // 2. Editor submits for review (permitted), cannot self-approve (403)
    const submitRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/submit-review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ expectedVersion: created.data.entry.version, revisionId: revId }),
      }),
      env
    );
    expect(submitRes.status).toBe(200);
    const submitted = (await submitRes.json()) as { data: { entry: { version: number } } };

    const editorApproveRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
        body: JSON.stringify({ expectedVersion: submitted.data.entry.version, revisionId: revId }),
      }),
      env
    );
    expect(editorApproveRes.status).toBe(403);

    // 3. Owner approves & publishes
    const approveRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: submitted.data.entry.version, revisionId: revId }),
      }),
      env
    );
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as { data: { entry: { version: number } } };

    const publishRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: approved.data.entry.version, revisionId: revId }),
      }),
      env
    );
    expect(publishRes.status).toBe(200);
    const published = (await publishRes.json()) as { data: { entry: { version: number; status: string } } };
    expect(published.data.entry.status).toBe('published');

    // Now /api/chat grounds on the published revision
    const chatPubCheck = await app.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
        body: JSON.stringify({
          message: 'Compare clinic healthcare portal architecture trade-offs',
          conversationId: 'conv-kb-pub-check',
          currentPage: '/industries',
          limitedConversationContext: [],
        }),
      }),
      env
    );
    const pubChatBody = (await chatPubCheck.json()) as { data: { message: string } };
    expect(pubChatBody.data.message).toContain('DRAFT_ONLY_SECRET_HEALTHCARE_MARKER');

    // 4. Owner unpublishes and archives, plus verifies revisions & audit events
    const unpubRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/unpublish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': ownerJwt,
        },
        body: JSON.stringify({ expectedVersion: published.data.entry.version }),
      }),
      env
    );
    expect(unpubRes.status).toBe(200);
    const unpubData = (await unpubRes.json()) as { data: { entry: { version: number; status: string } } };
    expect(unpubData.data.entry.status).toBe('unpublished');

    const revListRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/ai-knowledge/${entryId}/revisions`, {
        headers: {
          Origin: 'http://localhost:3000',
          'CF-Access-Jwt-Assertion': editorJwt,
        },
      }),
      env
    );
    expect(revListRes.status).toBe(200);

    const auditCount = await d1
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_category = 'assistant'")
      .first<{ cnt: number }>();
    expect((auditCount?.cnt ?? 0) >= 4).toBe(true);
  });
});
