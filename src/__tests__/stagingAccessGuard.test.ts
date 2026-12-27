import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildStagingAccessPlan,
  canonicalizeAppState,
  CLOUDFLARE_API_BASE,
  computeCanonicalAppStateSha256,
  computeOwnerEmailSha256,
  computePolicySecuritySha256,
  evaluateAccessWriteGate,
  inspectStagingAccessRemote,
  parseAndValidatePublicUri,
  PUBLIC_STAGING_API_PATHS,
  sanitizePolicyRecord,
  STAGING_ADMIN_API_EXACT_URI,
  STAGING_ADMIN_API_WILDCARD_URI,
  STAGING_ADMIN_APP_NAME,
  STAGING_ADMIN_HOST,
  STAGING_API_ADMIN_APP_NAME,
  validateAccessUpdatePayload,
  validateSnapshotIntegrity,
  VERIFIED_ACCOUNT_ID,
  VERIFIED_OWNER_POLICY_ID,
} from '../../scripts/staging-access-guard.mjs';

const SAMPLE_APP_ID = '11111111-2222-4333-8444-555555555555';
const SAMPLE_AUD = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const SYNTHETIC_OWNER_EMAIL = 'owner-fixture@example.test';
const SYNTHETIC_OTHER_EMAIL = 'other-fixture@example.test';

function makeOwnerPolicyRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: VERIFIED_OWNER_POLICY_ID,
    name: 'Suvra-Owner-Only',
    decision: 'allow',
    reusable: true,
    session_duration: '24h',
    include: [{ email: { email: SYNTHETIC_OWNER_EMAIL } }],
    exclude: [],
    require: [],
    approval_required: false,
    approval_groups: [],
    purpose_justification_required: false,
    ...overrides,
  };
}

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
        include: [{ email: { email: SYNTHETIC_OWNER_EMAIL } }],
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

