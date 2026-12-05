# B07 Post-Implementation Security Audit & Hardening Report — Suvra Technologies

**Date**: `2026-12-05`  
**Audited Baseline**: Commit `82d1dac9a32466f865fd1a27dacb24a9ac4eb95f` / GitHub Actions CI run `47504658124`  
**Audit Scope**: Independent source-code security, concurrency, accounting, knowledge grounding, frontend integration, CI gate, and dependency audit of Phase **B07 (Live Suvra AI Assistant)** across `workers/suvra-api/` and `src/`.  
**Verification Boundary**: All fixes verified locally via D1/Miniflare Vitest suites (`85/85`), frontend unit tests (`4/4`), Playwright Chromium E2E suites (`B04`–`B07` + `58`-route sweep), and Wrangler bundle dry-runs using `SyntheticLocalAssistantProvider`. Remote Cloudflare Workers AI (`env.AI.run()`) and cloud provisioning remain disabled and deferred.

---

## 1. Executive Audit Summary (`H01`–`H07`)

Following completion of the baseline B07 implementation, an independent code review identified atomic accounting, quota-bypass, concurrency, PII/commercial validation, CMS grounding, frontend DTO/badge honesty, and CI workflow gaps. All seven workstreams (`H01`–`H07`) have now been corrected, expanded with `0005_fearless_tomas.sql` (`22` total D1 tables), covered by adversarial regression suites (`b07-assistant-hardening.test.ts` + `src/__tests__/assistantHardening.test.ts`), and re-verified locally end-to-end.

---

## 2. Detailed Findings, Root Causes & Implemented Corrections

### H01 — Atomic Budget Reservation & Strictly Idempotent Settlement
- **Finding**: Pre-invocation reservation executed multiple sequential queries that could leave partial state on mid-flight rejection, and duplicate settlement callbacks could increment `assistant_usage_logs` daily counters twice.
- **Correction**:
  - Updated `D1AssistantBudgetService.reserveBudgetAndSession()` (`workers/suvra-api/src/lib/assistant/budgetService.ts`) to execute daily quota, concurrency lease check, session sliding-window increment, and `assistant_budget_reservations` insertion cleanly inside an atomic `DB.batch()` sequence.
  - Added conditional transition locking (`WHERE request_id = ? AND status = 'reserved'`) before applying any counter delta to `assistant_usage_logs` inside `settleSuccess()` and `settleTimeoutOrFailure()`. Verified idempotency in `b07-assistant-hardening.test.ts` Test #1.

