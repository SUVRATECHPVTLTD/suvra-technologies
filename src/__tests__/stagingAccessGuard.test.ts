import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildStagingAccessPlan,
  CLOUDFLARE_API_BASE,
  computeCanonicalAppStateSha256,
  evaluateAccessWriteGate,
  inspectStagingAccessRemote,
  PUBLIC_STAGING_API_PATHS,
  STAGING_ADMIN_API_EXACT_URI,
  STAGING_ADMIN_API_WILDCARD_URI,
  STAGING_ADMIN_APP_NAME,
  STAGING_ADMIN_HOST,
  STAGING_API_ADMIN_APP_NAME,
  validateAccessUpdatePayload,
  VERIFIED_ACCOUNT_ID,
  VERIFIED_OWNER_POLICY_ID,
} from '../../scripts/staging-access-guard.mjs';

const SAMPLE_APP_ID = '11111111-2222-4333-8444-555555555555';
const SAMPLE_AUD = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

function makeRemoteApp(overrides: Record<string, unknown> = {}) {
  return {
    id: SAMPLE_APP_ID,
    name: STAGING_ADMIN_APP_NAME,
    aud: SAMPLE_AUD,
    type: 'self_hosted',
    session_duration: '24h',
    app_launcher_visible: false,
    destinations: [
      {
        type: 'worker',
        worker_id: 'worker-uuid-suvra-admin-staging',
        worker_name: 'suvra-admin-staging',
      },
    ],
    policies: [
      {
        id: VERIFIED_OWNER_POLICY_ID,
        name: 'Suvra-Owner-Only',
        decision: 'allow',
        reusable: true,
        precedence: 1,
        created_at: '2026-12-15T00:00:00Z',
        updated_at: '2026-12-16T00:00:00Z',
        include: [{ email: { email: 'thedreamjob11@gmail.com' } }],
      },
    ],
    ...overrides,
  };
}

function makePublicAdminRemoteApp(overrides: Record<string, unknown> = {}) {
  return makeRemoteApp({
    destinations: [{ type: 'public', uri: STAGING_ADMIN_HOST }],
    ...overrides,
  });
}

