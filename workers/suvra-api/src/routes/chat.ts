import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
  DEFAULT_WORKERS_AI_MODEL,
} from '../db/constants';
import { createDatabaseClient } from '../db/client';
import { createAiKnowledgeRepository } from '../db/repositories/aiKnowledgeRepository';
import { createAssistantConfigRepository } from '../db/repositories/assistantConfigRepository';
import { createAssistantUsageRepository } from '../db/repositories/assistantUsageRepository';
import { createCmsArticlesRepository } from '../db/repositories/cmsArticlesRepository';
import { createCmsCaseStudiesRepository } from '../db/repositories/cmsCaseStudiesRepository';
import { createPricingRepository } from '../db/repositories/pricingRepository';
import {
  ANONYMOUS_CHAT_COOKIE_NAME,
  D1AssistantBudgetService,
  deriveSessionKeyHash,
  extractCookieValue,
  issueAnonymousSessionCookieToken,
  verifyAnonymousSessionCookieToken,
} from '../lib/assistant/budgetService';
import {
  buildDeterministicFallbackResponse,
  routeDeterministicFaq,
} from '../lib/assistant/faqRouter';
import {
  detectVisitorLanguage,
  getLocalizedInjectionDeflection,
  getLocalizedSensitiveDataDeflection,
} from '../lib/assistant/language';
import {
  calculateConversationInputTokenBounds,
  calculateNeuronsStrict,
  resolveModelSpecStrict,
} from '../lib/assistant/models';
import {
  AssistantProviderError,
  AssistantTimeoutError,
  resolveAssistantProvider,
  type AssistantProvider,
} from '../lib/assistant/providerAdapter';
import {
  buildApprovedActions,
  buildGroundedSystemPrompt,
  detectPromptInjectionAttempt,
  detectSensitiveDataDisclosure,
  sanitizeAssistantOutput,
  type GroundedKnowledgeBundle,
} from '../lib/assistant/safety';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import { recordSecurityAuditEvent, type SecurityAuditSink } from '../lib/security/audit';
import {
  extractClientIp,
  RATE_LIMIT_POLICIES,
  type RateLimiterAdapter,
} from '../lib/security/rateLimit';
import type { TurnstileVerifier } from '../lib/security/turnstile';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import type {
  AppContextEnv,
  AssistantExecutionProvenance,
  AssistantLanguage,
} from '../types/api';

export interface ChatRoutesDeps {
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  turnstileVerifier: TurnstileVerifier;
  auditSink?: SecurityAuditSink;
  assistantProvider?: AssistantProvider;
}

const ChatContextTurnSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(600),
  })
  .strict();

const ChatRequestSchema = z
  .object({
    message: z.string().trim().min(1, 'Message is required.').max(2000),
    conversationId: z
      .string()
      .trim()
      .min(4)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]{4,64}$/, 'Invalid conversation identifier.'),
    language: z.enum(['en', 'hi', 'hinglish']).optional(),
    currentPage: z
      .string()
      .trim()
      .max(160)
      .regex(/^\/[a-zA-Z0-9/_-]*$/, 'Invalid currentPage path.')
      .default('/'),
    limitedConversationContext: z.array(ChatContextTurnSchema).max(8).default([]),
    turnstileToken: z.string().trim().max(2048).optional(),
  })
  .strict();

function buildBoundedProviderMessages(params: {
  systemPrompt: string;
  boundedContext: Array<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
  maxOutputTokens: number;
  modelId: string;
}): {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  ordinaryTokens: number;
  upperBoundTokens: number;
  totalBytes: number;
} | null {
  let context = [...params.boundedContext];

  while (true) {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: params.systemPrompt },
      ...context.map((t) => ({ role: t.role, content: t.content })),
      {
        role: 'user',
        content: `<untrusted_visitor_input>\n${params.userMessage}\n</untrusted_visitor_input>`,
      },
    ];
    const bounds = calculateConversationInputTokenBounds(
      messages,
      params.maxOutputTokens,
      params.modelId
    );
    if (bounds) {
      return { messages, ...bounds };
    }
    if (context.length === 0) {
      return null;
    }
    context = context.slice(1);
  }
}

