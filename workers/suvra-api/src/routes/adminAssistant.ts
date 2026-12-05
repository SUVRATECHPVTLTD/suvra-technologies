import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { VERIFIED_WORKERS_AI_MODELS } from '../db/constants';
import { createAssistantConfigRepository } from '../db/repositories/assistantConfigRepository';
import { createAssistantUsageRepository } from '../db/repositories/assistantUsageRepository';
import { WORKERS_AI_MODEL_CATALOG } from '../lib/assistant/models';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { SafeTextField } from '../lib/cms/contentValidation';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import { buildAuditActorContext, requireD1, throwForWorkflowFailure } from './helpers';

export interface AdminAssistantRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const UpdateAssistantConfigBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    enabled: z.boolean(),
    aiBackendEnabled: z.boolean(),
    activeModelId: z.enum(VERIFIED_WORKERS_AI_MODELS),
    maxInputChars: z.number().int().min(100).max(2000),
    maxOutputTokens: z.number().int().min(64).max(1000),
    maxContextTurns: z.number().int().min(0).max(8),
    maxSessionAiRequests: z.number().int().min(1).max(50),
    sessionWindowSeconds: z.number().int().min(60).max(3600),
    dailyAiBudgetRequests: z.number().int().min(0).max(10_000),
    dailyNeuronBudget: z.number().int().min(0).max(10_000),
    maxConcurrentAi: z.number().int().min(1).max(20).optional(),
    requestTimeoutMs: z.number().int().min(1_000).max(15_000),
    welcomeMessage: SafeTextField('Welcome message', 10, 1000),
    fallbackMessage: SafeTextField('Fallback message', 10, 1000),
  })
  .strict();

const KillSwitchBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    aiBackendEnabled: z.boolean(),
    reason: SafeTextField('Kill-switch reason', 3, 240).optional(),
  })
  .strict();

export function createAdminAssistantRoutes(deps: AdminAssistantRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/assistant', rateLimit, auth);
  routes.use('/admin/assistant/*', rateLimit, auth);

  routes.get(
    '/admin/assistant',
    requirePermission('assistant:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const db = createDatabaseClient(d1);
      const configRepo = createAssistantConfigRepository(db, d1);
      const usageRepo = createAssistantUsageRepository(db);
      const dayBucket = new Date().toISOString().slice(0, 10);

      const [configRow, todayUsage, circuitBreaker] = await Promise.all([
        configRepo.getForAdmin(),
        usageRepo.getByDayBucket(dayBucket),
        usageRepo.getCircuitBreaker(),
      ]);

      if (!configRow) {
        return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Assistant configuration is not seeded.');
      }

      const runtimeConfig = c.get('runtimeConfig');
      const hasAiBinding = Boolean(c.env?.AI && typeof c.env.AI.run === 'function');

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            config: configRow,
            todayUsage: todayUsage ?? {
              dayBucket,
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
              updatedAt: new Date().toISOString(),
            },
            circuitBreaker: circuitBreaker ?? {
              id: 'default',
              state: 'closed',
              consecutiveFailures: 0,
              lastFailureCode: null,
              lastFailureAt: null,
              openedAt: null,
              openedUntil: null,
              halfOpenProbeRequestId: null,
              overshootTrippedCount: 0,
              updatedAt: new Date().toISOString(),
            },
            runtimeGate: {
              enableAssistantAi: runtimeConfig.enableAssistantAi,
              assistantProviderMode: runtimeConfig.assistantProviderMode,
              hasAiBinding,
              hardCaps: {
                maxDailyRequests: runtimeConfig.assistantMaxDailyRequests,
                maxDailyNeurons: runtimeConfig.assistantMaxDailyNeurons,
                maxConcurrentAi: runtimeConfig.assistantMaxConcurrentAi,
                maxSessionRequests: runtimeConfig.assistantMaxSessionRequests,
                sessionWindowSeconds: runtimeConfig.assistantSessionWindowSeconds,
                requestTimeoutMs: runtimeConfig.assistantRequestTimeoutMs,
                maxInputChars: runtimeConfig.assistantMaxInputChars,
                maxOutputTokens: runtimeConfig.assistantMaxOutputTokens,
                maxContextTurns: runtimeConfig.assistantMaxContextTurns,
              },
            },
            models: Object.values(WORKERS_AI_MODEL_CATALOG),
          },
        },
        200
      );
    }
  );

  routes.patch(
    '/admin/assistant',
    requirePermission('assistant:manage', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const runtimeConfig = c.get('runtimeConfig');
      const body = await parseSecureJsonBody(c, UpdateAssistantConfigBodySchema, {
        maxDepth: 3,
        maxKeys: 25,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      if (body.dailyNeuronBudget > runtimeConfig.assistantMaxDailyNeurons) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `dailyNeuronBudget cannot exceed configured environment ceiling (${runtimeConfig.assistantMaxDailyNeurons}).`,
          {
            dailyNeuronBudget: [
              `Must be <= ${runtimeConfig.assistantMaxDailyNeurons} Neurons/day.`,
            ],
          }
        );
      }

      if (body.dailyAiBudgetRequests > runtimeConfig.assistantMaxDailyRequests) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `dailyAiBudgetRequests cannot exceed configured environment ceiling (${runtimeConfig.assistantMaxDailyRequests}).`,
          {
            dailyAiBudgetRequests: [
              `Must be <= ${runtimeConfig.assistantMaxDailyRequests} requests/day.`,
            ],
          }
        );
      }

      if (
        body.maxConcurrentAi !== undefined &&
        body.maxConcurrentAi > runtimeConfig.assistantMaxConcurrentAi
      ) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `maxConcurrentAi cannot exceed configured environment ceiling (${runtimeConfig.assistantMaxConcurrentAi}).`,
          {
            maxConcurrentAi: [
              `Must be <= ${runtimeConfig.assistantMaxConcurrentAi} concurrent AI requests.`,
            ],
          }
        );
      }

      const repo = createAssistantConfigRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.updateConfig({
        rawInput: body,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/assistant/kill-switch',
    requirePermission('assistant:manage', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const body = await parseSecureJsonBody(c, KillSwitchBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAssistantConfigRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.toggleKillSwitch({
        aiBackendEnabled: body.aiBackendEnabled,
        expectedVersion: body.expectedVersion,
        ...(body.reason ? { reason: body.reason } : {}),
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.get(
    '/admin/assistant/usage',
    requirePermission('assistant:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const rawDays = c.req.query('days');
      const days =
        rawDays && /^\d+$/.test(rawDays)
          ? Math.min(Math.max(1, Number.parseInt(rawDays, 10)), 90)
          : 30;

      const db = createDatabaseClient(d1);
      const usageRepo = createAssistantUsageRepository(db);
      const dailyLogs = await usageRepo.listRecentBounded(days);

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            days,
            dailyLogs,
            modelCatalog: Object.values(WORKERS_AI_MODEL_CATALOG),
          },
        },
        200
      );
    }
  );

  routes.all('/admin/assistant', (c) => {
    c.header('Allow', 'GET, HEAD, PATCH, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/assistant.');
  });

  routes.all('/admin/assistant/kill-switch', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/assistant/kill-switch.'
    );
  });

  routes.all('/admin/assistant/usage', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/assistant/usage.'
    );
  });

  return routes;
}
