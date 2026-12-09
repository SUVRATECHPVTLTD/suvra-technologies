import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabaseClient } from '../src/db/client';
import { createEnquiriesRepository } from '../src/db/repositories';
import { InMemorySecurityAuditSink } from '../src/lib/security/audit';
import { neutralizeCsvCell } from '../src/routes/adminEnquiries';
import type { WorkerBindings } from '../src/types/api';
import { resetAndMigrateTestD1 } from './helpers/d1Harness';

const OWNER_EMAIL = 'owner.b08@suvratechnologies.in';
const EDITOR_EMAIL = 'editor.b08@suvratechnologies.in';

function buildLocalAdminBindings(
  d1: D1Database,
  overrides?: Partial<WorkerBindings>
): WorkerBindings {
  return {
    APP_ENV: 'local',
    APP_NAME: 'suvra-api',
    APP_VERSION: '0.8.0-b08',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    ADMIN_ALLOWED_ORIGINS: 'http://localhost:3001,https://admin.suvratechnologies.in',
    ENABLE_ENQUIRY_INTAKE: 'true',
    ENABLE_PUBLIC_CMS_API: 'false',
    ENABLE_PRICING_PUBLICATION: 'false',
    ENABLE_MEDIA_STORAGE: 'false',
    ENABLE_PUBLIC_MEDIA_DELIVERY: 'false',
    ENABLE_PRIVATE_ATTACHMENTS: 'false',
    ENABLE_ASSISTANT_AI: 'false',
    ASSISTANT_PROVIDER_MODE: 'disabled',
    ENFORCE_TURNSTILE: 'false',
    ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    ENFORCE_ZERO_TRUST: 'false',
    DEV_AUTH_BYPASS: 'true',
    DEV_AUTH_EMAIL: OWNER_EMAIL,
    ADMIN_OWNER_EMAILS: OWNER_EMAIL,
    ADMIN_EDITOR_EMAILS: EDITOR_EMAIL,
    IP_HASH_SALT: 'b08-local-test-salt-16ch',
    DB: d1,
    ...overrides,
  };
}

