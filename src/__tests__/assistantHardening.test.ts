import { describe, expect, it } from 'bun:test';
import {
  parseRetryAfterMs,
  parseValidatedChatResponse,
  sendAssistantQuery,
  validateSuggestedActions,
} from '../services/assistantClient';
import { resolveAssistantHeaderModeLabel } from '../components/chatbot/AssistantHeader';

describe('Frontend B07 Assistant Security & DTO Hardening', () => {
  it('strictly validates /api/chat envelopes and never coerces malformed payloads to AI', () => {
    expect(() => parseValidatedChatResponse(null)).toThrow();
    expect(() => parseValidatedChatResponse('bad')).toThrow();
    expect(() => parseValidatedChatResponse({ success: false, error: { code: 'FAIL' } })).toThrow();
    expect(() =>
      parseValidatedChatResponse({
        success: true,
        data: { message: '', mode: 'ai', requestId: 'req-1', availability: 'ai_available' },
      })
    ).toThrow();
    expect(() =>
      parseValidatedChatResponse({
        success: true,
        data: { message: 'Hello', mode: 'ai', requestId: '', availability: 'ai_available' },
      })
    ).toThrow();
    expect(() =>
      parseValidatedChatResponse({
        success: true,
        data: { message: 'Hello', mode: 'magic_mode', requestId: 'req-1', availability: 'ai_available' },
      })
    ).toThrow();
    expect(() =>
      parseValidatedChatResponse({
        success: true,
        data: {
          message: 'Hello',
          mode: 'ai',
          requestId: 'req-1',
          availability: 'ai_available',
          executionProvenance: 'untrusted_provider',
        },
      })
    ).toThrow();

    const valid = parseValidatedChatResponse({
      success: true,
      data: {
        message: '  Custom architecture guidance ready.  ',
        mode: 'ai',
        executionProvenance: 'synthetic_local',
        requestId: 'req-ok-1',
        availability: 'ai_available',
        suggestedActions: [
          { label: 'Website Development', type: 'route', to: '/services/website-development/' },
          { label: 'Malicious', type: 'route', to: '//evil.example/phish' },
        ],
      },
    });

    expect(valid.message).toBe('Custom architecture guidance ready.');
    expect(valid.mode).toBe('ai');
    expect(valid.executionProvenance).toBe('synthetic_local');
    expect(valid.suggestedActions).toEqual([
      { label: 'Website Development', type: 'route', to: '/services/website-development' },
    ]);
  });

  it('enforces verified public route allowlist and blocks XSS/protocol actions', () => {
    const actions = validateSuggestedActions([
      { label: 'Bad <script>', type: 'route', to: '/services/website-development' },
      { label: 'JS URL', type: 'route', to: 'javascript:alert(1)' },
      { label: 'Protocol Relative', type: 'route', to: '//attacker.example' },
      { label: 'Admin Path', type: 'route', to: '/admin/login' },
      { label: 'Query Smuggle', type: 'route', to: '/contact?next=https://evil.example' },
      { label: 'Start Project', type: 'start_project', to: '/ignored-override' },
      { label: 'Services', type: 'route', to: '/services' },
      {
        label: 'WhatsApp Team',
        type: 'whatsapp',
        prefillMessage: 'Hello <script>alert(1)</script> team',
      },
      { label: 'Reset', type: 'reset' },
    ]);

    expect(actions).toHaveLength(3);
    expect(actions[0]).toEqual({
      label: 'Start Project',
      type: 'start_project',
      to: '/start-a-project',
    });
    expect(actions[1]).toEqual({
      label: 'Services',
      type: 'route',
      to: '/services',
    });
    expect(actions[2]).toEqual({
      label: 'WhatsApp Team',
      type: 'whatsapp',
      prefillMessage: 'Hello scriptalert(1)/script team',
    });
  });

  it('keeps header mode badges strictly honest to execution provenance', () => {
    expect(
      resolveAssistantHeaderModeLabel({
        aiBackendEnabled: false,
        aiQuotaExhausted: false,
        executionProvenance: 'workers_ai',
      })
    ).toBe('Quick Answers');

    expect(
      resolveAssistantHeaderModeLabel({
        aiBackendEnabled: true,
        aiQuotaExhausted: false,
      })
    ).toBe('AI + FAQ Ready');

    expect(
      resolveAssistantHeaderModeLabel({
        aiBackendEnabled: true,
        aiQuotaExhausted: false,
        availability: 'ai_available',
        executionProvenance: 'synthetic_local',
      })
    ).toBe('Local AI Simulation');

    expect(
      resolveAssistantHeaderModeLabel({
        aiBackendEnabled: true,
        aiQuotaExhausted: false,
        availability: 'ai_available',
        executionProvenance: 'workers_ai',
      })
    ).toBe('Workers AI');

    expect(
      resolveAssistantHeaderModeLabel({
        aiBackendEnabled: true,
        aiQuotaExhausted: true,
        availability: 'quota_exhausted',
        executionProvenance: 'synthetic_local',
      })
    ).toBe('Quick Answers');
  });

  it('clamps Retry-After headers safely and keeps default disabled client offline', async () => {
    expect(parseRetryAfterMs(null, 5000)).toBe(5000);
    expect(parseRetryAfterMs('invalid', 5000)).toBe(5000);
    expect(parseRetryAfterMs('0', 5000)).toBe(5000);
    expect(parseRetryAfterMs('15', 5000)).toBe(15_000);
    expect(parseRetryAfterMs('99999', 5000)).toBe(3_600_000);

    const result = await sendAssistantQuery({
      message: 'What services do you provide?',
      conversationId: 'conv-unit-test-1234',
      currentPage: '/',
      recentTurns: [],
      sessionAiCount: 0,
      aiQuotaExhausted: false,
    });

    expect(result.usedRemoteAi).toBe(false);
    expect(result.response.executionProvenance).toBe('fallback');
    expect(result.response.availability).toBe('faq_only');
  });
});