function makeRemotePolicies() {
  return [
    {
      id: VERIFIED_OWNER_POLICY_ID,
      name: 'Suvra-Owner-Only',
      decision: 'allow',
      reusable: true,
      session_duration: '24h',
    },
  ];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Cloudflare Access Staging Guard (Read-Only Inspect, Deterministic Hash & Schema Validation)', () => {
  test('1. Inspect uses strictly GET requests, preserves exact account scope, and never exposes tokens', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const secretToken = 'cf_secret_test_token_should_never_leak_987654';
    const app = makeRemoteApp();

    const result = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: secretToken,
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url, method });
        if (url.endsWith('/access/apps')) {
          return jsonResponse({ success: true, result: [{ id: SAMPLE_APP_ID, name: STAGING_ADMIN_APP_NAME, aud: SAMPLE_AUD }] });
        }
        if (url.endsWith(`/access/apps/${SAMPLE_APP_ID}`)) {
          return jsonResponse({ success: true, result: app });
        }
        if (url.endsWith('/access/policies')) {
          return jsonResponse({ success: true, result: makeRemotePolicies() });
        }
        return jsonResponse({ success: false, errors: [{ code: 404, message: 'Not found' }] }, 404);
      },
    });

    expect(result.ok).toBe(true);
    expect(result.writesExecuted).toBe(0);
    expect(calls.length).toBe(3);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.every((c) => c.url.startsWith(`${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/`))).toBe(true);
    expect(result.summary?.stagingAdminAppId).toBe(SAMPLE_APP_ID);
    expect(result.summary?.stagingAdminAud).toBe(SAMPLE_AUD);
    expect(result.summary?.ownerPolicyId).toBe(VERIFIED_OWNER_POLICY_ID);
    expect(JSON.stringify(result)).not.toContain(secretToken);
  });

  test('2. Regression: --inspect, raw remote app, and --plan report the EXACT same canonical SHA-256 hash', async () => {
    const rawApp = makeRemoteApp({
      policies: [
        {
          id: VERIFIED_OWNER_POLICY_ID,
          precedence: 1,
          name: 'Suvra-Owner-Only',
          decision: 'allow',
          reusable: true,
          created_at: '2026-12-15T00:00:00Z',
          updated_at: '2026-12-16T00:00:00Z',
          include: [{ email: { email: 'thedreamjob11@gmail.com' } }],
        },
      ],
    });
    const reorderedRawApp = {
      policies: [
        {
          reusable: true,
          decision: 'allow',
          name: 'Suvra-Owner-Only',
          precedence: 1,
          id: VERIFIED_OWNER_POLICY_ID,
        },
      ],
      destinations: [
        {
          worker_name: 'suvra-admin-staging',
          worker_id: 'worker-uuid-suvra-admin-staging',
          type: 'worker',
        },
      ],
      session_duration: '24h',
      type: 'self_hosted',
      aud: SAMPLE_AUD,
      name: STAGING_ADMIN_APP_NAME,
      id: SAMPLE_APP_ID,
    };

    const inspectRes = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: 'dummy',
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/access/apps')) {
          return jsonResponse({ success: true, result: [{ id: SAMPLE_APP_ID, name: STAGING_ADMIN_APP_NAME, aud: SAMPLE_AUD }] });
        }
        if (url.endsWith(`/access/apps/${SAMPLE_APP_ID}`)) {
          return jsonResponse({ success: true, result: rawApp });
        }
        return jsonResponse({ success: true, result: makeRemotePolicies() });
      },
    });

    const planFromSanitized = buildStagingAccessPlan({
      remoteApps: inspectRes.apps,
      remotePolicies: inspectRes.policies,
      accountId: VERIFIED_ACCOUNT_ID,
    });
    const planFromRaw = buildStagingAccessPlan({
      remoteApps: [rawApp],
      remotePolicies: makeRemotePolicies(),
      accountId: VERIFIED_ACCOUNT_ID,
    });
    const planFromReordered = buildStagingAccessPlan({
      remoteApps: [reorderedRawApp],
      remotePolicies: makeRemotePolicies(),
      accountId: VERIFIED_ACCOUNT_ID,
    });

    const inspectHash = inspectRes.summary?.stagingAdminStateSha256;
    expect(inspectHash).toBe(computeCanonicalAppStateSha256(rawApp));
    expect(planFromSanitized.plan?.expectedRemoteStateSha256).toBe(inspectHash);
    expect(planFromRaw.plan?.expectedRemoteStateSha256).toBe(inspectHash);
    expect(planFromReordered.plan?.expectedRemoteStateSha256).toBe(inspectHash);

    // Inline (non-reusable) policy rule drift MUST change the hash.
    const inlineA = makeRemoteApp({
      policies: [{ id: 'p-1', reusable: false, precedence: 1, include: [{ email: { email: 'a@example.com' } }] }],
    });
    const inlineB = makeRemoteApp({
      policies: [{ id: 'p-1', reusable: false, precedence: 1, include: [{ email: { email: 'b@example.com' } }] }],
    });
    expect(computeCanonicalAppStateSha256(inlineA) === computeCanonicalAppStateSha256(inlineB)).toBe(false);
  });

  test('3. Detects missing token, Access Apps permission, Access Policies permission, and 9109 scope errors with remediation', async () => {
    const missingTokenRes = await inspectStagingAccessRemote({ accountId: VERIFIED_ACCOUNT_ID, token: '' });
    expect(missingTokenRes.ok).toBe(false);
    expect(missingTokenRes.issues[0]?.code).toBe('MISSING_API_TOKEN');
    expect(missingTokenRes.issues[0]?.remediation).toContain('Access: Apps and Policies -> Read');

    const secretToken = 'cf_secret_redaction_check_12345';
    const partialPermRes = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: secretToken,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/access/apps')) {
          return jsonResponse({ success: true, result: [] });
        }
        return jsonResponse(
          { success: false, errors: [{ code: 10000, message: `Authentication error for Bearer ${secretToken}` }] },
          403
        );
      },
    });
    expect(partialPermRes.ok).toBe(false);
    expect(partialPermRes.issues.some((i) => i.code === 'MISSING_ACCESS_POLICIES_PERMISSION')).toBe(true);
    expect(JSON.stringify(partialPermRes)).not.toContain(secretToken);

    const appsPermRes = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: 'dummy',
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/access/apps')) {
          return jsonResponse({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, 403);
        }
        return jsonResponse({ success: false, errors: [{ code: 9109, message: 'Unauthorized to access resource' }] }, 403);
      },
    });
    expect(appsPermRes.ok).toBe(false);
    expect(appsPermRes.issues.some((i) => i.code === 'MISSING_ACCESS_APPS_PERMISSION')).toBe(true);
    expect(appsPermRes.issues.some((i) => i.code === 'UNAUTHORIZED_ACCOUNT_SCOPE')).toBe(true);
  });

  test('4. Mixed Worker + public path destinations are blocked fail-closed and emit a valid separate public-path app plan', () => {
    const app = makeRemoteApp({ self_hosted_domains: ['suvra-admin-staging.suvratech.workers.dev'] });
    const res = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: makeRemotePolicies(),
      accountId: VERIFIED_ACCOUNT_ID,
    });

    expect(res.ok).toBe(false);
    expect(res.dryRun).toBe(true);
    expect(res.writesExecuted).toBe(0);
    expect(res.issues.some((i) => i.code === 'MIXED_DESTINATION_TYPES_BLOCKED')).toBe(true);
    expect(res.plan?.schemaValidation.mixedDestinationTypes).toBe(true);
    expect(res.plan?.preserved.appId).toBe(SAMPLE_APP_ID);
    expect(res.plan?.preserved.aud).toBe(SAMPLE_AUD);
    expect(res.plan?.preserved.ownerPolicyId).toBe(VERIFIED_OWNER_POLICY_ID);

    const sep = res.plan?.recommendedSeparateAppPlan;
    expect(sep?.method).toBe('POST');
    expect(sep?.endpoint).toBe(`${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps`);
    expect(sep?.schemaValidation.ok).toBe(true);
    expect(sep?.requestBody.name).toBe(STAGING_API_ADMIN_APP_NAME);
    expect(sep?.requestBody.destinations).toEqual([
      { type: 'public', uri: STAGING_ADMIN_API_EXACT_URI },
      { type: 'public', uri: STAGING_ADMIN_API_WILDCARD_URI },
    ]);
    expect(sep?.requestBody.policies).toEqual([{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }]);
    expect(sep?.leavesExistingAppUntouched.appId).toBe(SAMPLE_APP_ID);
    expect(sep?.leavesExistingAppUntouched.aud).toBe(SAMPLE_AUD);
  });

  test('5. Homogeneous public-destination app passes same-app PUT schema validation preserving AUD, policy, and public API routes', () => {
    const app = makePublicAdminRemoteApp({ self_hosted_domains: [STAGING_ADMIN_HOST] });
    const res = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: makeRemotePolicies(),
      accountId: VERIFIED_ACCOUNT_ID,
    });

    expect(res.ok).toBe(true);
    expect(res.writesExecuted).toBe(0);
    expect(res.plan?.method).toBe('PUT');
    expect(res.plan?.endpoint).toBe(`${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${SAMPLE_APP_ID}`);
    expect(res.plan?.schemaValidation.ok).toBe(true);
    expect(res.plan?.schemaValidation.mixedDestinationTypes).toBe(false);
    expect(res.plan?.preserved.aud).toBe(SAMPLE_AUD);
    expect(res.plan?.preserved.ownerPolicyId).toBe(VERIFIED_OWNER_POLICY_ID);

    const body = res.plan!.requestBody as Record<string, unknown>;
    expect<unknown>(body.self_hosted_domains).toBe(undefined);
    expect<unknown>(body.aud).toBe(undefined);
    expect<unknown>(body.id).toBe(undefined);
    expect(body.destinations).toEqual([
      { type: 'public', uri: STAGING_ADMIN_HOST },
      { type: 'public', uri: STAGING_ADMIN_API_EXACT_URI },
      { type: 'public', uri: STAGING_ADMIN_API_WILDCARD_URI },
    ]);
    expect(res.plan?.accessiblePublicApiSamplePaths).toEqual([...PUBLIC_STAGING_API_PATHS]);
  });

  test('6. Schema validator rejects deprecated fields, read-only fields, cross-type fields, and invalid policies', () => {
    const bad = validateAccessUpdatePayload({
      id: SAMPLE_APP_ID,
      aud: SAMPLE_AUD,
      name: STAGING_ADMIN_APP_NAME,
      type: 'self_hosted',
      self_hosted_domains: [STAGING_ADMIN_HOST],
      destinations: [
        { type: 'worker', worker_id: 'w-1', uri: STAGING_ADMIN_HOST },
        { type: 'public', worker_id: 'w-2' },
      ],
      policies: [{ id: '', precedence: 0 }],
    });
    expect(bad.ok).toBe(false);
    const codes = bad.issues.map((i) => i.code);
    expect(codes).toContain('READ_ONLY_FIELD_IN_WRITE_PAYLOAD');
    expect(codes).toContain('DEPRECATED_SELF_HOSTED_DOMAINS_FIELD');
    expect(codes).toContain('CROSS_TYPE_DESTINATION_FIELD');
    expect(codes).toContain('MISSING_PUBLIC_DESTINATION_URI');
    expect(codes).toContain('MIXED_DESTINATION_TYPES_BLOCKED');
    expect(codes).toContain('INVALID_POLICY_REFERENCE');
  });

  test('7. Rejects Worker-wide API destination, wrong account/app ID, missing policy, and duplicate app names', () => {
    const apiWorkerWide = buildStagingAccessPlan({
      remoteApps: [
        makeRemoteApp({
          destinations: [
            { type: 'worker', worker_id: 'api-id', worker_name: 'suvra-api-staging' },
          ],
        }),
      ],
      remotePolicies: makeRemotePolicies(),
    });
    expect(apiWorkerWide.ok).toBe(false);
    expect(apiWorkerWide.issues.some((i) => i.code === 'WORKER_WIDE_API_DESTINATION_DETECTED')).toBe(true);
    expect(apiWorkerWide.issues.some((i) => i.code === 'PUBLIC_API_PATH_CONFLICT')).toBe(true);

    const apiHostWide = buildStagingAccessPlan({
      remoteApps: [
        makeRemoteApp({
          destinations: [
            { type: 'public', uri: STAGING_ADMIN_HOST },
            { type: 'public', uri: 'suvra-api-staging.suvratech.workers.dev' },
          ],
        }),
      ],
      remotePolicies: makeRemotePolicies(),
    });
    expect(apiHostWide.ok).toBe(false);
    expect(apiHostWide.issues.some((i) => i.code === 'WORKER_WIDE_API_DESTINATION_DETECTED')).toBe(true);

    const wrongAccount = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: makeRemotePolicies(),
      accountId: '00000000000000000000000000000000',
    });
    expect(wrongAccount.ok).toBe(false);
    expect(wrongAccount.issues.some((i) => i.code === 'ACCOUNT_ID_MISMATCH')).toBe(true);

    const duplicateApps = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp({ id: 'a1' }), makePublicAdminRemoteApp({ id: 'a2' })],
      remotePolicies: makeRemotePolicies(),
    });
    expect(duplicateApps.ok).toBe(false);
    expect(duplicateApps.issues.some((i) => i.code === 'AMBIGUOUS_STAGING_ADMIN_APP')).toBe(true);

    const missingPolicy = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: [],
    });
    expect(missingPolicy.ok).toBe(false);
    expect(missingPolicy.issues.some((i) => i.code === 'OWNER_POLICY_NOT_FOUND')).toBe(true);
  });

  test('8. Write gate requires owner approval, exact account, app ID, and state SHA-256 while keeping writes disabled', () => {
    const planRes = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: makeRemotePolicies(),
    });
    expect(planRes.ok).toBe(true);

    const missingChecks = evaluateAccessWriteGate({
      accountId: 'wrong',
      appId: 'wrong-app',
      expectedStateSha256: 'stale',
      env: {},
      planResult: planRes,
    });
    expect(missingChecks.allowed).toBe(false);
    expect(missingChecks.writesExecuted).toBe(0);
    expect(missingChecks.blockers.map((b) => b.code)).toContain('OWNER_APPROVAL_REQUIRED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('ACCOUNT_ID_MISMATCH');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('APP_ID_VERIFICATION_FAILED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('REMOTE_STATE_DRIFT_OR_UNVERIFIED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('WRITE_EXECUTION_DISABLED_IN_PHASE');

    const allVerified = evaluateAccessWriteGate({
      accountId: VERIFIED_ACCOUNT_ID,
      appId: SAMPLE_APP_ID,
      expectedStateSha256: planRes.plan!.expectedRemoteStateSha256,
      env: { OWNER_ACCESS_UPDATE_APPROVED: 'true' },
      planResult: planRes,
    });
    expect(allVerified.allowed).toBe(false);
    expect(allVerified.blockers.map((b) => b.code)).toEqual(['WRITE_EXECUTION_DISABLED_IN_PHASE']);
  });

  test('9. CLI runs offline --plan via snapshot file and rejects credential or write flags', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-access-guard-'));
    try {
      const snapPath = path.join(tmp, 'snapshot.json');
      fs.writeFileSync(
        snapPath,
        JSON.stringify({ apps: [makePublicAdminRemoteApp()], policies: makeRemotePolicies() })
      );

      const out = execFileSync(
        'node',
        ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--json'],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const parsed = JSON.parse(out);
      expect(parsed.ok).toBe(true);
      expect(parsed.writesExecuted).toBe(0);

      for (const badArgs of [['--token', 'abc'], ['--apply'], ['--execute-remote']]) {
        let exitedNonZero = false;
        try {
          execFileSync('node', ['scripts/staging-access-guard.mjs', ...badArgs], {
            cwd: process.cwd(),
            stdio: 'pipe',
          });
        } catch {
          exitedNonZero = true;
        }
        expect(exitedNonZero).toBe(true);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
