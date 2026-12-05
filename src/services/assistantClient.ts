import {
  ASSISTANT_API_BASE_URL,
  ASSISTANT_CONFIG,
  ASSISTANT_TURNSTILE_SITE_KEY,
} from '../config/assistant';
import { getAllKnownPublicRoutes } from '../config/seoRoutes';
import type {
  AssistantAction,
  AssistantAvailability,
  AssistantExecutionProvenance,
  AssistantMode,
  ChatApiRequest,
  ChatApiResponse,
  ChatContextTurn,
} from '../types/assistant';
import { detectVisitorLanguage, runDeterministicFaqEngine } from './faqEngine';

const ALLOWED_ASSISTANT_ROUTES = new Set(getAllKnownPublicRoutes());

const VALID_MODES = new Set<AssistantMode>(['ai', 'faq', 'fallback', 'unavailable']);
const VALID_AVAILABILITIES = new Set<AssistantAvailability>([
  'faq_only',
  'ai_available',
  'quota_exhausted',
]);
const VALID_PROVENANCES = new Set<AssistantExecutionProvenance>([
  'server_faq',
  'synthetic_local',
  'workers_ai',
  'fallback',
]);

function normalizeInternalPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('..') ||
    trimmed.includes('@') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    /[\s\\]/.test(trimmed)
  ) {
    return null;
  }
  const normalized = trimmed === '/' ? '/' : trimmed.replace(/\/+$/, '');
  return ALLOWED_ASSISTANT_ROUTES.has(normalized) ? normalized : null;
}

export function validateSuggestedActions(raw: unknown): AssistantAction[] {
  if (!Array.isArray(raw)) return [];
  const validated: AssistantAction[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
    const type = candidate.type;

    if (!label || label.length > 60 || /[<>]/.test(label)) continue;

    if (type === 'whatsapp') {
      const prefill =
        typeof candidate.prefillMessage === 'string'
          ? candidate.prefillMessage.replace(/[<>]/g, '').trim().slice(0, 240)
          : undefined;
      validated.push({
        label,
        type: 'whatsapp',
        ...(prefill ? { prefillMessage: prefill } : {}),
      });
    } else if (type === 'start_project') {
      validated.push({
        label,
        type: 'start_project',
        to: '/start-a-project',
      });
    } else if (type === 'route' && typeof candidate.to === 'string') {
      const safePath = normalizeInternalPath(candidate.to);
      if (safePath) {
        validated.push({
          label,
          type: 'route',
          to: safePath,
        });
      }
    } else if (type === 'reset') {
      validated.push({ label, type: 'reset' });
    }

    if (validated.length >= 3) break;
  }

  return validated;
}

/**
 * Strictly validates `/api/chat` JSON payloads at runtime.
 * Never coerces malformed, incomplete, or unknown payloads to `'ai'`.
 */
export function parseValidatedChatResponse(parsedJson: unknown): ChatApiResponse {
  if (!parsedJson || typeof parsedJson !== 'object') {
    throw new Error('INVALID_RESPONSE_ENVELOPE');
  }

  const top = parsedJson as Record<string, unknown>;
  if (top.success === false) {
    throw new Error('ERROR_ENVELOPE');
  }

  const candidate =
    top.success === true && top.data && typeof top.data === 'object'
      ? (top.data as Record<string, unknown>)
      : top;

  const message = typeof candidate.message === 'string' ? candidate.message.trim() : '';
  const requestId = typeof candidate.requestId === 'string' ? candidate.requestId.trim() : '';
  const mode = candidate.mode as AssistantMode;
  const availability = candidate.availability as AssistantAvailability;

  if (!message || !requestId || !VALID_MODES.has(mode) || !VALID_AVAILABILITIES.has(availability)) {
    throw new Error('INVALID_RESPONSE_DTO');
  }

  let executionProvenance: AssistantExecutionProvenance | undefined;
  if (candidate.executionProvenance !== undefined) {
    if (
      typeof candidate.executionProvenance !== 'string' ||
      !VALID_PROVENANCES.has(candidate.executionProvenance as AssistantExecutionProvenance)
    ) {
      throw new Error('INVALID_PROVENANCE');
    }
    executionProvenance = candidate.executionProvenance as AssistantExecutionProvenance;
  }

  const errorCode =
    typeof candidate.errorCode === 'string' && candidate.errorCode.trim()
      ? candidate.errorCode.trim()
      : undefined;

  return {
    message,
    mode,
    ...(executionProvenance ? { executionProvenance } : {}),
    requestId,
    suggestedActions: validateSuggestedActions(candidate.suggestedActions),
    availability,
    ...(errorCode ? { errorCode } : {}),
  };
}

