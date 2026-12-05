# Phase B07 Security & Compliance Checklist — Suvra Technologies

Status of security, privacy, commercial, and operational controls verified during Phase **B07** (`2026-12-04`):

| Check ID | Control / Requirement | Status | Verification Evidence |
|---|---|---|---|
| **B07-SEC-01** | Zero chat transcript / prompt / reply persistence in D1, R2, `localStorage`, or `sessionStorage` | `VERIFIED` | `chat.ts`, `budgetService.ts`, `b07-assistant-chat.test.ts` #5, `verify-b07-e2e.mjs` step 5 |
| **B07-SEC-02** | Prompt-injection, jailbreak, tag-spoofing, secret-probing, and multi-turn context poisoning detection | `VERIFIED` | `detectPromptInjectionAttempt()` (`safety.ts`), `b07-assistant-chat.test.ts` #2–#3, `verify-b07-e2e.mjs` step 3a |
| **B07-SEC-03** | Outbound AI response sanitization (XSS/HTML tags, `$`/USD blocking, secret leakage, unapproved URL stripping) | `VERIFIED` | `sanitizeAssistantOutput()` (`safety.ts`), `b07-assistant-chat.test.ts` #4 |
| **B07-SEC-04** | Turnstile anti-abuse (`assistant_chat` action) + per-IP chat rate limiting (`30 req/min`) | `VERIFIED` | `chat.ts` middleware (`RATE_LIMIT_POLICIES.chat`, `turnstileVerifier.verify`) |
| **B07-SEC-05** | `SyntheticLocalAssistantProvider` strictly rejected outside `APP_ENV="local"` | `VERIFIED` | `SyntheticLocalAssistantProvider` constructor + `validateRuntimeConfig()` fail-closed |
| **B07-COM-01** | Exclusive Indian Rupees (`INR`, `₹`, `en-IN`) and `Custom Pricing` policy; confidential drafts excluded from AI prompts | `VERIFIED` | `chat.ts` queries strictly `isPublished=1 AND pricingStatus='approved'`, `b07-assistant-admin-knowledge.test.ts` #2 |
| **B07-COM-02** | Corporate identity, Ravi Ranjan Founder & CEO attribution, and separate non-commercial `SUVRIXA` distinction | `VERIFIED` | `seedData.ts` (`company-founder-and-suvrixa`) & deterministic `faqRouter.ts` |
| **B07-COST-01** | Atomic D1 daily request (`500`) & Neuron (`8,000`) reservation + per-session cap (`10 / 600s`) + `12s` timeout + DB kill switch | `VERIFIED (Local)` | `D1AssistantBudgetService`, `b07-assistant-budgets-killswitch.test.ts` #1–#5, `verify-b07-e2e.mjs` 3b–3c |
| **B07-RBAC-01** | Zero Trust Owner/Editor separation across `/api/admin/assistant*` & `/api/admin/ai-knowledge*` | `VERIFIED` | `rbac.ts`, `adminAssistant.ts`, `adminAiKnowledge.ts`, `b07-assistant-admin-knowledge.test.ts` #1 |
| **B07-BASE-01** | Default disabled baseline (`VITE_ENABLE_ASSISTANT_AI="false"`, `ENABLE_ASSISTANT_AI="false"`, `ai_backend_enabled=0`, empty staging/prod bindings) | `VERIFIED` | `.env.example`, `wrangler.jsonc`, `verify-b07-e2e.mjs` step 1 (`0` network calls) |
| **B07-REM-01** | Live remote `env.AI.run()` against Cloudflare edge Workers AI runtime | `DEFERRED` | Intentionally deferred until authorized cloud cutover (documented in `B07-TEST-EXECUTION-REPORT.md`) |
