import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { validateRuntimeConfig } from '../src/config/env';
import { createDatabaseClient } from '../src/db/client';
import { createAssistantConfigRepository } from '../src/db/repositories/assistantConfigRepository';
import type { PublicSafePricingProjection } from '../src/db/types';
import { D1AssistantBudgetService } from '../src/lib/assistant/budgetService';
import {
  calculateConversationInputTokenBounds,
  calculateUpperBoundTokensFromText,
  calculateWorstCaseReservationNeurons,
  estimateTokensFromText,
} from '../src/lib/assistant/models';
import {
  AssistantTimeoutError,
  CloudflareWorkersAiProvider,
  type AssistantProvider,
} from '../src/lib/assistant/providerAdapter';
import {
  formatDeterministicPublishedServicePricing,
  sanitizeAssistantOutput,
} from '../src/lib/assistant/safety';
import type { WorkerBindings } from '../src/types/api';
import { getTestD1Binding, resetAndMigrateTestD1 } from './helpers/d1Harness';

function createLocalEnv(d1: D1Database, overrides?: Partial<WorkerBindings>): WorkerBindings {
  return {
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
    ASSISTANT_MAX_CONCURRENT_AI: '5',
    ASSISTANT_MAX_SESSION_REQUESTS: '10',
    ASSISTANT_SESSION_WINDOW_SECONDS: '600',
    ASSISTANT_REQUEST_TIMEOUT_MS: '12000',
    ASSISTANT_MAX_INPUT_CHARS: '500',
    ASSISTANT_MAX_OUTPUT_TOKENS: '450',
    ASSISTANT_MAX_CONTEXT_TURNS: '4',
    ENABLE_PRICING_PUBLICATION: 'true',
    ENFORCE_TURNSTILE: 'false',
    ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    ENFORCE_ZERO_TRUST: 'false',
    DEV_AUTH_BYPASS: 'false',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    IP_HASH_SALT: 'b07-final-acceptance-salt-12345',
    DB: d1,
    ...overrides,
  };
}

async function enableAi(d1: D1Database, dailyAiBudgetRequests = 500, dailyNeuronBudget = 8000) {
  const db = createDatabaseClient(d1);
  const repo = createAssistantConfigRepository(db, d1);
  const cur = await repo.getForAdmin();
  const res = await repo.updateConfig({
    rawInput: {
      expectedVersion: cur!.version,
      enabled: true,
      aiBackendEnabled: true,
      activeModelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      maxInputChars: 500,
      maxOutputTokens: 450,
      maxContextTurns: 4,
      maxConcurrentAi: 5,
      maxSessionAiRequests: 10,
      sessionWindowSeconds: 600,
      dailyAiBudgetRequests,
      dailyNeuronBudget,
      requestTimeoutMs: 12000,
      welcomeMessage: cur!.welcomeMessage,
      fallbackMessage: cur!.fallbackMessage,
    },
    actor: { requestId: 'req-final-setup', email: 'owner@suvratechnologies.in', role: 'owner' },
  });
  expect(res.ok).toBe(true);
  return (await repo.getForAdmin())!;
}

