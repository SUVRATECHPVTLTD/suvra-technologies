import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateAdminBuildOutDir } from '../../buildPathSafety';
import {
  abortAllAdminRequests,
  adminApi,
  getActiveAdminAbortSignal,
  getActiveSessionGeneration,
  getInMemoryDevAuthEmail,
  isLocalDevAuthBuildAllowed,
  isLoopbackBrowserOrigin,
  LOCAL_DEV_AUTH_UI_ENABLED,
  registerSessionInvalidationHandler,
  setActiveSessionGeneration,
  setInMemoryDevAuthEmail,
} from '../lib/apiClient';
import {
  createSessionLifecycleManager,
  DEFAULT_REVALIDATE_COOLDOWN_MS,
} from '../lib/sessionLifecycle';
import {
  validateAdminActor,
  validateAdminAssistantResponse,
  validateAdminOverview,
  validateAdminPricingMutationDetail,
  validateApiBaseUrl,
  validateApiRelativePath,
  validateMediaBinaryUploadResult,
  validateMediaListResponse,
  validateMediaReconciliationReport,
  validateMediaUploadInitiation,
  validatePaginatedResult,
  validatePricingConfig,
  validateSecurityContext,
  validateSuccessEnvelope,
} from '../lib/validators';
import type { AdminActor, ApiResponse, SecurityContextData } from '../types/admin';

const originalFetch = globalThis.fetch;

function resetFetchAndSession() {
  globalThis.fetch = originalFetch;
  registerSessionInvalidationHandler(null);
  abortAllAdminRequests('TEST_RESET');
}