### H02 — Conservative Neuron Accounting & Fail-Closed Model Validation
- **Finding**: Unknown model IDs silently fell back to default pricing calculations, unverified character heuristics refunded reserved headroom on success, and actual overshoots were clamped at `reserved * 2` without persistent alerting.
- **Correction**:
  - Added `resolveModelSpecStrict()` & `calculateNeuronsStrict()` (`workers/suvra-api/src/lib/assistant/models.ts`) enforcing strict allowlist matching alongside SQLite `CHECK (active_model_id IN (...))` constraints.
  - Chat route rejects unverified models directly to grounded FAQ fallback + `ASSISTANT_UNKNOWN_MODEL_BLOCKED` audit logs (`b07-assistant-hardening.test.ts` Test #2).
  - Success settlement retains full `reservedNeurons` whenever provider-confirmed usage telemetry is absent (`providerConfirmedNeurons === null`), and records overshoots (`accountingDiscrepancy = 1`) via `ASSISTANT_ACCOUNTING_DISCREPANCY` while escalating persistent circuit breaker state.

### H03 — Server-Bound Session Identity, Concurrency Leases, Pre-Dispatch Fencing & Circuit Breaker
- **Finding**: Including visitor-supplied `conversationId` inside `deriveSessionKeyHash()` allowed one-click quota bypasses via `Reset conversation`. Missing concurrency leases, pre-dispatch fencing, and persistent failure circuit breakers exposed free-tier capacity to parallel burst races.
- **Correction**:
  - Excluded caller `conversationId` from `deriveSessionKeyHash()`, binding session limits strictly to `ipHash`, HMAC-signed HTTP-only `suvra_chat_sid` cookie (`Path=/api/chat`), or a shared anonymous fallback (`anon-no-ip`). Enabled `allowCredentials: true` on `public.chat` in `routes.ts` so cross-origin browsers with `credentials: 'include'` accept and present the signed cookie cleanly.
  - Added D1 concurrency lease enforcement (`assistant_config.max_concurrent_ai`, default `5`, `lease_expires_at`, expired lease reclamation without Neuron refund) returning distinct `429 RATE_LIMITED` (`Retry-After: 5`).
  - Added live pre-dispatch kill-switch & `configVersion` re-check (`verifyLivePreDispatchGate`) + clean release (`releasePreDispatch`), and created the `22`nd D1 table **`assistant_circuit_breaker`** (`0005_fearless_tomas.sql`) opening automatically after consecutive provider failures or Neuron accounting overshoots (`b07-assistant-hardening.test.ts` Test #3).

### H04 — Sensitive-Data Protection, Unconditional INR Checks, Stateless Regexes & URL Hygiene
- **Finding**: No pre-provider guard caught visitors pasting passwords/OTPs/API keys/payment cards/Aadhaar/PAN/UPI; INR commercial validation skipped once `>= 1` service published pricing; `/g` regexes carried stateful `lastIndex`; outbound URL allowlists included hardcoded `suvra.tech`.
- **Correction**:
  - Added pre-provider `detectSensitiveDataDisclosure()` (`safety.ts`) covering English, Hindi, and Hinglish credentials, OTPs, private keys, tokens, Luhn-validated card numbers, PAN/Aadhaar, and UPI/bank identifiers (`0` Neurons).
  - Removed `/g` flags from `OUTBOUND_SECRET_PATTERNS`, implemented unconditional `extractCommercialInrAmounts()` + discount/guarantee detection across all AI responses even when published pricing exists, parsed URLs strictly via `new URL(...)`, and removed `suvra.tech` (`b07-assistant-hardening.test.ts` Test #4).

### H05 — Grounded Knowledge Source Provenance, `enablePublicCmsApi` Gating & Prompt Isolation
- **Finding**: `chat.ts` queried published articles/case studies directly without checking `config.enablePublicCmsApi`; dynamic `ai_knowledge_entries` lacked live CMS/authorization linkage checks; combined prompt bytes lacked a global hard cap.
- **Correction**:
  - Gated article & case-study grounding queries cleanly behind `config.enablePublicCmsApi` in `chat.ts`.
  - Added `source_type`, `source_id`, `source_revision_id`, and `client_authorization_id` columns on `ai_knowledge_entries` & `ai_knowledge_revisions` (`0005_fearless_tomas.sql`), verifying live CMS publication status and verified/unrevoked/non-expired `client_authorizations` fail-closed inside `aiKnowledgeRepository.listPublishedForGrounding()`.
  - Escaped retrieved text inside `<verified_reference_data>` tags and bounded complete provider prompt arrays within `MAX_TOTAL_PROMPT_TOKENS = 3600` and `MAX_TOTAL_PROMPT_BYTES = 14000` (`b07-assistant-hardening.test.ts` Test #5).

### H06 — Strict Frontend DTO Validation, Honest Mode Badges, Turnstile Readiness & Reset Guard
- **Finding**: Malformed responses could degrade misleadingly; `429` transient concurrency/rate limits conflated with permanent quota exhaustion; header claimed `Workers AI` even under local synthetic simulation; `resetConversation` allowed client pacing confusion.
- **Correction**:
  - Enforced strict runtime validation (`parseValidatedChatResponse`), verified route allowlisting (`validateSuggestedActions` via `getAllKnownPublicRoutes()`), distinct `RATE_LIMITED` vs `AI_QUOTA_EXHAUSTED` handling honoring `Retry-After`, conditional Turnstile widget lifecycle in `AssistantPanel.tsx`, race-guarded `conversationEpochRef` preserving session quota across resets, and strictly truthful header badges (`Local AI Simulation` for `synthetic_local`, `Workers AI` solely for `workers_ai`, `AI + FAQ Ready` initial enabled state, `Quick Answers` otherwise). Covered in `src/__tests__/assistantHardening.test.ts` & `scripts/verify-b07-e2e.mjs`.

### H07 — CI Workflow Gates, Regression Coverage & Clean Baseline Verification
- **Correction**:
  - Updated `.github/workflows/ci.yml` to run `bun test src/__tests__`, assert `VITE_ENABLE_ASSISTANT_AI="false"` in `.env.example`, verify `wrangler.jsonc` default AI disabled flags, apply `0000-0005` D1 migrations idempotently, verify `assistant_config.ai_backend_enabled = 0`, and run explicit B07 test suites.

---

## 3. Residual Risk & Dependency Audit Status

- **Root & Worker Production Dependencies**: `0` vulnerabilities (`bun audit` across 151 root packages; `bun --cwd=workers/suvra-api audit --prod` across 4 runtime packages).
- **Upstream Dev-Tooling Advisories**: `bun --cwd=workers/suvra-api audit` reports two dev-only transitive advisories (`esbuild <=0.24.2` moderate `GHSA-67mh-4wv8-2f99`; `ws@8.21.0` high `GHSA-37g9-w4hg-h9qr` in `drizzle-kit` / `wrangler` / `@cloudflare/vitest-plugin > miniflare`). Neither dependency is bundled into the Cloudflare Worker runtime or frontend `dist/`. CI continues enforcing strict failure on production runtime advisories (`--prod --audit-level=moderate`) while logging upstream dev-tooling notice output.
- **Remote Cloudflare Execution**: Live `CloudflareWorkersAiProvider` execution (`env.AI.run()`), remote D1/R2 bindings, and Cloudflare Turnstile siteverify round-trips remain intentionally deferred until authorized cloud provisioning.