export function createChatRoutes(deps: ChatRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.chat,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/chat', rateLimit);

  routes.post('/chat', async (c) => {
    const config = c.get('runtimeConfig');
    const requestId = c.get('requestId');
    const auditSink = c.get('requestAuditSink') ?? deps.auditSink;

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Assistant knowledge database is not available in this environment.'
      );
    }

    const body = await parseSecureJsonBody(c, ChatRequestSchema, {
      maxDepth: 5,
      maxKeys: 32,
      ...(auditSink ? { auditSink } : {}),
    });

    const d1 = c.env.DB;
    const db = createDatabaseClient(d1);
    const configRepo = createAssistantConfigRepository(db, d1);
    const usageRepo = createAssistantUsageRepository(db);
    const aiKnowledgeRepo = createAiKnowledgeRepository(db, d1);
    const pricingRepo = createPricingRepository(db, d1);
    const articlesRepo = createCmsArticlesRepository(db, d1);
    const caseStudiesRepo = createCmsCaseStudiesRepository(db, d1);

    const configRow = await configRepo.getForAdmin();
    if (!configRow || configRow.enabled !== 1) {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Suvra AI Assistant is currently disabled.'
      );
    }

    const effectiveMaxInputChars = Math.min(configRow.maxInputChars, config.assistantMaxInputChars);
    if (body.message.length > effectiveMaxInputChars) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        `Message exceeds maximum allowed length of ${effectiveMaxInputChars} characters.`,
        {
          message: [`Message must be at most ${effectiveMaxInputChars} characters.`],
        }
      );
    }

    // Turnstile anti-abuse validation (always active unless APP_ENV=local & explicit bypass enabled)
    const remoteIp = extractClientIp(c.req.raw.headers);
    const ipHash = c.get('clientIpHash') ?? null;
    const turnstileToken = c.req.header('CF-Turnstile-Response') ?? body.turnstileToken;
    const turnstileResult = await deps.turnstileVerifier.verify(
      {
        token: turnstileToken,
        expectedAction: 'assistant_chat',
        remoteIp,
        idempotencyKey: requestId,
      },
      config
    );

    if (turnstileResult.mode === 'cloudflare_siteverify') {
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventType: 'TURNSTILE_VERIFIED',
        targetCategory: 'route',
        target: '/api/chat',
        outcome: 'allow',
        ...(ipHash ? { ipHash } : {}),
        metadata: { action: 'assistant_chat' },
      });
    }

    const nowIso = new Date().toISOString();
    const dayBucket = nowIso.slice(0, 10);
    const detectedLanguage: AssistantLanguage = detectVisitorLanguage(
      body.message,
      body.language
    );

    const effectiveMaxContextTurns = Math.min(
      configRow.maxContextTurns,
      config.assistantMaxContextTurns
    );
    const boundedContext =
      effectiveMaxContextTurns > 0
        ? body.limitedConversationContext.slice(-effectiveMaxContextTurns)
        : [];

    const sessionCookieSecret = config.ipHashSalt ?? 'local-dev-ephemeral-salt';
    const rawCookieSid = extractCookieValue(c.req.header('Cookie'), ANONYMOUS_CHAT_COOKIE_NAME);
    const verifiedCookieSid = await verifyAnonymousSessionCookieToken(
      rawCookieSid,
      sessionCookieSecret
    );
    const setAnonCookieIfNeeded = async () => {
      if (verifiedCookieSid) return;
      const issued = await issueAnonymousSessionCookieToken(sessionCookieSecret);
      const isHttps = config.appEnv !== 'local' || c.req.url.startsWith('https://');
      const sameSite = isHttps ? 'SameSite=None' : 'SameSite=Lax';
      const flags = `${isHttps ? '; Secure' : ''}; HttpOnly; ${sameSite}; Path=/api/chat; Max-Age=86400`;
      c.header('Set-Cookie', `${ANONYMOUS_CHAT_COOKIE_NAME}=${issued}${flags}`);
    };

    const provider = resolveAssistantProvider({
      config,
      env: c.env,
      ...(deps.assistantProvider ? { overrideProvider: deps.assistantProvider } : {}),
    });

    const aiActive =
      config.enableAssistantAi &&
      configRow.aiBackendEnabled === 1 &&
      provider !== null;

    // Step 1: Pre-provider sensitive-data disclosure guard (zero transcript storage or echoing)
    const sensitiveCheck = detectSensitiveDataDisclosure(body.message, boundedContext);
    if (sensitiveCheck.blocked) {
      await usageRepo.incrementAtomicCounters(
        { dayBucket, sensitiveDataBlockedDelta: 1 },
        nowIso
      );
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_SENSITIVE_DATA_BLOCKED',
        targetCategory: 'assistant_session',
        target: 'chat',
        outcome: 'deny',
        reasonCode: sensitiveCheck.reasonCode ?? 'SENSITIVE_DATA_DISCLOSURE_BLOCKED',
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          category: sensitiveCheck.category,
          language: detectedLanguage,
          page: body.currentPage,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: getLocalizedSensitiveDataDeflection(detectedLanguage),
            mode: 'fallback',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: buildApprovedActions({
              language: detectedLanguage,
              internalRoute: '/start-a-project',
            }),
            availability: aiActive ? 'ai_available' : 'faq_only',
            errorCode: sensitiveCheck.reasonCode ?? 'SENSITIVE_DATA_DISCLOSURE_BLOCKED',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    // Step 2: Prompt injection & secret/draft probing defense (zero prompt text persisted)
    const injectionCheck = detectPromptInjectionAttempt(body.message, boundedContext);
    if (injectionCheck.blocked) {
      await usageRepo.incrementAtomicCounters(
        { dayBucket, promptInjectionBlockedDelta: 1 },
        nowIso
      );
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_PROMPT_INJECTION_BLOCKED',
        targetCategory: 'assistant_session',
        target: 'chat',
        outcome: 'deny',
        reasonCode: injectionCheck.reasonCode ?? 'PROMPT_INJECTION_BLOCKED',
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          category: injectionCheck.category,
          language: detectedLanguage,
          page: body.currentPage,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: getLocalizedInjectionDeflection(detectedLanguage),
            mode: 'fallback',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: buildApprovedActions({
              language: detectedLanguage,
              internalRoute: '/start-a-project',
            }),
            availability: aiActive ? 'ai_available' : 'faq_only',
            errorCode: injectionCheck.reasonCode ?? 'SAFETY_POLICY_DEFLECTION',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    // Load strictly published, approved & authorized grounding sources (respecting CMS publication flag)
    const [knowledgeEntries, publishedPricing, publishedArticles, publishedCaseStudies] =
      await Promise.all([
        aiKnowledgeRepo.listPublishedForGrounding({
          limit: 60,
          enablePublicCmsApi: config.enablePublicCmsApi,
          nowIso,
        }),
        config.enablePricingPublication ? pricingRepo.listPublicPublished() : Promise.resolve([]),
        config.enablePublicCmsApi
          ? articlesRepo.listPublicPublished({ limit: 8, nowIso })
          : Promise.resolve({ items: [] }),
        config.enablePublicCmsApi
          ? caseStudiesRepo.listPublicPublished({ limit: 8, nowIso })
          : Promise.resolve({ items: [] }),
      ]);

    const groundingBundle: GroundedKnowledgeBundle = {
      knowledgeEntries,
      publishedPricing,
      publishedArticles: publishedArticles.items,
      publishedCaseStudies: publishedCaseStudies.items,
    };

    // Step 3: Deterministic FAQ-first interception (0 Neurons)
    const faqMatch = routeDeterministicFaq({
      message: body.message,
      language: detectedLanguage,
      currentPage: body.currentPage,
      knowledgeEntries,
      publishedPricing,
    });

    if (faqMatch) {
      await usageRepo.incrementAtomicCounters({ dayBucket, faqInterceptDelta: 1 }, nowIso);
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_CHAT_FAQ_SERVED',
        targetCategory: 'assistant_usage',
        target: 'chat',
        outcome: 'allow',
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          intentKey: faqMatch.intentKey,
          language: detectedLanguage,
          page: body.currentPage,
          neuronsEstimated: 0,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: faqMatch.message,
            mode: 'faq',
            executionProvenance: 'server_faq' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: faqMatch.suggestedActions,
            availability: aiActive ? 'ai_available' : 'faq_only',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    // Step 4: Kill-switch / disabled AI gate -> graceful grounded FAQ fallback (0 Neurons)
    if (!aiActive) {
      const fallback = buildDeterministicFallbackResponse({
        message: body.message,
        language: detectedLanguage,
        currentPage: body.currentPage,
        knowledgeEntries,
        publishedPricing,
        defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
      });

      await usageRepo.incrementAtomicCounters({ dayBucket, faqInterceptDelta: 1 }, nowIso);
      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_CHAT_FALLBACK',
        targetCategory: 'assistant_usage',
        target: 'chat',
        outcome: 'allow',
        reasonCode: 'AI_BACKEND_DISABLED_OR_KILL_SWITCHED',
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          language: detectedLanguage,
          page: body.currentPage,
          neuronsEstimated: 0,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: fallback.message,
            mode: 'faq',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: fallback.suggestedActions,
            availability: 'faq_only',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    // Step 5: Strict model validation & bounded prompt construction before reserving budget
    const activeModelId = configRow.activeModelId || config.assistantAiModel || DEFAULT_WORKERS_AI_MODEL;
    if (!resolveModelSpecStrict(activeModelId)) {
      const fallback = buildDeterministicFallbackResponse({
        message: body.message,
        language: detectedLanguage,
        currentPage: body.currentPage,
        knowledgeEntries,
        publishedPricing,
        defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
      });

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_UNKNOWN_MODEL_BLOCKED',
        targetCategory: 'assistant_config',
        target: 'chat',
        outcome: 'deny',
        reasonCode: 'UNKNOWN_MODEL_ID',
        ...(ipHash ? { ipHash } : {}),
        metadata: { language: detectedLanguage, modelId: activeModelId },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: fallback.message,
            mode: 'fallback',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: fallback.suggestedActions,
            availability: 'faq_only',
            errorCode: 'UNKNOWN_MODEL_BLOCKED',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    const systemPrompt = buildGroundedSystemPrompt({
      language: detectedLanguage,
      currentPage: body.currentPage,
      bundle: groundingBundle,
      userQuery: body.message,
    });

    const effectiveMaxOutputTokens = Math.min(
      configRow.maxOutputTokens,
      config.assistantMaxOutputTokens
    );
    const effectiveTimeoutMs = Math.min(
      configRow.requestTimeoutMs,
      config.assistantRequestTimeoutMs
    );

    const boundedPrompt = buildBoundedProviderMessages({
      systemPrompt,
      boundedContext,
      userMessage: body.message,
      maxOutputTokens: effectiveMaxOutputTokens,
      modelId: activeModelId,
    });

    if (!boundedPrompt) {
      const fallback = buildDeterministicFallbackResponse({
        message: body.message,
        language: detectedLanguage,
        currentPage: body.currentPage,
        knowledgeEntries,
        publishedPricing,
        defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
      });

      await usageRepo.incrementAtomicCounters({ dayBucket, faqInterceptDelta: 1 }, nowIso);
      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: fallback.message,
            mode: 'fallback',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: fallback.suggestedActions,
            availability: 'faq_only',
            errorCode: 'PROMPT_BUDGET_EXCEEDED',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    const sessionKeyHash = await deriveSessionKeyHash({
      ipHash,
      verifiedCookieSid,
      ipHashSalt: sessionCookieSecret,
    });

    const budgetService = new D1AssistantBudgetService(d1, db);
    const reservation = await budgetService.reserveBudgetAndSession({
      requestId,
      configRow,
      providerMode: provider.mode,
      modelId: activeModelId,
      estimatedInputTokens: boundedPrompt.ordinaryTokens,
      upperBoundInputTokens: boundedPrompt.upperBoundTokens,
      maxOutputTokens: effectiveMaxOutputTokens,
      sessionKeyHash,
      maxDailyRequestsCap: config.assistantMaxDailyRequests,
      maxDailyNeuronsCap: config.assistantMaxDailyNeurons,
      maxConcurrentAiCap: config.assistantMaxConcurrentAi,
      maxSessionRequestsCap: config.assistantMaxSessionRequests,
      sessionWindowSecondsCap: config.assistantSessionWindowSeconds,
      nowIso,
    });

    if (!reservation.allowed) {
      if (
        reservation.reason === 'KILL_SWITCH_ACTIVE' ||
        reservation.reason === 'CONFIG_VERSION_CONFLICT' ||
        reservation.reason === 'CIRCUIT_BREAKER_OPEN' ||
        reservation.reason === 'UNKNOWN_MODEL'
      ) {
        const fallback = buildDeterministicFallbackResponse({
          message: body.message,
          language: detectedLanguage,
          currentPage: body.currentPage,
          knowledgeEntries,
          publishedPricing,
          defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
        });
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_CHAT_FALLBACK',
          targetCategory:
            reservation.reason === 'CIRCUIT_BREAKER_OPEN'
              ? 'assistant_circuit_breaker'
              : 'assistant_config',
          target: 'chat',
          outcome: 'allow',
          reasonCode: reservation.reason,
          ...(ipHash ? { ipHash } : {}),
          metadata: { language: detectedLanguage },
        });
        await setAnonCookieIfNeeded();
        c.header('Cache-Control', 'no-store');
        return c.json(
          {
            success: true,
            data: {
              message: fallback.message,
              mode: 'faq',
              executionProvenance: 'fallback' as AssistantExecutionProvenance,
              requestId,
              suggestedActions: fallback.suggestedActions,
              availability: 'faq_only',
              language: detectedLanguage,
            },
          },
          200
        );
      }

      if (reservation.reason === 'CONCURRENCY_LIMIT_EXCEEDED') {
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_CONCURRENCY_LIMITED',
          targetCategory: 'assistant_usage',
          target: 'chat',
          outcome: 'deny',
          reasonCode: reservation.reason,
          ...(ipHash ? { ipHash } : {}),
          metadata: {
            language: detectedLanguage,
            page: body.currentPage,
          },
        });

        await setAnonCookieIfNeeded();
        c.header('Cache-Control', 'no-store');
        c.header('Retry-After', '5');
        return jsonErrorResponse(
          c,
          429,
          'RATE_LIMITED',
          'Assistant is currently handling peak demand. Please retry shortly or use Quick Answers.',
          {
            availability: ['ai_available'],
            reason: [reservation.reason],
          }
        );
      }

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_QUOTA_EXHAUSTED',
        targetCategory: 'assistant_usage',
        target: 'chat',
        outcome: 'deny',
        reasonCode: reservation.reason,
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          language: detectedLanguage,
          page: body.currentPage,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      c.header('Retry-After', String(configRow.sessionWindowSeconds));
      return jsonErrorResponse(
        c,
        429,
        'AI_QUOTA_EXHAUSTED',
        'Live AI request quota has been reached. Automated FAQ guidance remains available.',
        {
          availability: ['quota_exhausted'],
          reason: [reservation.reason],
        }
      );
    }

    // Step 6: Live pre-dispatch re-verification immediately before provider invocation
    const stillValidForDispatch = await budgetService.verifyLivePreDispatchGate(
      reservation.ticket
    );
    if (!stillValidForDispatch) {
      await budgetService.releasePreDispatch({
        ticket: reservation.ticket,
        reason: 'LIVE_PRE_DISPATCH_ABORTED',
        nowIso: new Date().toISOString(),
      });

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_STALE_RESERVATION_CANCELLED',
        targetCategory: 'assistant_config',
        target: 'chat',
        outcome: 'deny',
        reasonCode: 'LIVE_PRE_DISPATCH_ABORTED',
        ...(ipHash ? { ipHash } : {}),
        metadata: { language: detectedLanguage },
      });

      const fallback = buildDeterministicFallbackResponse({
        message: body.message,
        language: detectedLanguage,
        currentPage: body.currentPage,
        knowledgeEntries,
        publishedPricing,
        defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: fallback.message,
            mode: 'faq',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: fallback.suggestedActions,
            availability: 'faq_only',
            language: detectedLanguage,
          },
        },
        200
      );
    }

    // Step 7: Execute AI provider within strict timeout and sanitize outbound response
    try {
      const simulationDirective =
        config.appEnv === 'local' && provider.mode === 'synthetic_local'
          ? (c.req.header('X-Suvra-Test-Assistant-Mode') ?? null)
          : null;

      const aiResult = await provider.generate({
        modelId: activeModelId,
        messages: boundedPrompt.messages,
        maxOutputTokens: effectiveMaxOutputTokens,
        timeoutMs: effectiveTimeoutMs,
        userQuery: body.message,
        language: detectedLanguage,
        grounding: groundingBundle,
        simulationDirective,
      });

      if (aiResult.executionProvenance === 'synthetic_local' && config.appEnv !== 'local') {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Synthetic local assistant provenance is strictly forbidden outside local development.'
        );
      }

      const sanitized = sanitizeAssistantOutput({
        rawOutput: aiResult.text,
        language: detectedLanguage,
        fallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
        publishedPricing,
        userQuery: body.message,
        knowledgeEntries,
        allowedOrigins: config.allowedOrigins,
      });

      const estimatedNeurons = calculateNeuronsStrict(
        aiResult.modelId,
        aiResult.inputTokensEstimated,
        aiResult.outputTokensEstimated
      );

      const settlement = await budgetService.settleSuccess({
        ticket: reservation.ticket,
        estimatedNeurons,
        providerConfirmedNeurons: aiResult.providerConfirmedNeurons,
        executionProvenance: aiResult.executionProvenance,
        inputTokensEstimated: aiResult.inputTokensEstimated,
        outputTokensEstimated: aiResult.outputTokensEstimated,
      });

      if (settlement.overshoot) {
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_ACCOUNTING_DISCREPANCY',
          targetCategory: 'assistant_usage',
          target: 'chat',
          outcome: 'error',
          reasonCode: 'NEURON_ACCOUNTING_OVERSHOOT',
          ...(ipHash ? { ipHash } : {}),
          metadata: {
            reservedNeurons: reservation.ticket.reservedNeurons,
            estimatedNeurons,
            providerConfirmedNeurons: aiResult.providerConfirmedNeurons,
            finalChargedNeurons: settlement.finalChargedNeurons,
          },
        });
      }

      if (settlement.circuitOpened) {
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_CIRCUIT_OPENED',
          targetCategory: 'assistant_circuit_breaker',
          target: 'chat',
          outcome: 'deny',
          reasonCode: 'NEURON_ACCOUNTING_OVERSHOOT',
          ...(ipHash ? { ipHash } : {}),
          metadata: { modelId: aiResult.modelId },
        });
      }

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: 'ASSISTANT_CHAT_AI_SERVED',
        targetCategory: 'assistant_usage',
        target: 'chat',
        outcome: 'allow',
        ...(sanitized.reasonCode ? { reasonCode: sanitized.reasonCode } : {}),
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          providerMode: provider.mode,
          executionProvenance: aiResult.executionProvenance,
          modelId: aiResult.modelId,
          language: detectedLanguage,
          page: body.currentPage,
          inputTokensEstimated: aiResult.inputTokensEstimated,
          outputTokensEstimated: aiResult.outputTokensEstimated,
          neuronsEstimated: estimatedNeurons,
          neuronsCharged: settlement.finalChargedNeurons,
          providerConfirmedNeurons: aiResult.providerConfirmedNeurons,
          outputSanitized: sanitized.redacted,
        },
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: sanitized.text,
            mode: 'ai',
            executionProvenance: aiResult.executionProvenance as AssistantExecutionProvenance,
            requestId,
            suggestedActions: buildApprovedActions({
              language: detectedLanguage,
              internalRoute: '/start-a-project',
            }),
            availability: 'ai_available',
            ...(sanitized.reasonCode ? { errorCode: sanitized.reasonCode } : {}),
            language: detectedLanguage,
          },
        },
        200
      );
    } catch (err) {
      const isTimeout = err instanceof AssistantTimeoutError;
      const failureCode = isTimeout
        ? 'AI_TIMEOUT'
        : err instanceof AssistantProviderError
          ? err.code
          : 'AI_PROVIDER_FAILURE';

      const settlement = await budgetService.settleTimeoutOrFailure({
        ticket: reservation.ticket,
        outcome: isTimeout ? 'timed_out' : 'failed',
        failureCode,
        executionProvenance: provider.mode,
      });

      await recordSecurityAuditEvent(auditSink, {
        requestId,
        eventCategory: 'assistant',
        eventType: isTimeout ? 'ASSISTANT_AI_TIMEOUT' : 'ASSISTANT_AI_FAILURE',
        targetCategory: 'assistant_usage',
        target: 'chat',
        outcome: 'error',
        reasonCode: failureCode,
        ...(ipHash ? { ipHash } : {}),
        metadata: {
          providerMode: provider.mode,
          modelId: activeModelId,
          language: detectedLanguage,
          reservedNeuronsRetained: reservation.ticket.reservedNeurons,
        },
      });

      if (settlement.circuitOpened) {
        await recordSecurityAuditEvent(auditSink, {
          requestId,
          eventCategory: 'assistant',
          eventType: 'ASSISTANT_CIRCUIT_OPENED',
          targetCategory: 'assistant_circuit_breaker',
          target: 'chat',
          outcome: 'deny',
          reasonCode: failureCode,
          ...(ipHash ? { ipHash } : {}),
          metadata: { modelId: activeModelId },
        });
      }

      const fallback = buildDeterministicFallbackResponse({
        message: body.message,
        language: detectedLanguage,
        currentPage: body.currentPage,
        knowledgeEntries,
        publishedPricing,
        defaultFallbackMessage: configRow.fallbackMessage || ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
      });

      await setAnonCookieIfNeeded();
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            message: fallback.message,
            mode: 'fallback',
            executionProvenance: 'fallback' as AssistantExecutionProvenance,
            requestId,
            suggestedActions: fallback.suggestedActions,
            availability: 'faq_only',
            errorCode: failureCode,
            language: detectedLanguage,
          },
        },
        200
      );
    }
  });

  routes.all('/chat', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/chat.');
  });

  return routes;
}
