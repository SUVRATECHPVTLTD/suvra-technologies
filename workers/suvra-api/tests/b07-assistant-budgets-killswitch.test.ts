import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createDatabaseClient } from '../src/db/client';
import { runBoundedRetentionCleanup } from '../src/db/repositories';
import { createAssistantConfigRepository } from '../src/db/repositories/assistantConfigRepository';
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
    ASSISTANT_MAX_SESSION_REQUESTS: '10',
    ASSISTANT_SESSION_WINDOW_SECONDS: '600',
    ASSISTANT_REQUEST_TIMEOUT_MS: '12000',
    ASSISTANT_MAX_INPUT_CHARS: '500',
    ASSISTANT_MAX_OUTPUT_TOKENS: '450',
    ASSISTANT_MAX_CONTEXT_TURNS: '4',
    ENFORCE_TURNSTILE: 'false',
    ENABLE_DEV_TURNSTILE_BYPASS: 'true',
    ENFORCE_ZERO_TRUST: 'false',
    DEV_AUTH_BYPASS: 'false',
    ADMIN_OWNER_EMAILS: 'owner@suvratechnologies.in',
    IP_HASH_SALT: 'b07-budget-test-salt-value-12345',
    DB: d1,
    ...overrides,
  };
}

async function configureAssistantForBudgetTest(
  d1: D1Database,
  patch: {
    aiBackendEnabled?: boolean;
    dailyAiBudgetRequests?: number;
    dailyNeuronBudget?: number;
    maxSessionAiRequests?: number;
    requestTimeoutMs?: number;
  }
) {
  const db = createDatabaseClient(d1);
  const repo = createAssistantConfigRepository(db, d1);
  const current = await repo.getForAdmin();
  expect(current).toBeTruthy();

  const updated = await repo.updateConfig({
    rawInput: {
      expectedVersion: current!.version,
      enabled: true,
      aiBackendEnabled: patch.aiBackendEnabled ?? true,
      activeModelId: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      maxInputChars: 500,
      maxOutputTokens: 450,
      maxContextTurns: 4,
      maxSessionAiRequests: patch.maxSessionAiRequests ?? 10,
      sessionWindowSeconds: 600,
      dailyAiBudgetRequests: patch.dailyAiBudgetRequests ?? 500,
      dailyNeuronBudget: patch.dailyNeuronBudget ?? 8000,
      requestTimeoutMs: patch.requestTimeoutMs ?? 12000,
      welcomeMessage: current!.welcomeMessage,
      fallbackMessage: current!.fallbackMessage,
    },
    actor: {
      requestId: 'req-b07-budget-setup',
      email: 'owner@suvratechnologies.in',
      role: 'owner',
    },
  });
  expect(updated.ok).toBe(true);
}