export function parseRetryAfterMs(headerValue: string | null, defaultMs: number): number {
  if (!headerValue) return defaultMs;
  const seconds = Number.parseInt(headerValue.trim(), 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return defaultMs;
  return Math.min(seconds, 3600) * 1000;
}

/**
 * Hardened Assistant transport client.
 * - Defaults strictly to Quick Answers / Automated FAQ Mode without calling non-existent endpoints.
 * - Enforces runtime DTO validation, verified internal route allowlisting,
 *   distinction between rate/concurrency limits (`RATE_LIMITED`) and quota exhaustion (`AI_QUOTA_EXHAUSTED`),
 *   `Retry-After` cooldown honoring, Turnstile readiness when configured, and clean FAQ degradation.
 */
export async function sendAssistantQuery(params: {
  message: string;
  conversationId: string;
  currentPage: string;
  recentTurns: ChatContextTurn[];
  sessionAiCount: number;
  aiQuotaExhausted: boolean;
  cooldownUntilMs?: number;
  turnstileToken?: string;
}): Promise<{
  response: ChatApiResponse;
  usedRemoteAi: boolean;
  markQuotaExhausted: boolean;
  cooldownUntilMs?: number;
}> {
  const sanitized = params.message.slice(0, ASSISTANT_CONFIG.maxInputChars).trim();
  const detectedLanguage = detectVisitorLanguage(sanitized);
  const nowMs = Date.now();
  const inCooldown = (params.cooldownUntilMs ?? 0) > nowMs;
  const turnstileMissing = Boolean(ASSISTANT_TURNSTILE_SITE_KEY) && !params.turnstileToken;

  const canAttemptRemoteAi =
    ASSISTANT_CONFIG.enabled &&
    ASSISTANT_CONFIG.aiBackendEnabled &&
    Boolean(ASSISTANT_API_BASE_URL) &&
    !params.aiQuotaExhausted &&
    !inCooldown &&
    !turnstileMissing &&
    params.sessionAiCount < ASSISTANT_CONFIG.maxSessionAiRequests;

  if (!canAttemptRemoteAi) {
    const faqResult = runDeterministicFaqEngine(sanitized);
    const availability: AssistantAvailability = params.aiQuotaExhausted
      ? 'quota_exhausted'
      : 'faq_only';

    return {
      usedRemoteAi: false,
      markQuotaExhausted: params.aiQuotaExhausted,
      response: {
        message: faqResult.message,
        mode: faqResult.mode,
        executionProvenance: 'fallback',
        requestId: `faq-${nowMs.toString(36)}`,
        suggestedActions: validateSuggestedActions(faqResult.suggestedActions),
        availability,
        ...(turnstileMissing ? { errorCode: 'TURNSTILE_VERIFICATION_PENDING' } : {}),
      },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ASSISTANT_CONFIG.requestTimeoutMs);

  const requestBody: ChatApiRequest = {
    message: sanitized,
    conversationId: params.conversationId,
    language: detectedLanguage,
    currentPage: params.currentPage || '/',
    limitedConversationContext: params.recentTurns.slice(-ASSISTANT_CONFIG.maxContextTurns),
    ...(params.turnstileToken ? { turnstileToken: params.turnstileToken } : {}),
  };

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.turnstileToken) {
      headers['CF-Turnstile-Response'] = params.turnstileToken;
    }

    const res = await fetch(`${ASSISTANT_API_BASE_URL}/api/chat`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (res.status === 429) {
      let serverErrorCode = 'AI_QUOTA_EXHAUSTED';
      try {
        const errBody = (await res.json()) as { error?: { code?: string } };
        if (errBody?.error?.code && typeof errBody.error.code === 'string') {
          serverErrorCode = errBody.error.code;
        }
      } catch {
        // Ignore unparseable error envelope
      }

      const isTransientRateLimit = serverErrorCode === 'RATE_LIMITED';
      const retryMs = parseRetryAfterMs(
        res.headers.get('Retry-After'),
        isTransientRateLimit ? 5_000 : ASSISTANT_CONFIG.rateLimitWindowMs
      );
      const faqFallback = runDeterministicFaqEngine(sanitized);

      return {
        usedRemoteAi: false,
        markQuotaExhausted: !isTransientRateLimit,
        cooldownUntilMs: Date.now() + retryMs,
        response: {
          message: faqFallback.message,
          mode: 'fallback',
          executionProvenance: 'fallback',
          requestId: `faq-limit-${Date.now().toString(36)}`,
          suggestedActions: validateSuggestedActions(faqFallback.suggestedActions),
          availability: isTransientRateLimit ? 'faq_only' : 'quota_exhausted',
          errorCode: serverErrorCode,
        },
      };
    }

    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }

    const parsedJson = await res.json();
    const validated = parseValidatedChatResponse(parsedJson);

    return {
      usedRemoteAi: validated.mode === 'ai',
      markQuotaExhausted: validated.availability === 'quota_exhausted',
      response: validated,
    };
  } catch {
    // Graceful silent degradation to verified FAQ mode — never coerces broken/malformed payloads to AI
    const faqFallback = runDeterministicFaqEngine(sanitized);
    return {
      usedRemoteAi: false,
      markQuotaExhausted: false,
      response: {
        message: faqFallback.message,
        mode: 'fallback',
        executionProvenance: 'fallback',
        requestId: `faq-recover-${Date.now().toString(36)}`,
        suggestedActions: validateSuggestedActions(faqFallback.suggestedActions),
        availability: 'faq_only',
        errorCode: 'REMOTE_FALLBACK',
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}