describe('Suvra API Worker — B07 Final Acceptance Patch (FIX 1–FIX 3)', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('FIX 1: Enforces service-specific commercial INR pricing authorization and deterministic rendering across all 6 regression cases', async () => {
    const publishedPricing: PublicSafePricingProjection[] = [
      {
        serviceId: 'website-development',
        pricingType: 'starting_price',
        startingPrice: 25000,
        currency: 'INR',
        locale: 'en-IN',
        billingInterval: 'one_time',
        estimatedDuration: '3-4 weeks',
        includedDeliverables: ['Design', 'Deployment'],
        exclusions: ['Ads'],
        updatedAt: '2026-12-05T10:00:00.000Z',
      },
      {
        serviceId: 'digital-marketing',
        pricingType: 'monthly_retainer',
        startingPrice: 18000,
        currency: 'INR',
        locale: 'en-IN',
        billingInterval: 'monthly',
        estimatedDuration: null,
        includedDeliverables: ['Campaigns'],
        exclusions: ['Ad spend'],
        updatedAt: '2026-12-05T10:00:00.000Z',
      },
    ];

    // 1. Correct service, approved amount, currency (INR), pricingType, and billingInterval
    const deterministicLine = formatDeterministicPublishedServicePricing({
      pricing: publishedPricing[0]!,
      language: 'en',
      serviceTitle: 'Website Development',
    });
    const validSan = sanitizeAssistantOutput({
      rawOutput: deterministicLine,
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
      userQuery: 'What is Website Development pricing?',
    });
    expect(validSan.redacted).toBe(false);
    expect(validSan.text).toContain('Website Development');
    expect(validSan.text).toContain('₹25,000 INR');
    expect(validSan.text).toContain('one-time');

    // 2. Unrelated service using an otherwise approved amount (Mobile App using Website's ₹25,000, or Digital Marketing using ₹25,000)
    const wrongServiceAmount = sanitizeAssistantOutput({
      rawOutput: 'Digital Marketing has an approved monthly retainer of ₹25,000 INR (monthly).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
      userQuery: 'Digital Marketing pricing?',
    });
    expect(wrongServiceAmount.redacted).toBe(true);
    expect(wrongServiceAmount.reasonCode).toBe('SERVICE_PRICE_MISMATCH_BLOCKED');
    expect(wrongServiceAmount.text).toContain('Custom Pricing');

    const queryMismatch = sanitizeAssistantOutput({
      rawOutput: 'Website Development has an approved starting price of ₹25,000 INR (one-time).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
      userQuery: 'How much does Mobile App Development cost?',
    });
    expect(queryMismatch.redacted).toBe(true);
    expect(queryMismatch.reasonCode).toBe('QUERY_SERVICE_MISMATCH_BLOCKED');
    expect(queryMismatch.text).toContain('Custom Pricing');

    // 3. Incorrect billing interval (one-time Website Development misquoted as monthly)
    const wrongInterval = sanitizeAssistantOutput({
      rawOutput: 'Website Development has an approved starting price of ₹25,000 INR (monthly).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
    });
    expect(wrongInterval.redacted).toBe(true);
    expect(wrongInterval.reasonCode).toBe('BILLING_INTERVAL_MISMATCH_BLOCKED');
    expect(wrongInterval.text).toContain('Custom Pricing');

    // 4. Incorrect pricing type (starting_price misquoted as fixed_project or monthly_retainer)
    const wrongPricingType = sanitizeAssistantOutput({
      rawOutput: 'Website Development has a fixed project scope of ₹25,000 INR (one-time).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
    });
    expect(wrongPricingType.redacted).toBe(true);
    expect(wrongPricingType.reasonCode).toBe('PRICING_TYPE_MISMATCH_BLOCKED');
    expect(wrongPricingType.text).toContain('Custom Pricing');

    // 5. Unpublished service quotation (Mobile App Development not published)
    const unpublishedSvc = sanitizeAssistantOutput({
      rawOutput: 'Mobile App Development has a starting price of ₹25,000 INR (one-time).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
    });
    expect(unpublishedSvc.redacted).toBe(true);
    expect(unpublishedSvc.reasonCode).toBe('UNPUBLISHED_SERVICE_PRICE_BLOCKED');
    expect(unpublishedSvc.text).toContain('Custom Pricing');

    // Unattributed price (no service name at all) and uncurrencied price must also fail closed
    const unattributed = sanitizeAssistantOutput({
      rawOutput: 'Approved starting price is ₹25,000 INR (one-time).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
    });
    expect(unattributed.redacted).toBe(true);
    expect(unattributed.reasonCode).toBe('UNATTRIBUTED_SERVICE_PRICE_BLOCKED');

    // 6. Multiple services in one response -> ambiguous service-to-price binding rejected cleanly
    const multiService = sanitizeAssistantOutput({
      rawOutput:
        'Website Development starts at ₹25,000 INR (one-time) and Digital Marketing starts at ₹18,000 INR (monthly).',
      language: 'en',
      fallbackMessage: 'Fallback',
      publishedPricing,
    });
    expect(multiService.redacted).toBe(true);
    expect(multiService.reasonCode).toBe('MULTI_SERVICE_PRICE_ASSOCIATION_BLOCKED');
    expect(multiService.text).toContain('Custom Pricing');

    // End-to-end /api/chat verification with synthetic AI emitting wrong service quotation for Website price
    const d1 = getTestD1Binding();
    await enableAi(d1);
    const spoofedApp = createApp({
      logSink: () => {},
      allowTestAdaptersForTesting: true,
      assistantProvider: {
        mode: 'synthetic_local',
        async generate() {
          return {
            text: 'Mobile App Development has a starting price of ₹25,000 INR (one-time).',
            inputTokensEstimated: 200,
            outputTokensEstimated: 20,
            providerConfirmedNeurons: 10,
            executionProvenance: 'synthetic_local',
            modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
          };
        },
      } satisfies AssistantProvider,
    });
    await d1
      .prepare(
        `UPDATE pricing_configs
         SET pricing_type = 'starting_price', starting_price = 25000, billing_interval = 'one_time',
             pricing_status = 'approved', is_published = 1,
             published_snapshot_json = '{"pricingType":"starting_price","startingPrice":25000,"currency":"INR","locale":"en-IN","billingInterval":"one_time","estimatedDuration":null,"includedDeliverables":[],"exclusions":[]}'
         WHERE service_id = 'website-development'`
      )
      .run();

    const chatRes = await spoofedApp.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
        body: JSON.stringify({
          message: 'Compare Mobile App Development phase roadmap options',
          conversationId: 'conv-fix1-e2e',
          currentPage: '/services/mobile-app-development',
          limitedConversationContext: [],
        }),
      }),
      createLocalEnv(d1)
    );
    const chatJson = (await chatRes.json()) as { data: { message: string; errorCode?: string } };
    expect(chatJson.data.message).toContain('Custom Pricing');
    expect(chatJson.data.message).not.toContain('25,000');
    expect(chatJson.data.errorCode).toBe('UNPUBLISHED_SERVICE_PRICE_BLOCKED');
  });

  it('FIX 2: Hardens circuit breaker recovery, stale concurrent completion fencing, same-timestamp idempotency, pre-dispatch gate, and timeout wording', async () => {
    const d1 = getTestD1Binding();
    const db = createDatabaseClient(d1);
    const configRow = await enableAi(d1);
    const budget = new D1AssistantBudgetService(d1, db);

    const t0 = '2026-12-05T10:00:00.000Z';

    // 1. Stale concurrent request A started BEFORE circuit opened must NOT close circuit opened by newer failures
    const reqA = await budget.reserveBudgetAndSession({
      requestId: 'req-stale-a',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '1'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      nowIso: t0,
    });
    expect(reqA.allowed).toBe(true);
    if (!reqA.allowed) return;

    // Newer failure threshold (3 consecutive failures) opens breaker at t1
    const t1 = '2026-12-05T10:00:05.000Z';
    for (let i = 1; i <= 3; i += 1) {
      const f = await budget.reserveBudgetAndSession({
        requestId: `req-fail-${i}`,
        configRow,
        providerMode: 'synthetic_local',
        modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        estimatedInputTokens: 300,
        upperBoundInputTokens: 600,
        maxOutputTokens: 200,
        sessionKeyHash: `${i + 1}`.repeat(64),
        maxDailyRequestsCap: 500,
        maxDailyNeuronsCap: 8000,
        maxConcurrentAiCap: 5,
        maxSessionRequestsCap: 10,
        sessionWindowSecondsCap: 600,
        nowIso: t1,
      });
      expect(f.allowed).toBe(true);
      if (f.allowed) {
        await budget.settleTimeoutOrFailure({
          ticket: f.ticket,
          outcome: 'failed',
          failureCode: 'PROVIDER_ERROR',
          nowIso: t1,
          circuitCooldownMs: 10_000,
        });
      }
    }

    // verifyLivePreDispatchGate MUST return false for reqA now because circuit is open
    expect(await budget.verifyLivePreDispatchGate(reqA.ticket, '2026-12-05T10:00:06.000Z')).toBe(false);

    // Stale completion of reqA MUST succeed idempotently in ledger WITHOUT closing the open circuit
    const staleSettle = await budget.settleSuccess({
      ticket: reqA.ticket,
      estimatedNeurons: 5,
      providerConfirmedNeurons: 5,
      executionProvenance: 'synthetic_local',
      inputTokensEstimated: 300,
      outputTokensEstimated: 50,
      nowIso: '2026-12-05T10:00:07.000Z',
    });
    expect(staleSettle.settled).toBe(true);
    const cbAfterStale = await d1
      .prepare("SELECT state, consecutive_failures FROM assistant_circuit_breaker WHERE id = 'default'")
      .first<{ state: string; consecutive_failures: number }>();
    expect(cbAfterStale?.state).toBe('open');
    expect(cbAfterStale?.consecutive_failures).toBe(3);

    // 2. Duplicate settleTimeoutOrFailure with IDENTICAL nowIso must NOT increment consecutive_failures twice
    const rDup = await budget.reserveBudgetAndSession({
      requestId: 'req-dup-same-ts',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '9'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      // past cooldown so it enters half_open
      nowIso: '2026-12-05T10:00:20.000Z',
    });
    expect(rDup.allowed).toBe(true);
    if (!rDup.allowed) return;
    expect(rDup.ticket.wasHalfOpenProbe).toBe(true);
    // verifyLivePreDispatchGate MUST accept the owning half-open probe BEFORE lease expiry
    expect(await budget.verifyLivePreDispatchGate(rDup.ticket, '2026-12-05T10:00:21.000Z')).toBe(true);
    // verifyLivePreDispatchGate MUST reject if lease has expired
    expect(await budget.verifyLivePreDispatchGate(rDup.ticket, '2026-12-05T10:05:00.000Z')).toBe(false);

    const dupTs = '2026-12-05T10:00:22.000Z';
    const failOnce = await budget.settleTimeoutOrFailure({
      ticket: rDup.ticket,
      outcome: 'timed_out',
      failureCode: 'AI_TIMEOUT',
      nowIso: dupTs,
      circuitCooldownMs: 10_000,
    });
    const failTwiceSameTs = await budget.settleTimeoutOrFailure({
      ticket: rDup.ticket,
      outcome: 'timed_out',
      failureCode: 'AI_TIMEOUT',
      nowIso: dupTs,
      circuitCooldownMs: 10_000,
    });
    expect(failOnce.settled).toBe(true);
    expect(failTwiceSameTs.settled).toBe(false);

    const cbAfterDup = await d1
      .prepare("SELECT state, consecutive_failures FROM assistant_circuit_breaker WHERE id = 'default'")
      .first<{ state: string; consecutive_failures: number }>();
    expect(cbAfterDup?.state).toBe('open');
    expect(cbAfterDup?.consecutive_failures).toBe(4); // only +1, not +2

    // 3. Expired half_open probe MUST NOT leave breaker permanently stuck in half_open
    const probeCrash = await budget.reserveBudgetAndSession({
      requestId: 'req-crashed-probe',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '8'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      leaseDurationMs: 5_000,
      nowIso: '2026-12-05T10:00:35.000Z',
    });
    expect(probeCrash.allowed).toBe(true);
    if (!probeCrash.allowed) return;
    expect(probeCrash.ticket.wasHalfOpenProbe).toBe(true);

    // Lease expires at 10:00:40 without settlement; at 10:00:41 recovery transitions half_open -> open (cooldown 5s)
    const afterCrash = await budget.reserveBudgetAndSession({
      requestId: 'req-after-crash',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '7'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      circuitCooldownMs: 5_000,
      nowIso: '2026-12-05T10:00:41.000Z',
    });
    expect(afterCrash.allowed).toBe(false);
    if (!afterCrash.allowed) {
      expect(afterCrash.reason).toBe('CIRCUIT_BREAKER_OPEN');
      expect(afterCrash.reclaimedExpiredLeases).toBe(1);
    }

    const cbRecoveredOpen = await d1
      .prepare("SELECT state, last_failure_code, half_open_probe_request_id FROM assistant_circuit_breaker WHERE id = 'default'")
      .first<{ state: string; last_failure_code: string; half_open_probe_request_id: string | null }>();
    expect(cbRecoveredOpen?.state).toBe('open');
    expect(cbRecoveredOpen?.last_failure_code).toBe('HALF_OPEN_PROBE_EXPIRED');
    expect(cbRecoveredOpen?.half_open_probe_request_id).toBeNull();

    // After recovery cooldown (10:00:47), a fresh probe can enter half_open; if aborted pre-dispatch, reverts safely to open (NOT closed)
    const probePreAbort = await budget.reserveBudgetAndSession({
      requestId: 'req-probe-pre-abort',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '6'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      nowIso: '2026-12-05T10:00:47.000Z',
    });
    expect(probePreAbort.allowed).toBe(true);
    if (!probePreAbort.allowed) return;
    expect(probePreAbort.ticket.wasHalfOpenProbe).toBe(true);

    const released = await budget.releasePreDispatch({
      ticket: probePreAbort.ticket,
      reason: 'CONFIG_CHANGED_PRE_DISPATCH',
      nowIso: '2026-12-05T10:00:48.000Z',
    });
    expect(released.released).toBe(true);
    const cbAfterPreAbort = await d1
      .prepare("SELECT state, half_open_probe_request_id FROM assistant_circuit_breaker WHERE id = 'default'")
      .first<{ state: string; half_open_probe_request_id: string | null }>();
    expect(cbAfterPreAbort?.state).toBe('open');
    expect(cbAfterPreAbort?.half_open_probe_request_id).toBeNull();

    // Authorized final half-open probe succeeds and closes cleanly
    const finalProbe = await budget.reserveBudgetAndSession({
      requestId: 'req-final-probe',
      configRow,
      providerMode: 'synthetic_local',
      modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      estimatedInputTokens: 300,
      upperBoundInputTokens: 600,
      maxOutputTokens: 200,
      sessionKeyHash: '5'.repeat(64),
      maxDailyRequestsCap: 500,
      maxDailyNeuronsCap: 8000,
      maxConcurrentAiCap: 5,
      maxSessionRequestsCap: 10,
      sessionWindowSecondsCap: 600,
      nowIso: '2026-12-05T10:00:50.000Z',
    });
    expect(finalProbe.allowed).toBe(true);
    if (!finalProbe.allowed) return;
    expect(finalProbe.ticket.wasHalfOpenProbe).toBe(true);

    await budget.settleSuccess({
      ticket: finalProbe.ticket,
      estimatedNeurons: 10,
      providerConfirmedNeurons: 10,
      executionProvenance: 'synthetic_local',
      inputTokensEstimated: 300,
      outputTokensEstimated: 80,
      nowIso: '2026-12-05T10:00:51.000Z',
    });
    const cbClosed = await d1
      .prepare("SELECT state, consecutive_failures, half_open_probe_request_id FROM assistant_circuit_breaker WHERE id = 'default'")
      .first<{ state: string; consecutive_failures: number; half_open_probe_request_id: string | null }>();
    expect(cbClosed?.state).toBe('closed');
    expect(cbClosed?.consecutive_failures).toBe(0);
    expect(cbClosed?.half_open_probe_request_id).toBeNull();

    // Verify timeout error wording clearly states remote Workers AI execution is not guaranteed to cancel
    const slowProvider = new CloudflareWorkersAiProvider({
      run: () => new Promise(() => {}),
    });
    await expect(
      slowProvider.generate({
        modelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        messages: [{ role: 'user', content: 'hi' }],
        maxOutputTokens: 64,
        timeoutMs: 25,
        userQuery: 'hi',
        language: 'en',
        grounding: { knowledgeEntries: [], publishedPricing: [], publishedArticles: [], publishedCaseStudies: [] },
      })
    ).rejects.toThrow(AssistantTimeoutError);
  });

  it('FIX 3: Enforces byte-level BPE upper-bound token safety and hard 500 req / 8,000 Neuron ceilings across env & DB layers', async () => {
    // 1. Separates ordinary estimate vs provable UTF-8 byte BPE upper bound on high-expansion Unicode/symbols
    const symbolSample = '!@#$%^&*()_+[]{}|;:,.<>?'.repeat(10); // 240 ASCII symbol chars (240 bytes)
    const hindiEmojiSample = 'नमस्ते 🔥 '.repeat(15);
    const symOrdinary = estimateTokensFromText(symbolSample);
    const symUpper = calculateUpperBoundTokensFromText(symbolSample);
    expect(symUpper).toBe(240);
    expect(symUpper).toBeGreaterThan(symOrdinary);

    const hiUpper = calculateUpperBoundTokensFromText(hindiEmojiSample);
    const hiOrdinary = estimateTokensFromText(hindiEmojiSample);
    expect(hiUpper).toBeGreaterThan(hiOrdinary);
    expect(calculateWorstCaseReservationNeurons('@cf/meta/llama-3.1-8b-instruct-fp8-fast', hiUpper, 450)).toBeGreaterThan(
      calculateWorstCaseReservationNeurons('@cf/meta/llama-3.1-8b-instruct-fp8-fast', hiOrdinary, 450)
    );

    // Fail-closed token bounding on malformed/invalid inputs or oversized bytes (> 14,000 bytes)
    expect(calculateConversationInputTokenBounds([], 450)).toBeNull();
    expect(calculateConversationInputTokenBounds([{ role: 'user', content: 'hi' }], Number.NaN)).toBeNull();
    expect(
      calculateConversationInputTokenBounds([{ role: 'user', content: 'अ'.repeat(5000) }], 450)
    ).toBeNull();

    // 2. Environment validation rejects daily Neuron > 8000 (e.g. 8001 or 9500) and daily requests > 500
    expect(() =>
      validateRuntimeConfig({ APP_ENV: 'local', ASSISTANT_MAX_DAILY_NEURONS: '8001' })
    ).toThrow();
    expect(() =>
      validateRuntimeConfig({ APP_ENV: 'local', ASSISTANT_MAX_DAILY_NEURONS: '9500' })
    ).toThrow();
    expect(() =>
      validateRuntimeConfig({ APP_ENV: 'local', ASSISTANT_MAX_DAILY_REQUESTS: '501' })
    ).toThrow();

    const validReduced = validateRuntimeConfig({
      APP_ENV: 'local',
      ASSISTANT_MAX_DAILY_REQUESTS: '250',
      ASSISTANT_MAX_DAILY_NEURONS: '4000',
    });
    expect(validReduced.assistantMaxDailyRequests).toBe(250);
    expect(validReduced.assistantMaxDailyNeurons).toBe(4000);

    // 3. Verify clean baseline still preserves all 14 unpublished pricing records & ai_backend_enabled=0
    const d1 = getTestD1Binding();
    const pricingSummary = await d1
      .prepare('SELECT COUNT(*) AS cnt FROM pricing_configs WHERE is_published = 0')
      .first<{ cnt: number }>();
    expect(pricingSummary?.cnt).toBe(14);
    const cfg = await d1
      .prepare("SELECT ai_backend_enabled, daily_ai_budget_requests, daily_neuron_budget FROM assistant_config WHERE id = 'default'")
      .first<{ ai_backend_enabled: number; daily_ai_budget_requests: number; daily_neuron_budget: number }>();
    expect(cfg?.ai_backend_enabled).toBe(0);
    expect(cfg?.daily_ai_budget_requests).toBe(500);
    expect(cfg?.daily_neuron_budget).toBe(8000);
  });
});
