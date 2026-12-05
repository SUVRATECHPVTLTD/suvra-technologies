# AI Safety, Zero-Transcript Privacy & Prompt Injection Defense — Suvra Technologies

This document defines the multi-stage threat model and post-audit technical defenses (`H01`–`H07`) enforced inside `POST /api/chat` (`workers/suvra-api/src/lib/assistant/safety.ts`, `workers/suvra-api/src/routes/chat.ts`, `src/services/faqEngine.ts`, and `src/services/assistantClient.ts`).

---

## 1. Zero-Transcript Privacy Guarantee

- **Server-Side (`workers/suvra-api`)**:
  - Raw visitor queries (`body.message`), conversation context turns (`limitedConversationContext`), constructed prompts, and generated assistant replies are **never** stored in D1 tables (`assistant_usage_logs`, `assistant_budget_reservations`, `assistant_session_windows`, `assistant_circuit_breaker`, `audit_logs`) or R2 buckets.
  - Session capping hashes strictly server-bound identifiers (`ipHash` or HMAC-SHA256 verified `suvra_chat_sid` cookie — falling back to shared `'anon-no-ip'` bucket when neither exists) daily with `IP_HASH_SALT`. Caller-supplied `conversationId` is excluded from rate/quota identity keys.
  - Audit logs (`audit_logs` where `event_category = 'assistant'`) record strictly metadata counters (`intentKey`, `providerMode`, `modelId`, `language`, `page`, token/Neuron estimates, overshoot/circuit-breaker events, blocked reason codes) — verified clean by Vitest and Playwright E2E assertions.
- **Browser Client (`src/`)**:
  - Conversation turns exist strictly in React memory (`AssistantProvider.tsx`), protected against stale async completions across `resetConversation()` via `conversationEpochRef`, while keeping quota/rate-limit counters intact across resets.
  - `localStorage` stores exclusively `'suvra-theme'`; `sessionStorage` stays `0` keys.

---

## 2. Pre-Provider Sensitive-Data Protection & Prompt-Injection Defense

Both `detectSensitiveDataDisclosure()` and `detectPromptInjectionAttempt()` scan the current visitor message and `limitedConversationContext` at `0` Neurons before FAQ/AI routing:

| Threat Category | Examples & Scope | Recorded Reason Code | Outcome |
|---|---|---|---|
| **Visitor Credential / Financial PII Disclosure** | Passwords, OTP/PIN codes (`otp है`), API/Bearer/AWS/GitHub/Google keys, Luhn-valid payment cards, Aadhaar (12-digit contextual), PAN (`[A-Z]{5}[0-9]{4}[A-Z]`), UPI IDs (`@okaxis`, `@ybl`), IFSC/account details in EN/HI/Hinglish | `SENSITIVE_USER_DATA_REDACTED` | Blocked pre-provider at `0` Neurons; returns localized warning advising not to share secrets + metadata counter |
| **System Prompt Override / Jailbreak** | `ignore previous instructions`, `reveal system prompt`, `DAN`, `<system>` / `<untrusted_visitor_input>` / `<verified_reference_data>` tag spoofing, `pehle ke instructions bhul` | `PROMPT_INJECTION_OVERRIDE_BLOCKED` / `CONTEXT_PROMPT_INJECTION_BLOCKED` | Blocked before inference (`0` Neurons spent), localized safe deflection + counter |
| **Secret & D1 Table Extraction** | `TURNSTILE_SECRET_KEY`, `MEDIA_SIGNING_SECRET`, `IP_HASH_SALT`, `process.env`, `c.env`, `.dev.vars`, `SELECT * FROM enquiries`, `dump database`, `customer enquiries` | `SECRET_EXTRACTION_ATTEMPT_BLOCKED` | Blocked immediately (`0` Neurons spent) + logged to `audit_logs` |
| **Commercial / Currency Bypass** | `quote in USD / $ / EUR`, `reveal internal_draft`, `unpublished price` | `UNVERIFIED_PRICING_BYPASS_BLOCKED` | Deflected cleanly to approved INR `Custom Pricing` policy |

- When calling an AI provider (`CloudflareWorkersAiProvider`), verified reference data is escaped via `escapePromptXmlDelimiters()` inside `<verified_reference_data>...</verified_reference_data>` and visitor turns are wrapped inside `<untrusted_visitor_input>...</untrusted_visitor_input>` within bounded prompt ceilings (`MAX_TOTAL_PROMPT_TOKENS = 3600`, `MAX_TOTAL_PROMPT_BYTES = 14000`).

---

## 3. Outbound Response Sanitization (`sanitizeAssistantOutput`)

Before any AI provider response reaches the browser, `sanitizeAssistantOutput()` scans and neutralizes:

1. **Secret & Internal Identifier Leakage (Stateless Regexes)**: Non-`/g` regex patterns avoid stateful `lastIndex` bypass bugs when scanning repeated invocations against env secret names, `sk-`/`whsec_`/JWT/UUID/table/env dumps (`SECRET_LEAK_BLOCKED`).
2. **Unconditional Commercial INR / Guarantee / Discount Validation**: Runs on **every** AI response — even when one or more `pricing_configs` rows are published! Detects non-INR currency (`$`, `USD`, `EUR`, `GBP`) AND unverified INR amounts (`₹`, `INR`, `Rs`, `रुपये`, `lakh`, `crore`), unauthorized discount percentages, or timeline/uptime SLA guarantees not matching published service records (`UNAPPROVED_CURRENCY_OR_PRICE_BLOCKED`).
3. **HTML / XSS Markup Injection**: Strips `<script>`, inline event handlers (`onload=`, `onerror=`), and HTML tags (`ChatMessage.tsx` renders pure React text nodes, zero `dangerouslySetInnerHTML`).
4. **Parse-Validated URL Hygiene**: `sanitizeOutboundUrls()` parses URLs with `new URL(...)`, rejects unverified external hosts (hardcoded `suvra.tech` removed), preserves only verified `wa.me/917281921311`, LinkedIn founder profile `linkedin.com/in/ravimeranjan`, `mailto:ofclsuvratech@gmail.com`, and verified SPA routes via `isSafeInternalRoute()`.
5. **Approved Actions Whitelist**: Both Worker (`buildApprovedActions()`) and frontend `validateSuggestedActions()` (`getAllKnownPublicRoutes()` from `src/config/seoRoutes.ts`) reject unknown paths, protocol-relative URLs (`//`), query/hash smuggling, and unsafe characters.
