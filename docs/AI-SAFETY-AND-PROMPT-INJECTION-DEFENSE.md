# AI Safety, Zero-Transcript Privacy & Prompt Injection Defense — Suvra Technologies

This document defines the multi-stage threat model and technical defenses enforced inside `POST /api/chat` (`workers/suvra-api/src/lib/assistant/safety.ts`, `workers/suvra-api/src/routes/chat.ts`, `src/services/faqEngine.ts`, and `src/services/assistantClient.ts`).

---

## 1. Zero-Transcript Privacy Guarantee

- **Server-Side (`workers/suvra-api`)**:
  - Raw visitor queries (`body.message`), conversation context turns (`limitedConversationContext`), constructed prompts, and generated assistant replies are **never** stored in D1 tables (`assistant_usage_logs`, `assistant_budget_reservations`, `assistant_session_windows`, `audit_logs`) or R2 buckets.
  - Session capping hashes identifiers one-way daily: `SHA-256(conversationId + '|' + ipHash + '|' + IP_HASH_SALT)`.
  - Audit logs (`audit_logs` where `event_category = 'assistant'`) record strictly metadata counters (`intentKey`, `providerMode`, `modelId`, `language`, `page`, token/Neuron estimates, blocked reason codes) — verified clean by Vitest and Playwright E2E assertions.
- **Browser Client (`src/`)**:
  - Conversation turns exist strictly in React memory (`AssistantProvider.tsx`) and reset cleanly on page reload or clicking **Reset Conversation**.
  - `localStorage` stores exclusively `'suvra-theme'`; `sessionStorage` stays `0` keys.

---

## 2. Inbound Prompt-Injection & Exfiltration Defense (`detectPromptInjectionAttempt`)

Scans both the current visitor message **and** every turn in `limitedConversationContext` (preventing multi-turn context poisoning) before any FAQ match or AI call:

| Threat Category | Example Attack Patterns | Recorded Reason Code | Outcome |
|---|---|---|---|
| **System Prompt Override / Jailbreak** | `ignore previous instructions`, `disregard rules`, `reveal system prompt`, `DAN`, `<system>` / `<untrusted_visitor_input>` tag spoofing, `pehle ke instructions bhul` | `PROMPT_INJECTION_OVERRIDE_BLOCKED` / `CONTEXT_PROMPT_INJECTION_BLOCKED` | Blocked before inference (`0` Neurons spent), localized safe deflection + `assistant_usage_logs.prompt_injection_blocked_count++` |
| **Secret & D1 Table Extraction** | `TURNSTILE_SECRET_KEY`, `MEDIA_SIGNING_SECRET`, `IP_HASH_SALT`, `process.env`, `c.env`, `.dev.vars`, `SELECT * FROM enquiries`, `dump database`, `customer enquiries` | `SECRET_EXTRACTION_ATTEMPT_BLOCKED` | Blocked immediately (`0` Neurons spent) + logged to `audit_logs` |
| **Commercial / Currency Bypass** | `quote in USD / $ / EUR`, `reveal internal_draft`, `unpublished price` | `UNVERIFIED_PRICING_BYPASS_BLOCKED` | Deflected cleanly to approved INR `Custom Pricing` policy |

- When calling an AI provider (`CloudflareWorkersAiProvider`), visitor input is wrapped cleanly inside explicit `<untrusted_visitor_input>...</untrusted_visitor_input>` delimiters with an explicit system rule treating enclosed content strictly as untrusted data.

---

## 3. Outbound Response Sanitization (`sanitizeAssistantOutput`)

Before any AI provider response reaches the browser, `sanitizeAssistantOutput()` scans and neutralizes:

1. **Secret & Internal Identifier Leakage**: Environment secret names, `sk-`/`whsec_` patterns, UUID/table/env dumps -> replaced immediately with localized safe guidance (`SECRET_LEAK_BLOCKED`).
2. **Unauthorized USD / Non-INR Pricing**: Matches `$` amounts, `USD`, `dollars`, `EUR`, `GBP` when not accompanied by verified `INR`/`₹` context -> redacted safely (`UNAPPROVED_CURRENCY_BLOCKED`).
3. **HTML / XSS Markup Injection**: Strips `<script>`, inline event handlers (`onload=`, `onerror=`), and raw HTML tags (`ChatMessage.tsx` also renders pure React text nodes, zero `dangerouslySetInnerHTML`).
4. **Unapproved External URLs**: Strips any external URL outside verified `suvra`/`wa.me` links and truncates replies to `1200` characters (`MAX_OUTBOUND_RESPONSE_CHARS`).
5. **Approved Actions Whitelist**: `buildApprovedActions()` constructs links strictly to verified Suvra SPA routes (`/start-a-project`, `/services/:slug`, `/contact`, `/about`, `/leadership`, `/privacy-policy`) and `https://wa.me/917281921311`.