function makeRemotePolicies(overrides: Record<string, unknown> = {}) {
  return [makeOwnerPolicyRecord(overrides)];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeCompleteSnapshot(
  rawApps: Array<Record<string, any>>,
  rawPolicies: Array<Record<string, any>>
) {
  const sanitizedPolicies = rawPolicies.map((p) => sanitizePolicyRecord(p));
  const sanitizedById = new Map<string, Record<string, any>>(
    sanitizedPolicies.map((p) => [String(p.id), p])
  );
  const apps = rawApps.map((app) => {
    const out: Record<string, any> = {
      ...app,
      policies: Array.isArray(app.policies)
        ? app.policies.map((ref: any) => {
            if (!ref || typeof ref !== 'object') return ref;
            const resolved = sanitizedById.get(String(ref.id ?? '').trim());
            return {
              id: typeof ref.id === 'string' ? ref.id.trim() : null,
              precedence: Number.isInteger(ref.precedence) ? ref.precedence : null,
              name: resolved?.name ?? (typeof ref.name === 'string' ? ref.name.trim() : null),
              decision: resolved?.decision ?? (typeof ref.decision === 'string' ? ref.decision.trim() : null),
              reusable: typeof ref.reusable === 'boolean' ? ref.reusable : (resolved?.reusable ?? null),
              session_duration: resolved?.session_duration ?? (typeof ref.session_duration === 'string' ? ref.session_duration.trim() : null),
              rulesComplete: resolved?.rulesComplete ?? false,
              policySecuritySha256: ref.policySecuritySha256 ?? resolved?.policySecuritySha256 ?? null,
            };
          })
        : app.policies,
    };
    out.canonicalStateSha256 = computeCanonicalAppStateSha256(out, sanitizedPolicies);
    return out;
  });
  const stagingAdminApp = apps.find((a) => a?.name === STAGING_ADMIN_APP_NAME) ?? null;
  const ownerPolicy = sanitizedPolicies.find((p) => p?.id === VERIFIED_OWNER_POLICY_ID) ?? null;
  return {
    ok: true,
    mode: 'inspect',
    accountId: VERIFIED_ACCOUNT_ID,
    writesExecuted: 0,
    summary: {
      appCount: apps.length,
      policyCount: sanitizedPolicies.length,
      stagingAdminFound: Boolean(stagingAdminApp),
      stagingAdminAppId: stagingAdminApp?.id ?? null,
      stagingAdminAud: stagingAdminApp?.aud ?? null,
      stagingAdminStateSha256: stagingAdminApp?.canonicalStateSha256 ?? null,
      ownerPolicyFound: Boolean(ownerPolicy),
      ownerPolicyId: ownerPolicy?.id ?? null,
      ownerPolicyName: ownerPolicy?.name ?? null,
      ownerPolicySecuritySha256: ownerPolicy?.policySecuritySha256 ?? null,
      ownerPolicyRulesComplete: ownerPolicy?.rulesComplete ?? false,
    },
    apps,
    policies: sanitizedPolicies,
    issues: [],
  };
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
    expect(result.summary?.ownerPolicyRulesComplete).toBe(true);
    expect(result.summary?.ownerPolicySecuritySha256).toMatch(/^[a-f0-9]{64}$/);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(secretToken);
    expect(serialized).not.toContain(SYNTHETIC_OWNER_EMAIL);
  });

  test('2. Regression: --inspect, raw remote app, and --plan report the EXACT same canonical SHA-256 hash', async () => {
    const rawPolicies = makeRemotePolicies();
    const rawApp = makeRemoteApp({
      allowed_idps: ['idp-b', 'idp-a'],
      tags: ['z-tag', 'a-tag'],
      policies: [
        {
          id: VERIFIED_OWNER_POLICY_ID,
          precedence: 1,
          name: 'Suvra-Owner-Only',
          decision: 'allow',
          reusable: true,
          created_at: '2026-12-15T00:00:00Z',
          updated_at: '2026-12-16T00:00:00Z',
          include: [{ email: { email: SYNTHETIC_OWNER_EMAIL } }],
        },
      ],
    });
    const reorderedRawApp = {
      tags: ['a-tag', 'z-tag'],
      allowed_idps: ['idp-a', 'idp-b'],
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
      app_launcher_visible: false,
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
        return jsonResponse({ success: true, result: rawPolicies });
      },
    });

    const planFromSanitized = buildStagingAccessPlan({
      remoteApps: inspectRes.apps,
      remotePolicies: inspectRes.policies,
      accountId: VERIFIED_ACCOUNT_ID,
    });
    const planFromRaw = buildStagingAccessPlan({
      remoteApps: [rawApp],
      remotePolicies: rawPolicies,
      accountId: VERIFIED_ACCOUNT_ID,
    });
    const planFromReordered = buildStagingAccessPlan({
      remoteApps: [reorderedRawApp],
      remotePolicies: rawPolicies,
      accountId: VERIFIED_ACCOUNT_ID,
    });

    const inspectHash = inspectRes.summary?.stagingAdminStateSha256 ?? '';
    expect(inspectHash).toMatch(/^[a-f0-9]{64}$/);
    expect(inspectHash).toBe(computeCanonicalAppStateSha256(rawApp, rawPolicies));
    expect(planFromSanitized.plan?.expectedRemoteStateSha256).toBe(inspectHash);
    expect(planFromRaw.plan?.expectedRemoteStateSha256).toBe(inspectHash);
    expect(planFromReordered.plan?.expectedRemoteStateSha256).toBe(inspectHash);

    // Inline (non-reusable) policy rule drift MUST change the hash.
    const inlineA = makeRemoteApp({
      policies: [{ id: 'p-1', reusable: false, precedence: 1, include: [{ email: { email: 'a@example.test' } }] }],
    });
    const inlineB = makeRemoteApp({
      policies: [{ id: 'p-1', reusable: false, precedence: 1, include: [{ email: { email: 'b@example.test' } }] }],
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

  test('4. Mixed Worker + public path destinations are blocked fail-closed and emit an informational separate app proposal', () => {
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
    expect(sep?.informationalOnly).toBe(true);
    expect(sep?.pendingArchitectureApproval).toBe(true);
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

  test('8. Write gate requires owner approval, exact account, app ID, state SHA-256, and verified Owner identity while keeping writes disabled', () => {
    const unanchoredPlan = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: makeRemotePolicies(),
    });
    expect(unanchoredPlan.ok).toBe(true);
    expect(unanchoredPlan.plan?.ownerIdentityVerification?.verified).toBe(false);
    expect(unanchoredPlan.plan?.preserved.ownerIdentityVerified).toBe(false);

    const missingChecks = evaluateAccessWriteGate({
      accountId: 'wrong',
      appId: 'wrong-app',
      expectedStateSha256: 'stale',
      env: {},
      planResult: unanchoredPlan,
    });
    expect(missingChecks.allowed).toBe(false);
    expect(missingChecks.writesExecuted).toBe(0);
    expect(missingChecks.blockers.map((b) => b.code)).toContain('OWNER_APPROVAL_REQUIRED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('ACCOUNT_ID_MISMATCH');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('APP_ID_VERIFICATION_FAILED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('REMOTE_STATE_DRIFT_OR_UNVERIFIED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('OWNER_IDENTITY_VERIFICATION_REQUIRED');
    expect(missingChecks.blockers.map((b) => b.code)).toContain('WRITE_EXECUTION_DISABLED_IN_PHASE');

    const anchoredPlan = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: makeRemotePolicies(),
      expectedOwnerEmail: SYNTHETIC_OWNER_EMAIL,
    });
    expect(anchoredPlan.ok).toBe(true);
    expect(anchoredPlan.plan?.ownerIdentityVerification?.verified).toBe(true);

    const allVerified = evaluateAccessWriteGate({
      accountId: VERIFIED_ACCOUNT_ID,
      appId: SAMPLE_APP_ID,
      expectedStateSha256: anchoredPlan.plan!.expectedRemoteStateSha256,
      env: { OWNER_ACCESS_UPDATE_APPROVED: 'true' },
      planResult: anchoredPlan,
    });
    expect(allVerified.allowed).toBe(false);
    expect(allVerified.blockers.map((b) => b.code)).toEqual(['WRITE_EXECUTION_DISABLED_IN_PHASE']);
  });

  test('9. CLI runs offline --plan via snapshot file and rejects credential, write flags, and legacy snapshots', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-access-guard-'));
    try {
      const snapPath = path.join(tmp, 'snapshot.json');
      fs.writeFileSync(
        snapPath,
        JSON.stringify(makeCompleteSnapshot([makePublicAdminRemoteApp()], makeRemotePolicies()))
      );

      const out = execFileSync(
        'node',
        ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--json'],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const parsed = JSON.parse(out);
      expect(parsed.ok).toBe(true);
      expect(parsed.writesExecuted).toBe(0);
      expect(parsed.plan.ownerIdentityVerification.verified).toBe(false);
      expect(parsed.plan.preserved.ownerIdentityVerified).toBe(false);
      expect(out).not.toContain(SYNTHETIC_OWNER_EMAIL);

      // Legacy snapshot missing policies array must be rejected.
      const legacyPath = path.join(tmp, 'legacy.json');
      fs.writeFileSync(legacyPath, JSON.stringify({ apps: [makePublicAdminRemoteApp()] }));
      let legacyFailed = false;
      try {
        execFileSync('node', ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', legacyPath], {
          cwd: process.cwd(),
          stdio: 'pipe',
        });
      } catch {
        legacyFailed = true;
      }
      expect(legacyFailed).toBe(true);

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

  test('10. Regression: Reusable policy security drift changes state hash and blocks widened/bypass policies', () => {
    const app = makePublicAdminRemoteApp();
    const basePolicy = makeOwnerPolicyRecord();
    const baseHash = computeCanonicalAppStateSha256(app, [basePolicy]);

    const mutations: Array<{ label: string; policy: Record<string, unknown>; expectedCode?: string }> = [
      { label: 'include email changed', policy: makeOwnerPolicyRecord({ include: [{ email: { email: SYNTHETIC_OTHER_EMAIL } }] }) },
      { label: 'include everyone', policy: makeOwnerPolicyRecord({ include: [{ everyone: {} }] }), expectedCode: 'OWNER_POLICY_WIDENED' },
      { label: 'include two emails', policy: makeOwnerPolicyRecord({ include: [{ email: { email: SYNTHETIC_OWNER_EMAIL } }, { email: { email: SYNTHETIC_OTHER_EMAIL } }] }), expectedCode: 'OWNER_POLICY_WIDENED' },
      { label: 'exclude added', policy: makeOwnerPolicyRecord({ exclude: [{ email: { email: SYNTHETIC_OTHER_EMAIL } }] }) },
      { label: 'require added', policy: makeOwnerPolicyRecord({ require: [{ auth_method: { auth_method: 'hwk' } }] }) },
      { label: 'decision bypass', policy: makeOwnerPolicyRecord({ decision: 'bypass' }), expectedCode: 'UNEXPECTED_POLICY_DECISION' },
      { label: 'session_duration widened', policy: makeOwnerPolicyRecord({ session_duration: '730h' }) },
      { label: 'approval_required toggled', policy: makeOwnerPolicyRecord({ approval_required: true }) },
      { label: 'approval_groups added', policy: makeOwnerPolicyRecord({ approval_groups: [{ email: [SYNTHETIC_OTHER_EMAIL], approvals_needed: 1 }] }) },
      { label: 'purpose_justification_required toggled', policy: makeOwnerPolicyRecord({ purpose_justification_required: true }) },
      { label: 'purpose_justification_prompt changed', policy: makeOwnerPolicyRecord({ purpose_justification_prompt: 'Provide ticket ID' }) },
      { label: 'isolation_required toggled', policy: makeOwnerPolicyRecord({ isolation_required: true }) },
      { label: 'mfa_config added', policy: makeOwnerPolicyRecord({ mfa_config: { session_duration: '1h' } }) },
      { label: 'connection_rules added', policy: makeOwnerPolicyRecord({ connection_rules: { rdp: { allowed_clipboard_local_to_remote_chars: 0 } } }) },
    ];

    for (const m of mutations) {
      const nextHash = computeCanonicalAppStateSha256(app, [m.policy]);
      expect(nextHash === baseHash).toBe(false);
      expect(computePolicySecuritySha256(m.policy) === computePolicySecuritySha256(basePolicy)).toBe(false);
      if (m.expectedCode) {
        const res = buildStagingAccessPlan({ remoteApps: [app], remotePolicies: [m.policy] });
        expect(res.ok).toBe(false);
        expect(res.issues.some((i) => i.code === m.expectedCode)).toBe(true);
      }
    }

    // expectedOwnerEmail mismatch and expectedOwnerPolicySecuritySha256 drift fail closed.
    const identityMismatch = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: [basePolicy],
      expectedOwnerEmail: SYNTHETIC_OTHER_EMAIL,
    });
    expect(identityMismatch.ok).toBe(false);
    expect(identityMismatch.issues.some((i) => i.code === 'OWNER_POLICY_IDENTITY_MISMATCH')).toBe(true);
    expect(JSON.stringify(identityMismatch)).not.toContain(SYNTHETIC_OTHER_EMAIL);

    const driftMismatch = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: [basePolicy],
      expectedOwnerPolicySecuritySha256: '0'.repeat(64),
    });
    expect(driftMismatch.ok).toBe(false);
    expect(driftMismatch.issues.some((i) => i.code === 'OWNER_POLICY_DRIFT_DETECTED')).toBe(true);
  });

  test('11. Regression: Missing, unresolved, non-reusable, or incomplete legacy policy details fail closed', () => {
    const app = makePublicAdminRemoteApp();

    const incompleteNoRules = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: [{ id: VERIFIED_OWNER_POLICY_ID, name: 'Suvra-Owner-Only', decision: 'allow', reusable: true, session_duration: '24h' }],
    });
    expect(incompleteNoRules.ok).toBe(false);
    expect(incompleteNoRules.issues.some((i) => i.code === 'INCOMPLETE_POLICY_DETAILS')).toBe(true);

    const incompleteNoDuration = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: [makeOwnerPolicyRecord({ session_duration: '' })],
    });
    expect(incompleteNoDuration.ok).toBe(false);
    expect(incompleteNoDuration.issues.some((i) => i.code === 'INCOMPLETE_POLICY_DETAILS')).toBe(true);

    const nonReusable = buildStagingAccessPlan({
      remoteApps: [app],
      remotePolicies: [makeOwnerPolicyRecord({ reusable: false })],
    });
    expect(nonReusable.ok).toBe(false);
    expect(nonReusable.issues.some((i) => i.code === 'OWNER_POLICY_NOT_REUSABLE')).toBe(true);

    // Unresolved policy reference (app attaches a policy absent from remotePolicies).
    const unresolved = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp({ policies: [{ id: '99999999-9999-4999-8999-999999999999', precedence: 1 }] })],
      remotePolicies: makeRemotePolicies(),
    });
    expect(unresolved.ok).toBe(false);
    expect(unresolved.issues.some((i) => i.code === 'UNRESOLVED_POLICY_REFERENCE')).toBe(true);
    expect(unresolved.issues.some((i) => i.code === 'UNEXPECTED_POLICY_ATTACHMENT')).toBe(true);
  });

  test('12. Regression: Application security config field changes alter canonical SHA-256 while safe arrays stay order-insensitive', () => {
    const policies = makeRemotePolicies();
    const baseApp = makePublicAdminRemoteApp({
      allowed_idps: ['idp-2', 'idp-1'],
      auto_redirect_to_identity: false,
      enable_binding_cookie: true,
      http_only_cookie_attribute: true,
      same_site_cookie_attribute: 'lax',
      options_preflight_bypass: false,
      allow_authenticate_via_warp: false,
      allow_iframe: false,
      cors_headers: { allowed_methods: ['GET', 'POST'], allowed_origins: ['https://a.test', 'https://b.test'] },
      read_service_tokens_from_header: 'Authorization',
      target_criteria: [{ target_attributes: { env: ['staging'] } }],
    });
    const reorderedApp = {
      ...baseApp,
      allowed_idps: ['idp-1', 'idp-2'],
      cors_headers: { allowed_origins: ['https://b.test', 'https://a.test'], allowed_methods: ['POST', 'GET'] },
    };
    const baseHash = computeCanonicalAppStateSha256(baseApp, policies);
    expect(computeCanonicalAppStateSha256(reorderedApp, policies)).toBe(baseHash);

    for (const patch of [
      { allowed_idps: ['idp-1', 'idp-3'] },
      { auto_redirect_to_identity: true },
      { enable_binding_cookie: false },
      { http_only_cookie_attribute: false },
      { same_site_cookie_attribute: 'none' },
      { options_preflight_bypass: true },
      { allow_authenticate_via_warp: true },
      { allow_iframe: true },
      { cors_headers: { allowed_methods: ['GET', 'POST', 'DELETE'], allowed_origins: ['https://a.test', 'https://b.test'] } },
      { read_service_tokens_from_header: 'X-Custom' },
      { target_criteria: [{ target_attributes: { env: ['prod'] } }] },
    ]) {
      expect(computeCanonicalAppStateSha256({ ...baseApp, ...patch }, policies) === baseHash).toBe(false);
    }

    // Meaningful policy precedence MUST change canonical state hash.
    const prec1 = makePublicAdminRemoteApp({ policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }] });
    const prec2 = makePublicAdminRemoteApp({ policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 2 }] });
    expect(computeCanonicalAppStateSha256(prec1, policies) === computeCanonicalAppStateSha256(prec2, policies)).toBe(false);
    expect(canonicalizeAppState(prec2, policies).policies[0].precedence).toBe(2);
  });

  test('13. Regression: Opaque Worker IDs fail closed without mapping and detect staging API Worker when mapped', () => {
    const opaqueId = 'c3d4e5f6-7890-4abc-8def-1234567890ab';

    const unverified = validateAccessUpdatePayload({
      name: STAGING_ADMIN_APP_NAME,
      type: 'self_hosted',
      destinations: [{ type: 'worker', worker_id: opaqueId }],
      policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
    });
    expect(unverified.ok).toBe(false);
    expect(unverified.issues.some((i) => i.code === 'UNVERIFIED_WORKER_DESTINATION_IDENTITY')).toBe(true);

    const mappedAdmin = validateAccessUpdatePayload(
      {
        name: STAGING_ADMIN_APP_NAME,
        type: 'self_hosted',
        destinations: [{ type: 'worker', worker_id: opaqueId }],
        policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
      },
      { workerIdMap: { [opaqueId]: 'suvra-admin-staging' } }
    );
    expect(mappedAdmin.ok).toBe(true);

    const mappedApiPlan = buildStagingAccessPlan({
      remoteApps: [makeRemoteApp({ destinations: [{ type: 'worker', worker_id: opaqueId }] })],
      remotePolicies: makeRemotePolicies(),
      workerIdMap: { [opaqueId]: 'suvra-api-staging' },
    });
    expect(mappedApiPlan.ok).toBe(false);
    expect(mappedApiPlan.issues.some((i) => i.code === 'WORKER_WIDE_API_DESTINATION_DETECTED')).toBe(true);
    expect(mappedApiPlan.issues.some((i) => i.code === 'PUBLIC_API_PATH_CONFLICT')).toBe(true);

    const explicitApiIdPlan = buildStagingAccessPlan({
      remoteApps: [makeRemoteApp({ destinations: [{ type: 'worker', worker_id: opaqueId }] })],
      remotePolicies: makeRemotePolicies(),
      apiWorkerId: opaqueId,
    });
    expect(explicitApiIdPlan.ok).toBe(false);
    expect(explicitApiIdPlan.issues.some((i) => i.code === 'WORKER_WIDE_API_DESTINATION_DETECTED')).toBe(true);

    const accountWide = validateAccessUpdatePayload({
      name: STAGING_ADMIN_APP_NAME,
      type: 'self_hosted',
      destinations: [{ type: 'all_workers' }],
      policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
    });
    expect(accountWide.ok).toBe(false);
    expect(accountWide.issues.some((i) => i.code === 'ACCOUNT_WIDE_WORKER_ACCESS_BLOCKED')).toBe(true);
  });

  test('14. Regression: Unsafe, unsupported, and malformed destination overrides fail closed', () => {
    const publicAdminOverride = buildStagingAccessPlan({
      remoteApps: [
        makePublicAdminRemoteApp({
          destinations: [
            { type: 'public', uri: STAGING_ADMIN_HOST },
            {
              type: 'public',
              uri: STAGING_ADMIN_API_WILDCARD_URI,
              overrides: [{ path_pattern: '/api/admin/*', behavior: 'public' }],
            },
          ],
        }),
      ],
      remotePolicies: makeRemotePolicies(),
    });
    expect(publicAdminOverride.ok).toBe(false);
    expect(publicAdminOverride.issues.some((i) => i.code === 'UNSAFE_DESTINATION_OVERRIDE')).toBe(true);
    expect(publicAdminOverride.issues.some((i) => i.code === 'ADMIN_PATH_NOT_COVERED')).toBe(true);

    const malformedOverride = validateAccessUpdatePayload({
      name: STAGING_ADMIN_APP_NAME,
      type: 'self_hosted',
      destinations: [
        {
          type: 'public',
          uri: STAGING_ADMIN_HOST,
          overrides: [{ path_pattern: '../api/admin', behavior: 'mystery' }],
        },
      ],
      policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
    });
    expect(malformedOverride.ok).toBe(false);
    const codes = malformedOverride.issues.map((i) => i.code);
    expect(codes).toContain('INVALID_DESTINATION_OVERRIDE');
    expect(codes).toContain('UNSUPPORTED_DESTINATION_OVERRIDE');

    const nonArrayOverride = validateAccessUpdatePayload({
      name: STAGING_ADMIN_APP_NAME,
      type: 'self_hosted',
      destinations: [{ type: 'public', uri: STAGING_ADMIN_HOST, overrides: { path_pattern: '/x' } }],
      policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
    });
    expect(nonArrayOverride.ok).toBe(false);
    expect(nonArrayOverride.issues.some((i) => i.code === 'INVALID_DESTINATION_OVERRIDE')).toBe(true);
  });

  test('15. Regression: Strict public URI validation rejects malformed/ambiguous URIs and preserves /api/contact and /api/administrator', () => {
    expect(PUBLIC_STAGING_API_PATHS).toContain('/api/contact');
    expect(PUBLIC_STAGING_API_PATHS).toContain('/api/administrator');

    expect(parseAndValidatePublicUri(STAGING_ADMIN_API_EXACT_URI).ok).toBe(true);
    expect(parseAndValidatePublicUri(STAGING_ADMIN_API_WILDCARD_URI).ok).toBe(true);
    expect(parseAndValidatePublicUri(`https://${STAGING_ADMIN_API_WILDCARD_URI}`).ok).toBe(true);

    for (const badUri of [
      'http://suvra-api-staging.suvratech.workers.dev/api/admin',
      'user:pass@suvra-api-staging.suvratech.workers.dev/api/admin',
      'suvra-api-staging.suvratech.workers.dev:8080/api/admin',
      'suvra-api-staging.suvratech.workers.dev/api/admin?debug=1',
      'suvra-api-staging.suvratech.workers.dev/api/admin#frag',
      'suvra-api-staging.suvratech.workers.dev/api\\admin',
      'suvra-api-staging.suvratech.workers.dev/api/../api/admin',
      'suvra-api-staging.suvratech.workers.dev/api//admin',
      'suvra-api-staging.suvratech.workers.dev/api%2fadmin',
      'suvra-api-staging.suvratech.workers.dev/api/admin*',
      'suvra-api-staging.suvratech.workers.dev/api/*/admin/*',
      '*.suvratech.workers.dev/api/admin',
    ]) {
      expect(parseAndValidatePublicUri(badUri).ok).toBe(false);
    }

    const okPlan = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp()],
      remotePolicies: makeRemotePolicies(),
    });
    expect(okPlan.ok).toBe(true);
    expect(okPlan.plan?.accessiblePublicApiSamplePaths).toContain('/api/contact');
    expect(okPlan.plan?.accessiblePublicApiSamplePaths).toContain('/api/administrator');
  });

  test('16. Regression: Malformed, string-ref, duplicate, and unexpected policy entries fail closed without fabricating precedence', () => {
    const policies = makeRemotePolicies();

    const stringRef = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp({ policies: [VERIFIED_OWNER_POLICY_ID] })],
      remotePolicies: policies,
    });
    expect(stringRef.ok).toBe(false);
    expect(stringRef.issues.some((i) => i.code === 'INVALID_POLICY_REFERENCE')).toBe(true);

    const missingPrec = buildStagingAccessPlan({
      remoteApps: [makePublicAdminRemoteApp({ policies: [{ id: VERIFIED_OWNER_POLICY_ID }] })],
      remotePolicies: policies,
    });
    expect(missingPrec.ok).toBe(false);
    expect(missingPrec.issues.some((i) => i.code === 'INVALID_POLICY_REFERENCE')).toBe(true);

    const dupId = buildStagingAccessPlan({
      remoteApps: [
        makePublicAdminRemoteApp({
          policies: [
            { id: VERIFIED_OWNER_POLICY_ID, precedence: 1 },
            { id: VERIFIED_OWNER_POLICY_ID, precedence: 2 },
          ],
        }),
      ],
      remotePolicies: policies,
    });
    expect(dupId.ok).toBe(false);
    expect(dupId.issues.some((i) => i.code === 'DUPLICATE_POLICY_ATTACHMENT')).toBe(true);

    const dupPrec = buildStagingAccessPlan({
      remoteApps: [
        makePublicAdminRemoteApp({
          policies: [
            { id: VERIFIED_OWNER_POLICY_ID, precedence: 1 },
            { id: '22222222-2222-4222-8222-222222222222', precedence: 1 },
          ],
        }),
      ],
      remotePolicies: policies,
    });
    expect(dupPrec.ok).toBe(false);
    expect(dupPrec.issues.some((i) => i.code === 'DUPLICATE_POLICY_PRECEDENCE')).toBe(true);
    expect(dupPrec.issues.some((i) => i.code === 'UNEXPECTED_POLICY_ATTACHMENT')).toBe(true);
  });

  test('17. Regression: Mixed-destination message clarifies project-specific safety restriction (not confirmed API prohibition)', () => {
    const res = buildStagingAccessPlan({
      remoteApps: [makeRemoteApp()],
      remotePolicies: makeRemotePolicies(),
    });
    const mixedIssue = res.issues.find((i) => i.code === 'MIXED_DESTINATION_TYPES_BLOCKED');
    expect(Boolean(mixedIssue)).toBe(true);
    expect(mixedIssue?.message).toContain('project-specific fail-closed safety restriction');
    expect(mixedIssue?.message).toContain('not a confirmed Cloudflare API prohibition');
    expect(res.plan?.schemaNote).toContain('not a confirmed Cloudflare API prohibition');
    expect(res.plan?.recommendedSeparateAppPlan?.informationalOnly).toBe(true);
    expect(res.plan?.recommendedSeparateAppPlan?.pendingArchitectureApproval).toBe(true);
  });

  test('18. Regression: sanitizePolicyRecord redacts raw emails and preserves deterministic round-trip fingerprint', () => {
    const raw = makeOwnerPolicyRecord({
      approval_groups: [{ email: [SYNTHETIC_OTHER_EMAIL], approvals_needed: 1 }],
      purpose_justification_prompt: 'Ticket ID required',
    });
    const sanitized = sanitizePolicyRecord(raw);
    const json = JSON.stringify(sanitized);
    expect(json).not.toContain(SYNTHETIC_OWNER_EMAIL);
    expect(json).not.toContain(SYNTHETIC_OTHER_EMAIL);
    expect(sanitized.rulesComplete).toBe(true);
    expect(sanitized.policySecuritySha256).toMatch(/^[a-f0-9]{64}$/);
    expect(computePolicySecuritySha256(sanitized)).toBe(computePolicySecuritySha256(raw));
    expect(sanitizePolicyRecord(sanitized)).toEqual(sanitized);
    expect(sanitized.ownerEmailSha256).toBe(computeOwnerEmailSha256(SYNTHETIC_OWNER_EMAIL));
  });

  test('19. Step 5.4: Independent Owner identity verification works on sanitized snapshots without emails and never trusts self-declared flags', async () => {
    const rawPolicy = makeOwnerPolicyRecord();
    const app = makePublicAdminRemoteApp();

    // Unanchored planning must never report verified Owner identity.
    const unanchored = buildStagingAccessPlan({ remoteApps: [app], remotePolicies: [rawPolicy] });
    expect(unanchored.plan?.ownerIdentityVerification?.verified).toBe(false);
    expect(unanchored.plan?.ownerIdentityVerification?.method).toBe('unverified');
    expect(unanchored.plan?.preserved.ownerIdentityVerified).toBe(false);

    // Produce a real sanitized snapshot via inspectStagingAccessRemote with synthetic fetch.
    const inspected = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: 'synthetic-token',
      fetchImpl: async (url) => {
        if (String(url).endsWith('/access/policies')) return jsonResponse({ success: true, result: [rawPolicy] });
        if (String(url).endsWith(`/access/apps/${SAMPLE_APP_ID}`)) return jsonResponse({ success: true, result: app });
        return jsonResponse({ success: true, result: [app] });
      },
    });
    expect(inspected.ok).toBe(true);
    const serialized = JSON.stringify(inspected);
    expect(serialized).not.toContain(SYNTHETIC_OWNER_EMAIL);

    // Matching expectedOwnerEmail verifies sanitized snapshot via ownerEmailSha256.
    const sanitizedVerifiedEmail = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: inspected.policies,
      expectedOwnerEmail: SYNTHETIC_OWNER_EMAIL,
    });
    expect(sanitizedVerifiedEmail.ok).toBe(true);
    expect(sanitizedVerifiedEmail.plan?.ownerIdentityVerification?.verified).toBe(true);
    expect(sanitizedVerifiedEmail.plan?.ownerIdentityVerification?.method).toBe('owner_email_sha256');
    expect(JSON.stringify(sanitizedVerifiedEmail)).not.toContain(SYNTHETIC_OWNER_EMAIL);

    // Mismatched expectedOwnerEmail fails closed on sanitized snapshot.
    const sanitizedMismatch = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: inspected.policies,
      expectedOwnerEmail: SYNTHETIC_OTHER_EMAIL,
    });
    expect(sanitizedMismatch.ok).toBe(false);
    expect(sanitizedMismatch.issues.some((i) => i.code === 'OWNER_POLICY_IDENTITY_MISMATCH')).toBe(true);
    expect(sanitizedMismatch.plan?.ownerIdentityVerification?.verified).toBe(false);

    // Missing ownerEmailSha256 fails closed when expectedOwnerEmail is supplied.
    const withoutEmailHash = { ...inspected.policies[0], ownerEmailSha256: null };
    const unverifiable = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: [withoutEmailHash],
      expectedOwnerEmail: SYNTHETIC_OWNER_EMAIL,
    });
    expect(unverifiable.ok).toBe(false);
    expect(unverifiable.issues.some((i) => i.code === 'OWNER_POLICY_IDENTITY_UNVERIFIABLE')).toBe(true);
    expect(unverifiable.plan?.ownerIdentityVerification?.verified).toBe(false);

    // Approved policy security SHA-256 independently verifies identity.
    const verifiedBySha = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: inspected.policies,
      expectedOwnerPolicySecuritySha256: inspected.summary!.ownerPolicySecuritySha256,
    });
    expect(verifiedBySha.ok).toBe(true);
    expect(verifiedBySha.plan?.ownerIdentityVerification?.verified).toBe(true);
    expect(verifiedBySha.plan?.ownerIdentityVerification?.method).toBe('policy_security_sha256');

    // Malformed email and policy SHA-256 fail closed.
    const malformedAnchors = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: inspected.policies,
      expectedOwnerEmail: 'not-an-email',
      expectedOwnerPolicySecuritySha256: 'bad-sha',
    });
    expect(malformedAnchors.ok).toBe(false);
    expect(malformedAnchors.issues.some((i) => i.code === 'INVALID_EXPECTED_OWNER_EMAIL')).toBe(true);
    expect(malformedAnchors.issues.some((i) => i.code === 'INVALID_EXPECTED_OWNER_POLICY_SHA256')).toBe(true);

    // Self-declared policyValidation.singleEmailOnly=true contradicting includeSummary is rejected.
    const forgedBroad = {
      ...inspected.policies[0],
      includeSummary: { count: 1, ruleTypes: ['everyone'] },
      policyValidation: {
        singleEmailOnly: true,
        hasBroadInclude: false,
        emailCount: 1,
        hasInvalidRule: false,
        unexpectedDecision: false,
      },
    };
    const forgedRes = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: [forgedBroad],
      expectedOwnerPolicySecuritySha256: inspected.summary!.ownerPolicySecuritySha256,
    });
    expect(forgedRes.ok).toBe(false);
    expect(forgedRes.issues.some((i) => i.code === 'INCONSISTENT_POLICY_METADATA')).toBe(true);
    expect(forgedRes.issues.some((i) => i.code === 'OWNER_POLICY_WIDENED')).toBe(true);
    expect(forgedRes.plan?.ownerIdentityVerification?.verified).toBe(false);

    // Self-declared ownerIdentityVerified=true on policy is rejected.
    const selfDeclared = { ...inspected.policies[0], ownerIdentityVerified: true };
    const selfDeclaredRes = buildStagingAccessPlan({
      remoteApps: inspected.apps,
      remotePolicies: [selfDeclared],
    });
    expect(selfDeclaredRes.ok).toBe(false);
    expect(selfDeclaredRes.issues.some((i) => i.code === 'UNTRUSTED_SNAPSHOT_VERIFICATION_CLAIM')).toBe(true);

    // CLI supports SUVRA_EXPECTED_OWNER_EMAIL env and --expected-owner-policy-sha256, rejects --expected-owner-email flag.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-access-owner-'));
    try {
      const snapPath = path.join(tmp, 'inspected.json');
      fs.writeFileSync(snapPath, JSON.stringify(inspected));
      const envOut = execFileSync(
        'node',
        ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--json'],
        { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, SUVRA_EXPECTED_OWNER_EMAIL: SYNTHETIC_OWNER_EMAIL } }
      );
      const envParsed = JSON.parse(envOut);
      expect(envParsed.ok).toBe(true);
      expect(envParsed.plan.ownerIdentityVerification.verified).toBe(true);
      expect(envOut).not.toContain(SYNTHETIC_OWNER_EMAIL);

      const shaOut = execFileSync(
        'node',
        [
          'scripts/staging-access-guard.mjs',
          '--plan',
          '--snapshot-file',
          snapPath,
          '--expected-owner-policy-sha256',
          String(inspected.summary!.ownerPolicySecuritySha256),
          '--json',
        ],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const shaParsed = JSON.parse(shaOut);
      expect(shaParsed.ok).toBe(true);
      expect(shaParsed.plan.ownerIdentityVerification.verified).toBe(true);

      let cliEmailRejected = false;
      try {
        execFileSync(
          'node',
          ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--expected-owner-email', SYNTHETIC_OWNER_EMAIL],
          { cwd: process.cwd(), stdio: 'pipe' }
        );
      } catch {
        cliEmailRejected = true;
      }
      expect(cliEmailRejected).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('20. Step 5.4: CLI enforces --expected-state-sha256 on snapshot-based and inspection-based plans', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-access-state-'));
    try {
      const app = makePublicAdminRemoteApp();
      const policies = makeRemotePolicies();
      const expectedHash = computeCanonicalAppStateSha256(app, policies);
      const snapPath = path.join(tmp, 'snapshot.json');
      fs.writeFileSync(
        snapPath,
        JSON.stringify(makeCompleteSnapshot([app], policies))
      );

      // Snapshot-based plan with matching hash succeeds.
      const okOut = execFileSync(
        'node',
        ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--expected-state-sha256', expectedHash, '--json'],
        { cwd: process.cwd(), encoding: 'utf8' }
      );
      const okParsed = JSON.parse(okOut);
      expect(okParsed.ok).toBe(true);
      expect(okParsed.plan.stateVerification.verified).toBe(true);
      expect(okParsed.plan.stateVerification.status).toBe('matched');

      // Snapshot-based plan with mismatched hash exits non-zero.
      let mismatchExit = 0;
      let mismatchStdout = '';
      try {
        execFileSync(
          'node',
          ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--expected-state-sha256', '0'.repeat(64), '--json'],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        mismatchExit = err.status ?? 1;
        mismatchStdout = String(err.stdout ?? '');
      }
      expect(mismatchExit).not.toBe(0);
      expect(JSON.parse(mismatchStdout).issues.some((i: any) => i.code === 'EXPECTED_STATE_SHA256_MISMATCH')).toBe(true);

      // Malformed expected hash exits non-zero.
      let malformedExit = 0;
      let malformedStdout = '';
      try {
        execFileSync(
          'node',
          ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--expected-state-sha256', 'not-a-sha256', '--json'],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        malformedExit = err.status ?? 1;
        malformedStdout = String(err.stdout ?? '');
      }
      expect(malformedExit).not.toBe(0);
      expect(JSON.parse(malformedStdout).issues.some((i: any) => i.code === 'INVALID_EXPECTED_STATE_SHA256')).toBe(true);

      // Missing flag value followed by --json exits non-zero.
      let missingValFailed = false;
      try {
        execFileSync(
          'node',
          ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--expected-state-sha256', '--json'],
          { cwd: process.cwd(), stdio: 'pipe' }
        );
      } catch {
        missingValFailed = true;
      }
      expect(missingValFailed).toBe(true);

      // Inspection-based CLI --plan with mocked globalThis.fetch enforces --expected-state-sha256.
      const mockRunner = path.join(tmp, 'mock-fetch-cli.mjs');
      fs.writeFileSync(
        mockRunner,
        `
const app = ${JSON.stringify(app)};
const policies = ${JSON.stringify(policies)};
globalThis.fetch = async (url) => {
  const s = String(url);
  const body = s.endsWith('/access/policies')
    ? { success: true, result: policies }
    : { success: true, result: s.endsWith('/access/apps/' + app.id) ? app : [app] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};
process.argv = [process.execPath, ${JSON.stringify(path.resolve('scripts/staging-access-guard.mjs'))}, ...process.argv.slice(2)];
await import(${JSON.stringify(path.resolve('scripts/staging-access-guard.mjs'))});
`
      );

      const inspectPlanOk = execFileSync(
        'node',
        [mockRunner, '--plan', '--expected-state-sha256', expectedHash, '--json'],
        { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, CLOUDFLARE_API_TOKEN: 'synthetic-token' } }
      );
      expect(JSON.parse(inspectPlanOk).plan.stateVerification.verified).toBe(true);

      let inspectPlanMismatchFailed = false;
      let inspectPlanMismatchOut = '';
      try {
        execFileSync(
          'node',
          [mockRunner, '--plan', '--expected-state-sha256', 'f'.repeat(64), '--json'],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CLOUDFLARE_API_TOKEN: 'synthetic-token' } }
        );
      } catch (err: any) {
        inspectPlanMismatchFailed = true;
        inspectPlanMismatchOut = String(err.stdout ?? '');
      }
      expect(inspectPlanMismatchFailed).toBe(true);
      expect(JSON.parse(inspectPlanMismatchOut).issues.some((i: any) => i.code === 'EXPECTED_STATE_SHA256_MISMATCH')).toBe(true);

      let inspectHashMismatchFailed = false;
      let inspectHashMismatchOut = '';
      try {
        execFileSync(
          'node',
          [mockRunner, '--inspect', '--expected-state-sha256', 'e'.repeat(64), '--json'],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CLOUDFLARE_API_TOKEN: 'synthetic-token' } }
        );
      } catch (err: any) {
        inspectHashMismatchFailed = true;
        inspectHashMismatchOut = String(err.stdout ?? '');
      }
      expect(inspectHashMismatchFailed).toBe(true);
      expect(JSON.parse(inspectHashMismatchOut).issues.some((i: any) => i.code === 'EXPECTED_STATE_SHA256_MISMATCH')).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('21. Step 5.4: CLI Worker ID mapping verifies known Workers and rejects conflicts and symlinks', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-access-worker-'));
    try {
      const opaqueId = 'd4e5f6a7-8901-4bcd-8ef0-1234567890ab';
      const otherOpaqueId = 'e5f6a7b8-9012-4cde-8f01-234567890abc';
      const mapPath = path.join(tmp, 'worker-map.json');
      const symlinkPath = path.join(tmp, 'worker-map-link.json');
      const badMapPath = path.join(tmp, 'bad-worker-map.json');
      fs.writeFileSync(mapPath, JSON.stringify({ [opaqueId]: 'suvra-api-staging', [otherOpaqueId]: 'suvra-admin-staging' }));
      fs.symlinkSync(mapPath, symlinkPath);
      fs.writeFileSync(badMapPath, '{"__proto__":"evil"}');

      const snapPath = path.join(tmp, 'opaque-api-snap.json');
      fs.writeFileSync(
        snapPath,
        JSON.stringify(
          makeCompleteSnapshot(
            [makeRemoteApp({ destinations: [{ type: 'worker', worker_id: opaqueId }] })],
            makeRemotePolicies()
          )
        )
      );

      // Without mapping, unknown opaque ID still fails closed.
      let unverifiedOut = '';
      try {
        execFileSync('node', ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--json'], {
          cwd: process.cwd(),
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch (err: any) {
        unverifiedOut = String(err.stdout ?? '');
      }
      expect(JSON.parse(unverifiedOut).issues.some((i: any) => i.code === 'UNVERIFIED_WORKER_DESTINATION_IDENTITY')).toBe(true);

      // With --worker-id-map identifying opaqueId as suvra-api-staging, API-wide block fires.
      let mappedOut = '';
      try {
        execFileSync(
          'node',
          ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--worker-id-map', mapPath, '--json'],
          { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        mappedOut = String(err.stdout ?? '');
      }
      expect(JSON.parse(mappedOut).issues.some((i: any) => i.code === 'WORKER_WIDE_API_DESTINATION_DETECTED')).toBe(true);

      // Conflicting --api-worker-id and --expected-admin-worker-id rejected.
      let conflictFailed = false;
      try {
        execFileSync(
          'node',
          [
            'scripts/staging-access-guard.mjs',
            '--plan',
            '--snapshot-file',
            snapPath,
            '--api-worker-id',
            opaqueId,
            '--expected-admin-worker-id',
            opaqueId,
          ],
          { cwd: process.cwd(), stdio: 'pipe' }
        );
      } catch {
        conflictFailed = true;
      }
      expect(conflictFailed).toBe(true);

      // Conflicting --worker-id-map and --expected-admin-worker-id rejected.
      let mapConflictFailed = false;
      try {
        execFileSync(
          'node',
          [
            'scripts/staging-access-guard.mjs',
            '--plan',
            '--snapshot-file',
            snapPath,
            '--worker-id-map',
            mapPath,
            '--expected-admin-worker-id',
            opaqueId,
          ],
          { cwd: process.cwd(), stdio: 'pipe' }
        );
      } catch {
        mapConflictFailed = true;
      }
      expect(mapConflictFailed).toBe(true);

      // Symlink and prototype-key maps rejected.
      for (const badPath of [symlinkPath, badMapPath]) {
        let failed = false;
        try {
          execFileSync(
            'node',
            ['scripts/staging-access-guard.mjs', '--plan', '--snapshot-file', snapPath, '--worker-id-map', badPath],
            { cwd: process.cwd(), stdio: 'pipe' }
          );
        } catch {
          failed = true;
        }
        expect(failed).toBe(true);
      }

      // Destination-level worker_name vs workerIdMap conflict rejected directly.
      const destConflict = validateAccessUpdatePayload(
        {
          name: STAGING_ADMIN_APP_NAME,
          type: 'self_hosted',
          destinations: [{ type: 'worker', worker_id: opaqueId, worker_name: 'suvra-admin-staging' }],
          policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
        },
        { workerIdMap: { [opaqueId]: 'suvra-api-staging' } }
      );
      expect(destConflict.ok).toBe(false);
      expect(destConflict.issues.some((i) => i.code === 'WORKER_IDENTITY_CONFLICT')).toBe(true);

      // Destination-level worker_name vs name conflict rejected.
      const nameConflict = validateAccessUpdatePayload({
        name: STAGING_ADMIN_APP_NAME,
        type: 'self_hosted',
        destinations: [{ type: 'worker', worker_id: opaqueId, worker_name: 'suvra-admin-staging', name: 'suvra-api-staging' }],
        policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
      });
      expect(nameConflict.ok).toBe(false);
      expect(nameConflict.issues.some((i) => i.code === 'WORKER_IDENTITY_CONFLICT')).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('22. Step 5.4/5.6: Snapshot integrity requires complete inspection snapshots and rejects every missing, null, malformed, or inconsistent mandatory field', async () => {
    const app = makePublicAdminRemoteApp();
    const policy = makeOwnerPolicyRecord();
    const inspected = await inspectStagingAccessRemote({
      accountId: VERIFIED_ACCOUNT_ID,
      token: 'synthetic-token',
      fetchImpl: async (url) => {
        if (String(url).endsWith('/access/policies')) return jsonResponse({ success: true, result: [policy] });
        if (String(url).endsWith(`/access/apps/${SAMPLE_APP_ID}`)) return jsonResponse({ success: true, result: app });
        return jsonResponse({ success: true, result: [app] });
      },
    });
    expect(() => validateSnapshotIntegrity(inspected)).not.toThrow();

    const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    const omitKey = (obj: Record<string, any>, key: string) => {
      const next = clone(obj);
      delete next[key];
      return next;
    };
    const omitSummaryKey = (key: string) => {
      const next = clone(inspected) as Record<string, any>;
      delete next.summary[key];
      return next;
    };

    const rawPolicySha = computePolicySecuritySha256(policy)!;
    const rawPolicyApp = {
      ...app,
      policies: [
        {
          id: policy.id,
          precedence: 1,
          name: policy.name,
          decision: policy.decision,
          reusable: policy.reusable,
          session_duration: policy.session_duration,
          rulesComplete: true,
          policySecuritySha256: rawPolicySha,
        },
      ],
    };
    const rawPolicySnapSha = computeCanonicalAppStateSha256(rawPolicyApp, [
      { ...policy, policySecuritySha256: rawPolicySha },
    ]);
    const rawPolicySnap = {
      ok: true,
      mode: 'inspect',
      accountId: VERIFIED_ACCOUNT_ID,
      writesExecuted: 0,
      summary: {
        appCount: 1,
        policyCount: 1,
        stagingAdminFound: true,
        stagingAdminAppId: app.id,
        stagingAdminAud: app.aud,
        stagingAdminStateSha256: rawPolicySnapSha,
        ownerPolicyFound: true,
        ownerPolicyId: policy.id,
        ownerPolicyName: policy.name,
        ownerPolicySecuritySha256: rawPolicySha,
        ownerPolicyRulesComplete: true,
      },
      apps: [{ ...rawPolicyApp, canonicalStateSha256: rawPolicySnapSha }],
      policies: [{ ...policy, policySecuritySha256: rawPolicySha }],
      issues: [],
    };
    expect(() => validateSnapshotIntegrity(rawPolicySnap)).not.toThrow();

    // Valid empty inspection snapshot where stagingAdminFound and ownerPolicyFound are false.
    const emptySnapshot = {
      ok: true,
      mode: 'inspect',
      accountId: VERIFIED_ACCOUNT_ID,
      writesExecuted: 0,
      summary: {
        appCount: 0,
        policyCount: 0,
        stagingAdminFound: false,
        stagingAdminAppId: null,
        stagingAdminAud: null,
        stagingAdminStateSha256: null,
        ownerPolicyFound: false,
        ownerPolicyId: null,
        ownerPolicyName: null,
        ownerPolicySecuritySha256: null,
        ownerPolicyRulesComplete: false,
      },
      apps: [],
      policies: [],
      issues: [],
    };
    expect(() => validateSnapshotIntegrity(emptySnapshot)).not.toThrow();

    const invalidSnapshots: Array<{ label: string; data: unknown }> = [
      // Missing top-level mandatory fields (removed individually).
      ...['accountId', 'mode', 'ok', 'issues', 'writesExecuted', 'summary', 'apps', 'policies'].map((key) => ({
        label: `missing top-level ${key}`,
        data: omitKey(inspected, key),
      })),
      // Null / wrong-type / invalid top-level fields.
      { label: 'wrong accountId', data: { ...inspected, accountId: 'wrong-account-id' } },
      { label: 'null mode', data: { ...inspected, mode: null } },
      { label: 'wrong mode', data: { ...inspected, mode: 'plan' } },
      { label: 'null ok', data: { ...inspected, ok: null } },
      { label: 'ok false', data: { ...inspected, ok: false } },
      { label: 'null issues', data: { ...inspected, issues: null } },
      { label: 'non-empty issues', data: { ...inspected, issues: [{ code: 'ERR' }] } },
      { label: 'null writesExecuted', data: { ...inspected, writesExecuted: null } },
      { label: 'writesExecuted non-zero', data: { ...inspected, writesExecuted: 1 } },
      { label: 'null summary', data: { ...inspected, summary: null } },
      // Missing summary mandatory fields (removed individually).
      ...[
        'appCount',
        'policyCount',
        'stagingAdminFound',
        'stagingAdminAppId',
        'stagingAdminAud',
        'stagingAdminStateSha256',
        'ownerPolicyFound',
        'ownerPolicyId',
        'ownerPolicyName',
        'ownerPolicySecuritySha256',
        'ownerPolicyRulesComplete',
      ].map((key) => ({
        label: `missing summary.${key}`,
        data: omitSummaryKey(key),
      })),
      // Null / mismatched summary fields.
      { label: 'summary appCount mismatch', data: { ...inspected, summary: { ...inspected.summary, appCount: 99 } } },
      { label: 'summary policyCount null', data: { ...inspected, summary: { ...inspected.summary, policyCount: null } } },
      { label: 'summary stagingAdminFound null', data: { ...inspected, summary: { ...inspected.summary, stagingAdminFound: null } } },
      { label: 'summary stagingAdminAppId mismatch', data: { ...inspected, summary: { ...inspected.summary, stagingAdminAppId: 'other-id' } } },
      { label: 'summary stagingAdminAppId null when found', data: { ...inspected, summary: { ...inspected.summary, stagingAdminAppId: null } } },
      { label: 'summary stagingAdminAud null when found', data: { ...inspected, summary: { ...inspected.summary, stagingAdminAud: null } } },
      { label: 'summary stagingAdminStateSha256 mismatch', data: { ...inspected, summary: { ...inspected.summary, stagingAdminStateSha256: '2'.repeat(64) } } },
      { label: 'summary stagingAdminStateSha256 null when found', data: { ...inspected, summary: { ...inspected.summary, stagingAdminStateSha256: null } } },
      { label: 'summary ownerPolicyFound null', data: { ...inspected, summary: { ...inspected.summary, ownerPolicyFound: null } } },
      { label: 'summary ownerPolicyId null when found', data: { ...inspected, summary: { ...inspected.summary, ownerPolicyId: null } } },
      { label: 'summary ownerPolicyName mismatch', data: { ...inspected, summary: { ...inspected.summary, ownerPolicyName: 'Wrong' } } },
      { label: 'summary ownerPolicySecuritySha256 mismatch', data: { ...inspected, summary: { ...inspected.summary, ownerPolicySecuritySha256: '3'.repeat(64) } } },
      { label: 'summary ownerPolicySecuritySha256 null when found', data: { ...inspected, summary: { ...inspected.summary, ownerPolicySecuritySha256: null } } },
      { label: 'summary ownerPolicyRulesComplete false when complete', data: { ...inspected, summary: { ...inspected.summary, ownerPolicyRulesComplete: false } } },
      { label: 'empty snapshot non-null stagingAdminAppId', data: { ...emptySnapshot, summary: { ...emptySnapshot.summary, stagingAdminAppId: 'unexpected' } } },
      { label: 'empty snapshot ownerPolicyRulesComplete true', data: { ...emptySnapshot, summary: { ...emptySnapshot.summary, ownerPolicyRulesComplete: true } } },
      // Untrusted self-declared verification claims.
      { label: 'self-declared top-level ownerIdentityVerified', data: { ...inspected, ownerIdentityVerified: true } },
      { label: 'self-declared policy ownerIdentityVerified', data: { ...inspected, policies: [{ ...inspected.policies[0], ownerIdentityVerified: true }] } },
      { label: 'self-declared app ownerIdentityVerified', data: { ...inspected, apps: [{ ...inspected.apps[0], ownerIdentityVerified: true }] } },
      // Duplicate IDs and missing app fields.
      { label: 'duplicate app IDs', data: { ...inspected, apps: [inspected.apps[0], inspected.apps[0]] } },
      { label: 'duplicate policy IDs', data: { ...inspected, policies: [inspected.policies[0], inspected.policies[0]] } },
      { label: 'missing app aud', data: { ...inspected, apps: [{ ...inspected.apps[0], aud: '' }] } },
      // Missing, null, malformed, or tampered app canonicalStateSha256.
      { label: 'missing app canonicalStateSha256', data: { ...inspected, apps: [omitKey(inspected.apps[0], 'canonicalStateSha256')] } },
      { label: 'null app canonicalStateSha256', data: { ...inspected, apps: [{ ...inspected.apps[0], canonicalStateSha256: null }] } },
      { label: 'malformed app canonicalStateSha256', data: { ...inspected, apps: [{ ...inspected.apps[0], canonicalStateSha256: 'bad-sha' }] } },
      { label: 'tampered app canonicalStateSha256', data: { ...inspected, apps: [{ ...inspected.apps[0], canonicalStateSha256: '0'.repeat(64) }] } },
      // Missing, null, malformed, or tampered policy & policy-ref fingerprints.
      { label: 'missing sanitized policy policySecuritySha256', data: { ...inspected, policies: [omitKey(inspected.policies[0], 'policySecuritySha256')] } },
      { label: 'null sanitized policy policySecuritySha256', data: { ...inspected, policies: [{ ...inspected.policies[0], policySecuritySha256: null }] } },
      { label: 'missing raw policy policySecuritySha256', data: { ...rawPolicySnap, policies: [omitKey(rawPolicySnap.policies[0], 'policySecuritySha256')] } },
      { label: 'null raw policy policySecuritySha256', data: { ...rawPolicySnap, policies: [{ ...rawPolicySnap.policies[0], policySecuritySha256: null }] } },
      { label: 'malformed raw policy policySecuritySha256', data: { ...rawPolicySnap, policies: [{ ...rawPolicySnap.policies[0], policySecuritySha256: 'not-hex' }] } },
      { label: 'tampered raw policy policySecuritySha256', data: { ...rawPolicySnap, policies: [{ ...rawPolicySnap.policies[0], policySecuritySha256: '0'.repeat(64) }] } },
      { label: 'missing app policy ref hash', data: { ...inspected, apps: [{ ...inspected.apps[0], policies: [omitKey(inspected.apps[0].policies[0], 'policySecuritySha256')] }] } },
      { label: 'null app policy ref hash', data: { ...inspected, apps: [{ ...inspected.apps[0], policies: [{ ...inspected.apps[0].policies[0], policySecuritySha256: null }] }] } },
      { label: 'tampered app policy ref hash', data: { ...inspected, apps: [{ ...inspected.apps[0], policies: [{ ...inspected.apps[0].policies[0], policySecuritySha256: '1'.repeat(64) }] }] } },
      {
        label: 'inconsistent sanitized includeSummary vs policyValidation',
        data: {
          ...inspected,
          policies: [
            {
              ...inspected.policies[0],
              includeSummary: { count: 2, ruleTypes: ['email'] },
            },
          ],
        },
      },
    ];

    for (const tc of invalidSnapshots) {
      expect(() => validateSnapshotIntegrity(tc.data), tc.label).toThrow();
    }
  });
});
