# B07 Live Suvra AI Assistant Implementation Report — Suvra Technologies

- **Phase**: `B07 — Live Suvra AI Assistant (+ Post-Audit Security Hardening H01–H07)`
- **Verified B07 Pre-Audit Commit**: `82d1dac9a32466f865fd1a27dacb24a9ac4eb95f`
- **Worker API Version**: `0.7.0-b07` (`workers/suvra-api/`)
- **Verification Scope**: **Verified Locally via Vitest (85 tests / 16 suites), Frontend Unit Tests (4 tests), Playwright Chromium E2E Suites (B04–B07 + 58-Route Sweep), and Wrangler Dry-Runs against `SyntheticLocalAssistantProvider` (`ASSISTANT_PROVIDER_MODE="synthetic_local"`)**. Remote Cloudflare Workers AI (`env.AI.run()`), staging/production deployment, and default public activation remain intentionally **deferred & disabled**.

---

## 1. Delivered & Hardened Scope (`B07.1` – `B07.8` + `H01`–`H07`)

1. **Model Catalog & Conservative Free-Tier Neuron Budgeting (`workers/suvra-api/src/lib/assistant/models.ts`)**:
   - Modeled against verified Cloudflare Workers AI pricing (`10,000` Neurons/day free allocation resetting daily at `00:00 UTC`): `@cf/meta/llama-3.1-8b-instruct-fp8-fast` (`4,119` input / `34,868` output Neurons per 1M tokens) plus `@cf/meta/llama-3.2-3b-instruct` and `@cf/meta/llama-3.2-1b-instruct`.
   - Enforces fail-closed `resolveModelSpecStrict()`, UTF-8 template-padded worst-case reservation, bounded total prompt ceilings (`MAX_TOTAL_PROMPT_TOKENS = 3600`, `MAX_TOTAL_PROMPT_BYTES = 14000`), conservative settlement retaining reserved margin when provider confirmation is absent, and explicit overshoot accounting.
2. **D1 Relational Extensions & Grounded Knowledge (`0004` + `0005_fearless_tomas.sql`)**:
   - Expanded schema to **`22` D1 tables**, adding `assistant_circuit_breaker`, concurrency lease fields (`max_concurrent_ai`, `lease_expires_at`, `lease_released_at`), idempotent settlement columns (`provider_confirmed_neurons`, `accounting_discrepancy`), and `ai_knowledge_entries` source provenance columns (`source_type`, `source_id`, `source_revision_id`, `client_authorization_id`).
   - Enforces `ENABLE_PUBLIC_CMS_API` gating and active `client_authorizations` checks during grounded prompt assembly (`chat.ts` & `aiKnowledgeRepository.ts`).
3. **Hardened Multilingual FAQ, Safety, Concurrency & Circuit Breaker (`src/lib/assistant/{budgetService,safety,language,providerAdapter}.ts`, `src/routes/chat.ts`)**:
   - `POST /api/chat`: Pre-provider sensitive-data protection (`detectSensitiveDataDisclosure`), prompt-injection defense, deterministic FAQ short-circuit, server-bound session key (`ipHash` / HMAC-signed `suvra_chat_sid` cookie with `allowCredentials: true`), single-batch atomic reservation (`DB.batch()`), live pre-dispatch kill-switch & version fencing, stateless secret sanitization, unconditional INR commercial/guarantee validation, `URL`-parsed link sanitization, and persistent D1 circuit breaker on sustained failures/overshoots.
4. **Zero-Transcript Privacy & Owner/Editor Governance (`src/routes/adminAssistant.ts`, `src/routes/adminAiKnowledge.ts`)**:
   - Zero raw visitor messages or replies persisted in D1, R2, `localStorage`, or `sessionStorage`.
   - Full Zero Trust Owner/Editor RBAC across `/api/admin/assistant*` and `/api/admin/ai-knowledge*` with immutable revisions and audit events.
5. **Hardened Frontend Integration (`src/services/assistantClient.ts`, `src/components/chatbot/Assistant{Provider,Header,Panel}.tsx`)**:
   - Strict runtime DTO validation (`parseValidatedChatResponse`), `getAllKnownPublicRoutes()` action allowlist, distinction between `429 RATE_LIMITED` (`Retry-After`) and `429 AI_QUOTA_EXHAUSTED`, honest mode labeling (`Local AI Simulation` vs `Workers AI` vs `Quick Answers`), conditional Turnstile widget support, race-guarded conversation reset preserving quota exhaustion, and `VITE_ENABLE_ASSISTANT_AI="false"` default (`0` network calls).

---

## 2. Clean Default Baseline Posture

| Control | Default Verified State |
|---|---|
| Frontend `VITE_ENABLE_ASSISTANT_AI` | `"false"` (`0` calls to `/api/chat`) |
| Worker `ENABLE_ASSISTANT_AI` | `"false"` |
| Worker `ASSISTANT_PROVIDER_MODE` | `"disabled"` (`synthetic_local` blocked outside `APP_ENV="local"`) |
| D1 `assistant_config.ai_backend_enabled` | `0` (DB kill switch OFF) |
| D1 `assistant_circuit_breaker.state` | `'closed'` (`0` consecutive failures) |
| Remote `staging` & `production` bindings | `d1_databases: []`, `r2_buckets: []`, all activation flags `"false"` |
| Pricing publication (`pricing_configs`) | `14 / 14` rows `unpublished`, `starting_price = NULL` (`Custom Pricing` INR) |
| Published `ai_knowledge_entries` | `20` verified baseline entries |