describe('Suvra API Worker — B07 Atomic Budgets, Session Caps, Timeouts & Kill Switch', () => {
  beforeEach(async () => {
    await resetAndMigrateTestD1({ seed: true });
  });

  it('1. Atomically enforces daily AI request cap across concurrent parallel calls without overshoot', async () => {
    const d1 = getTestD1Binding();
    await configureAssistantForBudgetTest(d1, { dailyAiBudgetRequests: 2, dailyNeuronBudget: 8000 });
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = createLocalEnv(d1);

    const calls = Array.from({ length: 5 }, (_, idx) =>
      app.fetch(
        new Request('http://localhost:8787/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
          body: JSON.stringify({
            message: `Recommend an architecture roadmap for multi-tenant phase ${idx}`,
            conversationId: `conv-conc-${idx}`,
            currentPage: '/services',
            limitedConversationContext: [],
          }),
        }),
        env
      )
    );

    const responses = await Promise.all(calls);
    const statuses = responses.map((r) => r.status);

    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);

    const row = await d1
      .prepare('SELECT ai_request_count, quota_rejected_count FROM assistant_usage_logs')
      .first<{ ai_request_count: number; quota_rejected_count: number }>();
    expect(row?.ai_request_count).toBe(2);
    expect(row?.quota_rejected_count).toBe(3);
  });

  it('2. Enforces daily Neuron ceiling strictly before invocation', async () => {
    const d1 = getTestD1Binding();
    // Worst-case reservation for grounded system prompt + 450 output tokens on 8B FP8 fast is ~26 Neurons
    await configureAssistantForBudgetTest(d1, { dailyNeuronBudget: 40, dailyAiBudgetRequests: 500 });
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = createLocalEnv(d1);

    const sendAdvisory = (convId: string) =>
      app.fetch(
        new Request('http://localhost:8787/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
          body: JSON.stringify({
            message: 'Recommend a detailed phased roadmap for CRM, automation, and cloud APIs.',
            conversationId: convId,
            currentPage: '/process',
            limitedConversationContext: [],
          }),
        }),
        env
      );

    const r1 = await sendAdvisory('conv-neuron-1');
    expect(r1.status).toBe(200);

    // Lower daily ceiling below existing + next worst-case reservation (~26 Neurons)
    await configureAssistantForBudgetTest(d1, { dailyNeuronBudget: 25, dailyAiBudgetRequests: 500 });
    const r2 = await sendAdvisory('conv-neuron-2');
    expect(r2.status).toBe(429);
    const r2Json = (await r2.json()) as { error: { code: string } };
    expect(r2Json.error.code).toBe('AI_QUOTA_EXHAUSTED');
  });

  it('3. Enforces per-session sliding window request cap cleanly without draining daily budget', async () => {
    const d1 = getTestD1Binding();
    await configureAssistantForBudgetTest(d1, { maxSessionAiRequests: 2, dailyAiBudgetRequests: 50 });
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = createLocalEnv(d1);

    const sendForSession = (i: number) =>
      app.fetch(
        new Request('http://localhost:8787/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
          body: JSON.stringify({
            message: `Recommend architecture phase step ${i} for a custom portal`,
            conversationId: 'conv-same-session-99',
            currentPage: '/services',
            limitedConversationContext: [],
          }),
        }),
        env
      );

    expect((await sendForSession(1)).status).toBe(200);
    expect((await sendForSession(2)).status).toBe(200);
    const blocked = await sendForSession(3);
    expect(blocked.status).toBe(429);

    const usage = await d1
      .prepare('SELECT ai_request_count, quota_rejected_count FROM assistant_usage_logs')
      .first<{ ai_request_count: number; quota_rejected_count: number }>();
    // Daily AI count must remain 2 (the 3rd call was rolled back after session rejection)
    expect(usage?.ai_request_count).toBe(2);
    expect(usage?.quota_rejected_count).toBe(1);
  });

  it('4. Retains conservative Neuron deduction on timeout/error and settles graceful FAQ fallback', async () => {
    const d1 = getTestD1Binding();
    await configureAssistantForBudgetTest(d1, { requestTimeoutMs: 1000 });
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = createLocalEnv(d1);

    const timeoutRes = await app.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Connecting-IP': '198.51.100.11',
          'X-Suvra-Test-Assistant-Mode': 'timeout',
        },
        body: JSON.stringify({
          message: 'Recommend a multi-phase cloud architecture strategy for enterprise logistics.',
          conversationId: 'conv-timeout-01',
          currentPage: '/services/cloud-devops',
          limitedConversationContext: [],
        }),
      }),
      env
    );
    expect(timeoutRes.status).toBe(200);
    const timeoutJson = (await timeoutRes.json()) as {
      data: { mode: string; availability: string; errorCode: string };
    };
    expect(timeoutJson.data.mode).toBe('fallback');
    expect(timeoutJson.data.availability).toBe('faq_only');
    expect(timeoutJson.data.errorCode).toBe('AI_TIMEOUT');

    const errorRes = await app.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'CF-Connecting-IP': '198.51.100.12',
          'X-Suvra-Test-Assistant-Mode': 'error',
        },
        body: JSON.stringify({
          message: 'Compare API architectures and propose an integration roadmap.',
          conversationId: 'conv-error-01',
          currentPage: '/services',
          limitedConversationContext: [],
        }),
      }),
      env
    );
    expect(errorRes.status).toBe(200);
    const errJson = (await errorRes.json()) as { data: { mode: string; errorCode: string } };
    expect(errJson.data.mode).toBe('fallback');
    expect(errJson.data.errorCode).toBe('SYNTHETIC_ERROR');

    const usage = await d1
      .prepare('SELECT ai_timeout_count, ai_failure_count, neurons_estimated FROM assistant_usage_logs')
      .first<{ ai_timeout_count: number; ai_failure_count: number; neurons_estimated: number }>();
    expect(usage?.ai_timeout_count).toBe(1);
    expect(usage?.ai_failure_count).toBe(1);
    expect((usage?.neurons_estimated ?? 0) > 0).toBe(true);

    // Run retention cleanup far in the future to confirm session & reservation cleanup works
    const cleanup = await runBoundedRetentionCleanup(createDatabaseClient(d1), {
      nowIso: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    });
    expect(cleanup.eligibleOrPurged.assistantSessionWindows).toBeGreaterThanOrEqual(2);
    expect(cleanup.eligibleOrPurged.assistantBudgetReservations).toBeGreaterThanOrEqual(2);
  });

  it('5. Kill switch (ai_backend_enabled = 0) immediately halts AI execution and degrades gracefully to FAQ mode', async () => {
    const d1 = getTestD1Binding();
    await configureAssistantForBudgetTest(d1, { aiBackendEnabled: false });
    const app = createApp({ logSink: () => {}, allowTestAdaptersForTesting: true });
    const env = createLocalEnv(d1);

    const res = await app.fetch(
      new Request('http://localhost:8787/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
        body: JSON.stringify({
          message: 'Recommend a multi-phase architecture strategy for our platform.',
          conversationId: 'conv-kill-01',
          currentPage: '/services',
          limitedConversationContext: [],
        }),
      }),
      env
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { mode: string; availability: string };
    };
    expect(json.data.mode).toBe('faq');
    expect(json.data.availability).toBe('faq_only');

    const usage = await d1
      .prepare('SELECT ai_request_count, faq_intercept_count FROM assistant_usage_logs')
      .first<{ ai_request_count: number; faq_intercept_count: number }>();
    expect(usage?.ai_request_count).toBe(0);
    expect(usage?.faq_intercept_count).toBe(1);
  });
});