describe('Admin URL & relative path validators', () => {
  test('allows empty base URL, HTTPS origins, and loopback HTTP origins only', () => {
    expect(validateApiBaseUrl('')).toBe('');
    expect(validateApiBaseUrl('   ')).toBe('');
    expect(validateApiBaseUrl('https://api.suvratech.example/')).toBe('https://api.suvratech.example');
    expect(validateApiBaseUrl('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(validateApiBaseUrl('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(validateApiBaseUrl('http://[::1]:8787')).toBe('http://[::1]:8787');

    expect(() => validateApiBaseUrl('http://api.suvratech.example')).toThrow();
    expect(() => validateApiBaseUrl('javascript:alert(1)')).toThrow();
    expect(() => validateApiBaseUrl('data:text/html,hi')).toThrow();
    expect(() => validateApiBaseUrl('https://user:pass@api.suvratech.example')).toThrow();
    expect(() => validateApiBaseUrl('https://api.suvratech.example?token=1')).toThrow();
    expect(() => validateApiBaseUrl('https://api.suvratech.example#frag')).toThrow();
  });

  test('validates relative /api/* paths and rejects protocol/traversal tricks', () => {
    expect(validateApiRelativePath('/api/admin/overview')).toBe('/api/admin/overview');
    expect(validateApiRelativePath('/api/admin/enquiries?status=new')).toBe(
      '/api/admin/enquiries?status=new'
    );

    expect(() => validateApiRelativePath('//evil.example/api/admin/me')).toThrow();
    expect(() => validateApiRelativePath('https://evil.example/api/admin/me')).toThrow();
    expect(() => validateApiRelativePath('/api/admin/../secret')).toThrow();
    expect(() => validateApiRelativePath('/admin/overview')).toThrow();
    expect(() => validateApiRelativePath('/api/admin\\secret')).toThrow();
  });

  test('isLoopbackBrowserOrigin restricts local dev checks to loopback hosts', () => {
    expect(isLoopbackBrowserOrigin('127.0.0.1')).toBe(true);
    expect(isLoopbackBrowserOrigin('localhost')).toBe(true);
    expect(isLoopbackBrowserOrigin('::1')).toBe(true);
    expect(isLoopbackBrowserOrigin('admin.suvratech.workers.dev')).toBe(false);
    expect(isLoopbackBrowserOrigin('192.168.1.10')).toBe(false);
    expect(LOCAL_DEV_AUTH_UI_ENABLED).toBe(false);
    // Regression for newer Bun CI where bun test injects DEV=true and MODE='test'
    expect(isLocalDevAuthBuildAllowed({ DEV: true, MODE: 'test' })).toBe(false);
    expect(isLocalDevAuthBuildAllowed({ DEV: true, MODE: 'staging' })).toBe(false);
    expect(isLocalDevAuthBuildAllowed({ DEV: true, MODE: 'production' })).toBe(false);
    expect(isLocalDevAuthBuildAllowed({ DEV: true })).toBe(false);
    expect(isLocalDevAuthBuildAllowed({ DEV: true, MODE: 'development' })).toBe(true);
    expect(
      isLocalDevAuthBuildAllowed({
        DEV: true,
        MODE: 'development',
        VITE_LOCAL_DEV_UNTRUSTED_HOST: 'true',
      })
    ).toBe(false);
    expect(
      isLocalDevAuthBuildAllowed({
        DEV: false,
        MODE: 'e2e',
        VITE_ADMIN_BUILD_PROFILE: 'e2e',
        VITE_ENABLE_LOCAL_DEV_AUTH: 'true',
      })
    ).toBe(true);
  });
});

describe('Admin runtime contract validators', () => {
  test('validates well-formed AdminActor, Pricing, Media, and Overview payloads', () => {
    expect(
      validateAdminActor({
        email: 'owner@suvra.example',
        role: 'owner',
        permissions: ['enquiries:read', 'security:inspect'],
        authMethod: 'cloudflare_zero_trust',
      }).valid
    ).toBe(true);

    expect(
      validatePricingConfig({
        serviceId: 'web-development',
        pricingType: 'starting_from',
        startingPrice: 45000,
        currency: 'INR',
        locale: 'en-IN',
        billingInterval: 'one_time',
        pricingStatus: 'published',
        estimatedDuration: '3-5 weeks',
        includedDeliverablesJson: '[]',
        exclusionsJson: '[]',
        isPublished: 1,
        version: 2,
        currentDraftRevisionId: 'rev-1',
        publishedRevisionId: 'rev-1',
        publishedAt: '2026-12-07T00:00:00Z',
        unpublishedAt: null,
        updatedByActor: 'owner@suvra.example',
        updatedAt: '2026-12-07T00:00:00Z',
      }).valid
    ).toBe(true);

    expect(
      validateAdminOverview({
        generatedAt: '2026-12-07T00:00:00Z',
        environment: 'local',
        actorRole: 'editor',
        enquiries: { total: 2, byStatus: { new: 2 }, newCount: 2, reviewingCount: 0 },
        pricing: {
          totalServices: 14,
          publishedCount: 0,
          numericPublishedCount: 0,
          byStatus: { custom_quote_only: 14 },
          publicationGateEnabled: false,
        },
        cms: {
          articles: { total: 1, byStatus: { draft: 1 } },
          caseStudies: {
            total: 1,
            byStatus: { draft: 1 },
            byClassification: { concept_architecture: 1 },
            authorizationsByStatus: {},
          },
          publicCmsGateEnabled: false,
        },
        publicMedia: {
          totalAssets: 0,
          byStatus: {},
          storage: {
            activeBytes: 0,
            reservedBytes: 0,
            activeObjectCount: 0,
            pendingSessionCount: 0,
            maxBucketBytes: 1000,
            lastReconciledAt: null,
          },
        },
        assistant: {
          enabled: false,
          aiBackendEnabled: false,
          runtimeAiEnabled: false,
          providerMode: 'disabled',
          activeModelId: '@cf/meta/llama-3.2-1b-instruct',
          dailyAiBudgetRequests: 500,
          dailyNeuronBudget: 8000,
          todayUsage: {
            dayBucket: '2026-12-07',
            aiRequestCount: 0,
            faqInterceptCount: 0,
            quotaRejectedCount: 0,
            neuronsEstimated: 0,
            neuronsReserved: 0,
            neuronsProviderConfirmed: 0,
            aiFailureCount: 0,
            promptInjectionBlockedCount: 0,
            sensitiveDataBlockedCount: 0,
          },
          circuitBreakerState: 'closed',
          circuitBreakerFailures: 0,
          knowledgeTotal: 0,
          knowledgeByStatus: {},
        },
        privateAttachments: null,
        auditSummary: null,
        readinessGates: null,
      }).valid
    ).toBe(true);
  });

  test('fails closed on invalid envelopes, non-INR currencies, wrong types, or missing pagination fields', () => {
    expect(validateSuccessEnvelope('<html>login</html>', validateAdminActor).valid).toBe(false);
    expect(
      validateAdminActor({
        email: 'x@example.com',
        role: 'superadmin',
        permissions: [],
        authMethod: 'cloudflare_zero_trust',
      }).valid
    ).toBe(false);

    expect(
      validatePricingConfig({
        serviceId: 'web-development',
        pricingType: 'fixed',
        startingPrice: 999,
        currency: 'USD',
        locale: 'en-US',
        billingInterval: 'one_time',
        pricingStatus: 'published',
        estimatedDuration: null,
        includedDeliverablesJson: '[]',
        exclusionsJson: '[]',
        isPublished: 1,
        version: 1,
        currentDraftRevisionId: null,
        publishedRevisionId: null,
        publishedAt: null,
        unpublishedAt: null,
        updatedByActor: 'x',
        updatedAt: 'now',
      }).valid
    ).toBe(false);

    const badPage = validatePaginatedResult(validatePricingConfig)({
      items: [],
      limit: '10',
      offset: 0,
      hasMore: false,
    });
    expect(badPage.valid).toBe(false);

    const badMedia = validateMediaListResponse({
      items: [],
      limit: 20,
      offset: 0,
      hasMore: false,
      storageCounters: [{ bucketScope: 'public_cms', activeBytes: 'nope' }],
    });
    expect(badMedia.valid).toBe(false);
  });

  test('validates workflow mutation payloads and normalizes reconciliation bucket summaries', () => {
    const pricingMutation = validateAdminPricingMutationDetail({
      config: {
        serviceId: 'web-development',
        pricingType: 'starting_from',
        startingPrice: 45000,
        currency: 'INR',
        locale: 'en-IN',
        billingInterval: 'one_time',
        pricingStatus: 'internal_draft',
        estimatedDuration: '3-5 weeks',
        includedDeliverablesJson: '[]',
        exclusionsJson: '[]',
        isPublished: 0,
        version: 2,
        currentDraftRevisionId: 'rev-2',
        publishedRevisionId: null,
        publishedAt: null,
        unpublishedAt: null,
        updatedByActor: 'owner@suvra.example',
        updatedAt: '2026-12-07T00:00:00Z',
      },
      revision: {
        id: 'rev-2',
        serviceId: 'web-development',
        revisionNumber: 2,
        pricingType: 'starting_from',
        startingPrice: 45000,
        currency: 'INR',
        locale: 'en-IN',
        billingInterval: 'one_time',
        estimatedDuration: '3-5 weeks',
        includedDeliverablesJson: '[]',
        exclusionsJson: '[]',
        reviewStatus: 'draft',
        changeSummary: 'Initial INR draft',
        createdByActor: 'owner@suvra.example',
        submittedByActor: null,
        submittedAt: null,
        approvedByActor: null,
        approvedAt: null,
        approvalNote: null,
        rejectedReason: null,
        rejectedAt: null,
        publishedAt: null,
        createdAt: '2026-12-07T00:00:00Z',
        updatedAt: '2026-12-07T00:00:00Z',
      },
      createdNewRevision: true,
    });
    expect(pricingMutation.valid).toBe(true);
    if (pricingMutation.valid) {
      expect(pricingMutation.data.currentDraftRevision?.id).toBe('rev-2');
      expect(pricingMutation.data.publishedRevision).toBeNull();
    }

    const initiationOk = validateMediaUploadInitiation({
      uploadId: 'up-1',
      assetId: 'asset-1',
      uploadStatus: 'initiated',
      bucketScope: 'public_cms',
      category: 'cover',
      storageTier: 'standard',
      objectKey: 'public_cms/quarantine/up-1.png',
      uploadUrl: '/api/admin/media/uploads/up-1/content',
      uploadToken: 'tok-123',
      expiresAt: '2026-12-08T01:00:00Z',
      maxBytes: 1048576,
      expectedMimeType: 'image/png',
      sanitizedFilename: 'sample.png',
    });
    expect(initiationOk.valid).toBe(true);
    expect(validateMediaUploadInitiation({ uploadId: 'up-1' }).valid).toBe(false);

    const quarantineUpload = validateMediaBinaryUploadResult({
      uploadId: 'up-1',
      assetId: 'asset-1',
      uploadStatus: 'uploaded_quarantine',
      validationStatus: 'pending',
      screeningStatus: 'pending',
      byteSize: 1024,
      sha256: 'abc123',
      width: 640,
      height: 480,
    });
    expect(quarantineUpload.valid).toBe(true);

    const reconcile = validateMediaReconciliationReport({
      dryRun: false,
      reconciledAt: '2026-12-07T00:00:00Z',
      buckets: [
        {
          bucketScope: 'public_cms',
          expiredSessionsCleaned: 2,
          orphanedR2ObjectsFound: 1,
          missingR2ObjectAssetIds: ['m-1'],
        },
        {
          bucketScope: 'private_attachments',
          expiredSessionsCleaned: 1,
          orphanedR2ObjectsFound: 0,
          missingR2ObjectAssetIds: [],
        },
      ],
    });
    expect(reconcile.valid).toBe(true);
    if (reconcile.valid) {
      expect(reconcile.data.expiredSessionsCleared).toBe(3);
      expect(reconcile.data.orphanedAssetsFlagged).toBe(2);
      expect(reconcile.data.publicCounterAdjusted).toBe(true);
      expect(reconcile.data.privateCounterAdjusted).toBe(true);
    }

    expect(
      validateMediaReconciliationReport({
        dryRun: false,
        reconciledAt: '2026-12-07T00:00:00Z',
        buckets: [{ bucketScope: 'public_cms', expiredSessionsCleaned: 'bad' }],
      }).valid
    ).toBe(false);

    expect(
      validateSecurityContext({
        environment: 'local',
        zeroTrustEnforced: false,
        turnstileEnforced: false,
        adminCorsIsolated: true,
        assistantAiEnabled: false,
        databaseState: 'ready',
        actorRole: 'owner',
      }).valid
    ).toBe(true);

    expect(
      validateAdminAssistantResponse({
        config: {
          id: 'default',
          enabled: 1,
          aiBackendEnabled: 0,
          activeModelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
          maxInputChars: 500,
          maxOutputTokens: 450,
          maxContextTurns: 4,
          maxSessionAiRequests: 10,
          sessionWindowSeconds: 600,
          dailyAiBudgetRequests: 500,
          dailyNeuronBudget: 8000,
          maxConcurrentAi: 5,
          requestTimeoutMs: 12000,
          welcomeMessage: 'Hello from Suvra Technologies!',
          fallbackMessage: 'Please contact us directly.',
          version: 1,
          updatedByActor: 'system_seed',
          updatedAt: '2026-12-08T00:00:00Z',
        },
        todayUsage: {
          dayBucket: '2026-12-08',
          aiRequestCount: 0,
          faqInterceptCount: 0,
          quotaRejectedCount: 0,
          neuronsEstimated: 0,
          neuronsReserved: 0,
          neuronsProviderConfirmed: 0,
          aiFailureCount: 0,
          aiTimeoutCount: 0,
          promptInjectionBlockedCount: 0,
          sensitiveDataBlockedCount: 0,
          accountingOvershootCount: 0,
          tokensInputEstimated: 0,
          tokensOutputEstimated: 0,
          updatedAt: '2026-12-08T00:00:00Z',
        },
        circuitBreaker: {
          id: 'default',
          state: 'closed',
          consecutiveFailures: 0,
          lastFailureCode: null,
          lastFailureAt: null,
          openedAt: null,
          openedUntil: null,
          overshootTrippedCount: 0,
          updatedAt: '2026-12-08T00:00:00Z',
        },
        runtimeGate: {
          enableAssistantAi: true,
          assistantProviderMode: 'synthetic_local',
          hasAiBinding: false,
          hardCaps: {
            maxDailyRequests: 500,
            maxDailyNeurons: 8000,
            maxConcurrentAi: 5,
            maxSessionRequests: 10,
            sessionWindowSeconds: 600,
            requestTimeoutMs: 12000,
            maxInputChars: 500,
            maxOutputTokens: 450,
            maxContextTurns: 4,
          },
        },
        models: [
          {
            id: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
            displayName: 'Llama 3.1 8B Instruct (FP8 Fast)',
            inputNeuronsPer1MTokens: 4119,
            outputNeuronsPer1MTokens: 34868,
            contextWindowTokens: 128000,
            supportsMultilingual: true,
            recommendedDefault: true,
            verificationNote: 'Default model.',
          },
        ],
      }).valid
    ).toBe(true);
  });
});

describe('Admin apiClient runtime contract enforcement & 401 propagation', () => {
  test('rejects malformed 200 JSON responses with INVALID_RESPONSE_CONTRACT', async () => {
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: true,
            data: { email: 'owner@suvra.example', role: 'invalid-role', permissions: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch;

      const res = await adminApi.getMe();
      expect(res.ok).toBe(false);
      expect(res.status).toBe(200);
      expect(res.error?.code).toBe('INVALID_RESPONSE_CONTRACT');
    } finally {
      resetFetchAndSession();
    }
  });

  test('triggers 401 session invalidation on resource endpoints and ignores resource 403', async () => {
    try {
      const invalidated: Array<{ status: number; code: string }> = [];
      registerSessionInvalidationHandler((info) => {
        invalidated.push({ status: info.status, code: info.code });
      });

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Owner role required' },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch;

      const forbiddenRes = await adminApi.listAuditLogs();
      expect(forbiddenRes.ok).toBe(false);
      expect(forbiddenRes.status).toBe(403);
      expect(invalidated.length).toBe(0);

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: { code: 'SESSION_EXPIRED', message: 'Token expired' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch;

      const unauthRes = await adminApi.getOverview();
      expect(unauthRes.ok).toBe(false);
      expect(unauthRes.status).toBe(401);
      expect(invalidated).toEqual([{ status: 401, code: 'SESSION_EXPIRED' }]);
    } finally {
      resetFetchAndSession();
    }
  });

  test('rejects HTML fallback on CSV export and marks aborted calls as aborted', async () => {
    try {
      globalThis.fetch = (async () =>
        new Response('<html><body>Cloudflare Access</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })) as unknown as typeof fetch;

      const csvRes = await adminApi.exportEnquiriesCsv();
      expect(csvRes.ok).toBe(false);
      expect(csvRes.error?.code).toBe('INVALID_RESPONSE_CONTRACT');

      const signalBefore = getActiveAdminAbortSignal();
      let capturedSignal: AbortSignal | undefined;
      globalThis.fetch = ((_: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }) as unknown as typeof fetch;

      const pendingOverview = adminApi.getOverview();
      abortAllAdminRequests('TEST_ABORT');
      const abortedRes = await pendingOverview;
      expect(signalBefore.aborted).toBe(true);
      expect(capturedSignal?.aborted).toBe(true);
      expect(abortedRes.ok).toBe(false);
      expect(abortedRes.aborted).toBe(true);
      expect(abortedRes.error?.code).toBe('REQUEST_ABORTED');
    } finally {
      resetFetchAndSession();
    }
  });
});

describe('Centralized sessionLifecycle manager', () => {
  const ownerActor: AdminActor = {
    email: 'owner@suvra.example',
    role: 'owner',
    permissions: ['enquiries:read', 'security:inspect'],
    authMethod: 'cloudflare_zero_trust',
  };

  const editorActor: AdminActor = {
    email: 'editor@suvra.example',
    role: 'editor',
    permissions: ['enquiries:read'],
    authMethod: 'cloudflare_zero_trust',
  };

  const mockSecCtx: SecurityContextData = {
    environment: 'local',
    zeroTrustEnforced: true,
    turnstileEnforced: false,
    adminCorsIsolated: true,
    assistantAiEnabled: false,
    databaseState: 'ready',
    actorRole: 'owner',
  };

  test('serializes manual overlaps, drops stale responses on role switch, and respects revalidate cooldown', async () => {
    let meCalls = 0;
    let currentTime = 1_000;
    let devIdentityClearedCount = 0;
    let abortedReasons: string[] = [];
    let currentController = new AbortController();

    const resolvers: Array<(val: ApiResponse<AdminActor>) => void> = [];

    const manager = createSessionLifecycleManager({
      fetchMe: (signal) =>
        new Promise<ApiResponse<AdminActor>>((resolve) => {
          meCalls += 1;
          signal.addEventListener('abort', () => {
            resolve({
              ok: false,
              status: 0,
              aborted: true,
              error: { code: 'REQUEST_ABORTED', message: 'aborted' },
            });
          });
          resolvers.push(resolve);
        }),
      fetchSecurityContext: async () => ({ ok: true, status: 200, data: mockSecCtx }),
      abortRequests: (reason) => {
        abortedReasons.push(reason);
        currentController.abort(reason);
        currentController = new AbortController();
        return currentController;
      },
      clearLocalDevIdentity: () => {
        devIdentityClearedCount += 1;
      },
      now: () => currentTime,
      revalidateCooldownMs: DEFAULT_REVALIDATE_COOLDOWN_MS,
    });

    // Overlapping manual refreshes coalesce cleanly
    const p1 = manager.refreshSession('manual');
    const p2 = manager.refreshSession('manual');
    expect(meCalls).toBe(1);
    resolvers[0]?.({ ok: true, status: 200, data: ownerActor });
    await Promise.all([p1, p2]);
    expect(manager.getSnapshot().actor?.role).toBe('owner');
    const ownerGen = manager.getSnapshot().sessionGeneration;

    // Revalidate inside cooldown is skipped
    currentTime += 5_000;
    await manager.refreshSession('revalidate');
    expect(meCalls).toBe(1);

    // Role switch supersedes in-flight revalidate
    currentTime += 31_000;
    const revalPromise = manager.refreshSession('revalidate');
    const switchPromise = manager.refreshSession('role_switch');
    expect(meCalls).toBe(3);
    expect(abortedReasons).toContain('REFRESH_ROLE_SWITCH');
    // Stale resolver resolves with ownerActor -> must be ignored because signal aborted / generation advanced
    resolvers[1]?.({ ok: true, status: 200, data: ownerActor });
    resolvers[2]?.({ ok: true, status: 200, data: editorActor });
    await Promise.all([revalPromise, switchPromise]);

    expect(manager.getSnapshot().actor?.role).toBe('editor');
    expect(manager.getSnapshot().sessionGeneration > ownerGen).toBe(true);
    expect(devIdentityClearedCount).toBe(0);
  });

  test('clears sensitive state on mid-session 401 and logout while preserving session on resource 403', async () => {
    let devCleared = 0;
    let aborts = 0;

    const manager = createSessionLifecycleManager({
      fetchMe: async () => ({ ok: true, status: 200, data: editorActor }),
      fetchSecurityContext: async () => ({ ok: true, status: 200, data: mockSecCtx }),
      abortRequests: () => {
        aborts += 1;
        return new AbortController();
      },
      clearLocalDevIdentity: () => {
        devCleared += 1;
      },
    });

    await manager.refreshSession('init');
    expect(manager.getSnapshot().actor?.email).toBe('editor@suvra.example');

    // Resource 403 leaves active session intact
    const resourceDenied = manager.handleHttpError({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Owner only',
      source: 'resource',
    });
    expect(resourceDenied).toBe(false);
    expect(manager.getSnapshot().actor?.email).toBe('editor@suvra.example');

    // Mid-session 401 clears actor + aborts active requests + clears dev identity
    const abortsBefore = aborts;
    const clearedBefore = devCleared;
    const expired = manager.handleHttpError({
      status: 401,
      code: 'SESSION_EXPIRED',
      message: 'Expired',
      source: 'resource',
    });
    expect(expired).toBe(true);
    expect(manager.getSnapshot().actor).toBeNull();
    expect(manager.getSnapshot().securityContext).toBeNull();
    expect(manager.getSnapshot().authError?.status).toBe(401);
    expect(aborts).toBe(abortsBefore + 1);
    expect(devCleared).toBe(clearedBefore + 1);

    // Re-authenticate then test beginLogout()
    await manager.refreshSession('init');
    expect(manager.getSnapshot().actor === null).toBe(false);
    manager.beginLogout();
    expect(manager.getSnapshot().actor).toBeNull();
    expect(manager.getSnapshot().securityContext).toBeNull();
    expect(manager.getSnapshot().authError).toBeNull();
    expect(getInMemoryDevAuthEmail()).toBe(undefined);
    setInMemoryDevAuthEmail(undefined);
  });

  test('production build refuses VITE_ENABLE_LOCAL_DEV_AUTH=true', () => {
    const adminDir = path.resolve(import.meta.dirname, '..', '..');
    const proc = spawnSync('bun', ['run', 'build'], {
      cwd: adminDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        VITE_ENABLE_LOCAL_DEV_AUTH: 'true',
      },
      encoding: 'utf8',
    });
    expect(proc.status !== 0).toBe(true);
    const combined = `${proc.stdout ?? ''} ${proc.stderr ?? ''}`;
    expect(combined).toContain('SECURITY BUILD ERROR');
  });

  test('B10 Sec 19: stale 401 from older generation cannot invalidate newer session and Access HTML redirects fail safely', async () => {
    try {
      const invalidated: Array<{ status: number; code: string; generationAtRequest: number }> = [];
      registerSessionInvalidationHandler((info) => {
        invalidated.push({
          status: info.status,
          code: info.code,
          generationAtRequest: info.generationAtRequest,
        });
      });

      setActiveSessionGeneration(5);
      let resolveDelayed401!: (resp: Response) => void;
      globalThis.fetch = (() =>
        new Promise<Response>((resolve) => {
          resolveDelayed401 = resolve;
        })) as unknown as typeof fetch;

      const delayedCall = adminApi.getOverview();
      // Simulate session generation advancing (e.g., user completed re-auth / role switch)
      abortAllAdminRequests('ROLE_SWITCHED', 6);
      expect(getActiveSessionGeneration()).toBe(6);

      // Delayed 401 arrives for generation 5 AFTER generation 6 started
      resolveDelayed401(
        new Response(
          JSON.stringify({ success: false, error: { code: 'SESSION_EXPIRED', message: 'Old session' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const delayedResult = await delayedCall;
      expect(delayedResult.ok).toBe(false);
      expect(delayedResult.aborted).toBe(true);
      expect(delayedResult.error?.code).toBe('REQUEST_ABORTED');
      expect(invalidated.length).toBe(0);

      // Access HTML redirect on active generation produces safe ACCESS_AUTH_REDIRECT without leaking HTML
      globalThis.fetch = (async () =>
        new Response('<html><title>Sign in</title><body>Cloudflare Access</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })) as unknown as typeof fetch;

      const redirectRes = await adminApi.getOverview();
      expect(redirectRes.ok).toBe(false);
      expect(redirectRes.status).toBe(401);
      expect(redirectRes.error?.code).toBe('ACCESS_AUTH_REDIRECT');
      expect(redirectRes.error?.message).not.toContain('<html>');
      expect(invalidated).toEqual([
        { status: 401, code: 'ACCESS_AUTH_REDIRECT', generationAtRequest: 6 },
      ]);
    } finally {
      resetFetchAndSession();
    }
  });

  test('B10 Sec 19: manager ignores handleHttpError when generationAtRequest mismatches current session', async () => {
    const ownerActor2: AdminActor = {
      email: 'owner@suvra.example',
      role: 'owner',
      permissions: ['enquiries:read', 'security:inspect'],
      authMethod: 'cloudflare_zero_trust',
    };
    const manager = createSessionLifecycleManager({
      fetchMe: async () => ({ ok: true, status: 200, data: ownerActor2 }),
      fetchSecurityContext: async () => ({ ok: true, status: 200, data: mockSecCtx }),
      abortRequests: () => new AbortController(),
      clearLocalDevIdentity: () => {},
    });

    await manager.refreshSession('init');
    const currentGen = manager.getSnapshot().sessionGeneration;
    expect(currentGen >= 1).toBe(true);

    // Stale 401 from an older generation MUST NOT clear the valid session
    const invalidated = manager.handleHttpError({
      status: 401,
      code: 'SESSION_EXPIRED',
      message: 'Stale error',
      source: 'resource',
      generationAtRequest: currentGen - 1,
    });
    expect(invalidated).toBe(false);
    expect(manager.getSnapshot().actor?.email).toBe('owner@suvra.example');
  });

  test('B10 Sec 20: canonical Admin build path safety rejects ancestors, source dirs, symlinks, dangling symlinks, and vaults', () => {
    const adminDir = path.resolve(import.meta.dirname, '..', '..');
    const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-admin-path-test-'));
    try {
      // Valid production default
      const prodOut = validateAdminBuildOutDir({
        configuredOutDirRaw: '',
        adminRoot: adminDir,
        isE2eMode: false,
      });
      expect(prodOut.endsWith(`${path.sep}dist-admin`)).toBe(true);

      // Rejects repo root, ancestors, source dirs, backup vaults, and dist/
      for (const badPath of [
        '../..',
        '../../..',
        '../../src',
        '../../workers/suvra-api',
        '../../dist',
        '../../tools/backup/.backup-state',
        '/tmp/fake.keystore.json',
      ]) {
        expect(() =>
          validateAdminBuildOutDir({
            configuredOutDirRaw: badPath,
            adminRoot: adminDir,
            isE2eMode: true,
          })
        ).toThrow(/SECURITY BUILD ERROR/);
      }

      // Production mode rejects custom outDir different from dist-admin
      expect(() =>
        validateAdminBuildOutDir({
          configuredOutDirRaw: path.join(tmpSandbox, 'custom-prod'),
          adminRoot: adminDir,
          isE2eMode: false,
        })
      ).toThrow(/SECURITY BUILD ERROR/);

      // Rejects dangling symlink & symlink targeting src/
      const danglingLink = path.join(tmpSandbox, 'dangling-out');
      fs.symlinkSync(path.join(tmpSandbox, 'does-not-exist'), danglingLink);
      expect(() =>
        validateAdminBuildOutDir({
          configuredOutDirRaw: danglingLink,
          adminRoot: adminDir,
          isE2eMode: true,
        })
      ).toThrow(/Symbolic link detected/);

      const srcSymlink = path.join(tmpSandbox, 'src-link');
      fs.symlinkSync(path.resolve(adminDir, '../../src'), srcSymlink);
      expect(() =>
        validateAdminBuildOutDir({
          configuredOutDirRaw: path.join(srcSymlink, 'out'),
          adminRoot: adminDir,
          isE2eMode: true,
        })
      ).toThrow(/Symbolic link detected/);

      // Accepts valid isolated E2E path inside os.tmpdir() and ../../dist-admin-e2e
      const okTmpOut = validateAdminBuildOutDir({
        configuredOutDirRaw: path.join(tmpSandbox, 'valid-e2e-out'),
        adminRoot: adminDir,
        isE2eMode: true,
      });
      expect(okTmpOut.includes('valid-e2e-out')).toBe(true);

      const okRepoE2eOut = validateAdminBuildOutDir({
        configuredOutDirRaw: '../../dist-admin-e2e',
        adminRoot: adminDir,
        isE2eMode: true,
      });
      expect(okRepoE2eOut.endsWith(`${path.sep}dist-admin-e2e`)).toBe(true);
    } finally {
      fs.rmSync(tmpSandbox, { recursive: true, force: true });
    }
  });
});