describe('B08 Targeted Admin Backend Endpoints & Dev Role Switcher', () => {
  let d1: D1Database;

  beforeEach(async () => {
    const setup = await resetAndMigrateTestD1({ seed: true });
    d1 = setup.d1;
  });

  it('1. Serves GET /api/admin/overview with indexed counts for Owner and redacts Owner-only sections for Editor', async () => {
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = buildLocalAdminBindings(d1);
    const repo = createEnquiriesRepository(createDatabaseClient(d1));

    await repo.create({
      sourceChannel: 'start_project',
      fullName: 'Aarav Sharma',
      email: 'aarav@example.com',
      companyName: 'Aarav Works',
      services: ['website-development'],
      projectDescription: 'Building a fast company website with Cloudflare.',
      budgetRange: '₹50,000 – ₹1,50,000',
      timeline: '4 – 8 Weeks',
      lawfulBasis: 'consent',
      enquiryNoticeAcknowledged: true,
      privacyNoticeVersion: 'b04-local-test-v1',
    });

    const ownerRes = await app.request(
      '/api/admin/overview',
      {
        headers: { 'X-Dev-Auth-Email': OWNER_EMAIL },
      },
      env
    );
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get('cache-control')).toBe('no-store');
    const ownerJson = (await ownerRes.json()) as {
      success: true;
      data: {
        actorRole: string;
        enquiries: { total: number; newCount: number };
        pricing: { totalServices: number; publishedCount: number };
        assistant: { knowledgeTotal: number; aiBackendEnabled: boolean };
        privateAttachments: Record<string, unknown> | null;
        auditSummary: Record<string, unknown> | null;
        readinessGates: Record<string, unknown> | null;
      };
    };
    expect(ownerJson.data.actorRole).toBe('owner');
    expect(ownerJson.data.enquiries.total).toBe(1);
    expect(ownerJson.data.enquiries.newCount).toBe(1);
    expect(ownerJson.data.pricing.totalServices).toBe(14);
    expect(ownerJson.data.pricing.publishedCount).toBe(0);
    expect(ownerJson.data.assistant.knowledgeTotal).toBe(20);
    expect(ownerJson.data.assistant.aiBackendEnabled).toBe(false);
    expect(ownerJson.data.privateAttachments).not.toBeNull();
    expect(ownerJson.data.auditSummary).not.toBeNull();
    expect(ownerJson.data.readinessGates).not.toBeNull();

    const editorRes = await app.request(
      '/api/admin/overview',
      {
        headers: { 'X-Dev-Auth-Email': EDITOR_EMAIL },
      },
      env
    );
    expect(editorRes.status).toBe(200);
    const editorJson = (await editorRes.json()) as {
      data: {
        actorRole: string;
        privateAttachments: unknown;
        auditSummary: unknown;
        readinessGates: unknown;
      };
    };
    expect(editorJson.data.actorRole).toBe('editor');
    expect(editorJson.data.privateAttachments).toBeNull();
    expect(editorJson.data.auditSummary).toBeNull();
    expect(editorJson.data.readinessGates).toBeNull();
  });

  it('2. Supports sourceChannel and escaped q search filtering on /api/admin/enquiries and Owner-only CSV export with formula neutralization', async () => {
    const auditSink = new InMemorySecurityAuditSink();
    const app = createApp({ logSink: () => {}, auditSink, allowTestAdaptersForTesting: true });
    const env = buildLocalAdminBindings(d1);
    const repo = createEnquiriesRepository(createDatabaseClient(d1));

    await repo.create({
      sourceChannel: 'start_project',
      fullName: '=CMD("calc")',
      email: 'formula.lead@example.com',
      companyName: '+Hyper_Growth%Labs',
      services: ['custom-software-development'],
      projectDescription: 'Enterprise ERP portal architecture and security integration.',
      budgetRange: '₹3,50,000 – ₹10,00,000',
      timeline: '2 – 4 Months',
      lawfulBasis: 'consent',
      enquiryNoticeAcknowledged: true,
      privacyNoticeVersion: 'b04-local-test-v1',
    });

    await repo.create({
      sourceChannel: 'contact_page',
      fullName: '@SUM(1+1)',
      email: 'normal.contact@example.com',
      companyName: '-MinusCorp',
      services: [],
      projectDescription: 'General consultation request regarding IT systems.',
      budgetRange: 'Custom Scope',
      timeline: 'Flexible / Exploratory',
      lawfulBasis: 'pre_contractual_request',
      enquiryNoticeAcknowledged: true,
      privacyNoticeVersion: 'b04-local-test-v1',
    });

    // Wildcard search should match literal `_` without matching arbitrary chars
    const wildcardSearch = await app.request(
      '/api/admin/enquiries?q=' + encodeURIComponent('_Growth%') + '&sourceChannel=start_project',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      env
    );
    expect(wildcardSearch.status).toBe(200);
    const searchJson = (await wildcardSearch.json()) as {
      data: { items: Array<{ companyName: string | null }> };
    };
    expect(searchJson.data.items).toHaveLength(1);
    expect(searchJson.data.items[0]!.companyName).toBe('+Hyper_Growth%Labs');

    // Editor forbidden from CSV export
    const editorExport = await app.request(
      '/api/admin/enquiries/export',
      { headers: { 'X-Dev-Auth-Email': EDITOR_EMAIL } },
      env
    );
    expect(editorExport.status).toBe(403);

    // Owner CSV export succeeds with no-store, Content-Disposition, and neutralized formula prefixes
    const ownerExport = await app.request(
      '/api/admin/enquiries/export?limit=250',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      env
    );
    expect(ownerExport.status).toBe(200);
    expect(ownerExport.headers.get('content-type')).toContain('text/csv');
    expect(ownerExport.headers.get('cache-control')).toBe('no-store');
    expect(ownerExport.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ownerExport.headers.get('content-disposition')).toMatch(
      /attachment; filename="suvra-enquiries-export-\d{4}-\d{2}-\d{2}\.csv"/
    );

    const csvText = await ownerExport.text();
    expect(csvText).toContain('"\'=CMD(""calc"")"');
    expect(csvText).toContain('"\'+Hyper_Growth%Labs"');
    expect(csvText).toContain('"\'@SUM(1+1)"');
    expect(csvText).toContain('"\'-MinusCorp"');

    expect(
      auditSink.getEvents().some((e) => e.eventType === 'ENQUIRY_EXPORTED' && e.outcome === 'allow')
    ).toBe(true);
  });

  it('3. Filters /api/admin/audit-logs by eventCategory & outcome and serves enriched security context', async () => {
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = buildLocalAdminBindings(d1);

    // Trigger an RBAC deny for Editor on audit logs
    const denied = await app.request(
      '/api/admin/audit-logs',
      { headers: { 'X-Dev-Auth-Email': EDITOR_EMAIL } },
      env
    );
    expect(denied.status).toBe(403);

    const filteredLogs = await app.request(
      '/api/admin/audit-logs?eventCategory=rbac&outcome=deny',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      env
    );
    expect(filteredLogs.status).toBe(200);
    const logsJson = (await filteredLogs.json()) as {
      data: { items: Array<{ eventCategory: string; outcome: string; eventType: string }> };
    };
    expect(logsJson.data.items.length).toBeGreaterThanOrEqual(1);
    expect(logsJson.data.items.every((item) => item.eventCategory === 'rbac' && item.outcome === 'deny')).toBe(
      true
    );

    const secCtx = await app.request(
      '/api/admin/security/context',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      env
    );
    expect(secCtx.status).toBe(200);
    const secJson = (await secCtx.json()) as {
      data: {
        environment: string;
        zeroTrustEnforced: boolean;
        runtimeFlags: { enablePricingPublication: boolean; devAuthBypass: boolean };
        limits: { assistantMaxDailyNeurons: number };
        backupReadiness: {
          statusSource: string;
          configured: boolean;
          remoteBackupEnabled: boolean;
          scheduleEnabled: boolean;
          retentionEnabled: boolean;
          operatorMode: string;
        };
      };
    };
    expect(secJson.data.environment).toBe('local');
    expect(secJson.data.zeroTrustEnforced).toBe(false);
    expect(secJson.data.runtimeFlags.enablePricingPublication).toBe(false);
    expect(secJson.data.runtimeFlags.devAuthBypass).toBe(true);
    expect(secJson.data.limits.assistantMaxDailyNeurons).toBe(8000);
    expect(secJson.data.backupReadiness.statusSource).toBe('unconfigured_isolated_runner');
    expect(secJson.data.backupReadiness.configured).toBe(false);
    expect(secJson.data.backupReadiness.remoteBackupEnabled).toBe(false);
    expect(secJson.data.backupReadiness.scheduleEnabled).toBe(false);
    expect(secJson.data.backupReadiness.retentionEnabled).toBe(false);
    expect(secJson.data.backupReadiness.operatorMode).toBe('isolated_cli_only');

    const editorSecCtx = await app.request(
      '/api/admin/security/context',
      { headers: { 'X-Dev-Auth-Email': EDITOR_EMAIL } },
      env
    );
    expect(editorSecCtx.status).toBe(403);
  });

  it('4. Rejects non-allowlisted X-Dev-Auth-Email, ignores dev header when ENFORCE_ZERO_TRUST=true, and allows admin CORS preflight', async () => {
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const localEnv = buildLocalAdminBindings(d1);

    // Non-allowlisted dev email rejected
    const outsiderDev = await app.request(
      '/api/admin/me',
      { headers: { 'X-Dev-Auth-Email': 'outsider@attacker.example' } },
      localEnv
    );
    expect(outsiderDev.status).toBe(403);

    // Strict Zero Trust rejects even with X-Dev-Auth-Email
    const strictEnv = buildLocalAdminBindings(d1, {
      ENFORCE_ZERO_TRUST: 'true',
      DEV_AUTH_BYPASS: 'false',
      CLOUDFLARE_ACCESS_AUD: 'aud-1',
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://suvra.cloudflareaccess.com',
    });
    const bypassedAttempt = await app.request(
      '/api/admin/me',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      strictEnv
    );
    expect(bypassedAttempt.status).toBe(401);

    // Admin CORS preflight supports localhost:3001 + X-Dev-Auth-Email
    const preflight = await app.request(
      '/api/admin/overview',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:3001',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'Content-Type, X-Dev-Auth-Email',
        },
      },
      localEnv
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:3001');
  });

  it('5. Excludes internal governance columns from default CSV export and neutralizes adversarial spreadsheet smuggling payloads', async () => {
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = buildLocalAdminBindings(d1);
    const repo = createEnquiriesRepository(createDatabaseClient(d1));

    await repo.create({
      sourceChannel: 'start_project',
      fullName: ' \u200B\u0007=HYPERLINK("https://evil.example","Click")',
      email: 'adv.csv@example.com',
      phone: '+91 72819 21311',
      companyName: '\uFF1DSUM(A1:A2)',
      services: ['custom-software-development'],
      projectDescription: 'Adversarial CSV trigger verification with control characters.',
      budgetRange: '₹1,50,000 – ₹3,50,000',
      timeline: '4 – 8 Weeks',
      lawfulBasis: 'consent',
      enquiryNoticeAcknowledged: true,
      privacyNoticeVersion: 'b04-local-test-v1',
    });

    await repo.create({
      sourceChannel: 'contact_page',
      fullName: '\t\uFEFF@IMPORTXML("https://evil.example","//a")',
      email: 'adv.csv2@example.com',
      companyName: ' \u2212CMD("calc")',
      services: [],
      projectDescription: 'Second adversarial payload testing leading tab, ZWSP, and Unicode minus.',
      budgetRange: 'Custom Scope',
      timeline: 'Flexible / Exploratory',
      lawfulBasis: 'pre_contractual_request',
      enquiryNoticeAcknowledged: true,
      privacyNoticeVersion: 'b04-local-test-v1',
    });

    const exportRes = await app.request(
      '/api/admin/enquiries/export?limit=250',
      { headers: { 'X-Dev-Auth-Email': OWNER_EMAIL } },
      env
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('cache-control')).toBe('no-store');

    const csvText = await exportRes.text();
    const [headerLine = '', ...dataLines] = csvText.split('\r\n');
    expect(headerLine).toBe(
      '"referenceCode","status","sourceChannel","fullName","email","phone","companyName","services","budgetRange","timeline","notificationStatus","createdAt","updatedAt"'
    );
    expect(headerLine).not.toContain('lawfulBasis');
    expect(headerLine).not.toContain('privacyNoticeVersion');
    expect(headerLine).not.toContain('legalHold');
    expect(dataLines.length).toBe(2);

    // Every trigger variant is neutralized with leading apostrophe inside RFC 4180 quotes
    expect(csvText).toContain('"\'=HYPERLINK(""https://evil.example"",""Click"")"');
    expect(csvText).toContain('"\'\uFF1DSUM(A1:A2)"');
    expect(csvText).toContain('"\'@IMPORTXML(""https://evil.example"",""//a"")"');
    expect(csvText).toContain('"\'\u2212CMD(""calc"")"');
    expect(csvText).toContain('"\'+91 72819 21311"');

    // Direct unit check on untrimmed adversarial payloads (whitespace/ZWSP/C0/C1/fullwidth/newlines)
    expect(neutralizeCsvCell(' \u200B\u0007=HYPERLINK("https://evil.example","Click")')).toBe(
      '"\' =HYPERLINK(""https://evil.example"",""Click"")"'
    );
    expect(neutralizeCsvCell('\t\uFEFF@IMPORTXML("https://evil.example","//a")')).toBe(
      '"\'\t@IMPORTXML(""https://evil.example"",""//a"")"'
    );
    expect(neutralizeCsvCell(' \u2212CMD("calc")')).toBe('"\' \u2212CMD(""calc"")"');
    expect(neutralizeCsvCell(' \uFF0B1+1')).toBe('"\' \uFF0B1+1"');
    expect(neutralizeCsvCell('line1\r\n=1+1')).toBe('"line1 =1+1"');
  });
});
