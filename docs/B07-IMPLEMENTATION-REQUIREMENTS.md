# Phase B07 Implementation Requirements — Live Suvra AI Assistant

**Company**: Suvra Technologies  
**Baseline Commit**: `7aa042bd6aaaf85b3d33b4edaba476bff3695e21` (Phase B06 verified)  
**Post-Audit Hardening Baseline**: `82d1dac9a32466f865fd1a27dacb24a9ac4eb95f` (`H01`–`H07` hardened)  
**Target Stack**: Cloudflare Workers + Hono + TypeScript + D1 + Drizzle ORM + Zod + Cloudflare Workers AI (Local Synthetic Test Mode & Verified Free-Tier Model Catalog)  

---

## 1. Authoritative Objectives (`B07.1` – `B07.8` + `H01`–`H07` Hardening)

1. **Multilingual Deterministic FAQ + Grounded AI Architecture**:
   - Serve **English (`en`)**, **Hindi (`hi` — Devanagari)**, and **Hinglish (`hinglish`)** visitors cleanly.
   - Intercept common brand, founder, contact, service catalog, pricing-policy (`Custom Pricing` / `INR`), sensitive-data disclosures, and prompt-injection queries deterministically at **0 Neurons** before invoking AI inference.
   - Enforce `enablePublicCmsApi` gating when sourcing dynamic articles/case studies, enforce `client_authorizations` active non-revoked/non-expired checks on grounded knowledge & case studies, and isolate sanitized reference facts inside `<verified_reference_data>` prompt tags (`MAX_TOTAL_PROMPT_TOKENS = 3600`, `MAX_TOTAL_PROMPT_BYTES = 14000`).
2. **Official Cloudflare Workers AI Catalog & Synthetic Local Testing**:
   - Verified against official Cloudflare Workers AI pricing documentation (`developers.cloudflare.com/workers-ai/platform/pricing/`):
     - Free tier: **10,000 Neurons/day** (resets daily at `00:00 UTC`).
     - `@cf/meta/llama-3.1-8b-instruct-fp8-fast`: `4,119` Neurons / 1M input tokens, `34,868` Neurons / 1M output tokens (primary default candidate).
     - `@cf/meta/llama-3.2-3b-instruct`: `4,625` Neurons / 1M input tokens, `30,475` Neurons / 1M output tokens.
     - `@cf/meta/llama-3.2-1b-instruct`: `2,457` Neurons / 1M input tokens, `18,252` Neurons / 1M output tokens.
   - Reject unapproved model IDs fail-closed (`resolveModelSpecStrict`) rather than falling back silently.
   - Implement clean `CloudflareWorkersAiProvider` alongside an explicitly labeled local-only `SyntheticLocalAssistantProvider` (`ASSISTANT_PROVIDER_MODE="synthetic_local"`, strictly blocked outside `APP_ENV="local"`).
3. **Zero-Transcript Privacy, Sensitive-Data Protection, Safety & Injection Defense**:
   - **Never** persist raw visitor chat messages, assistant replies, or conversation transcripts in D1, R2, `localStorage`, or `sessionStorage`.
   - Intercept passwords, OTPs, API keys, tokens, Aadhaar, PAN, UPI, bank details, and Luhn-validated payment card numbers via pre-provider `detectSensitiveDataDisclosure()` (`0` Neurons).
   - Run unconditional commercial INR / guarantee / discount sanitization on every AI response regardless of whether pricing publication is enabled, use stateless non-`/g` regexes for outbound secret blocking, validate URLs via `new URL(...)`, and remove hardcoded unverified domains (`suvra.tech`).
4. **Atomic Quota Reservation, Concurrency Leases, Live Fencing & Circuit Breaker**:
   - Reserve daily request, conservative Neuron capacity (`PROMPT_TEMPLATE_OVERHEAD_TOKENS` + UTF-8 prompt bytes + `maxOutputTokens`), session windows, and concurrency leases (`maxConcurrentAi`) atomically inside `DB.batch()` before inference.
   - Bind visitor session hashes to HMAC-signed HTTP-only cookie (`suvra_chat_sid`) / `ipHash` / shared anonymous bucket — never caller-controlled `conversationId`.
   - Guarantee strictly idempotent usage settlement (re-settling a reservation never double-increments usage counters), never refund unverified estimated headroom, detect post-call Neuron overshoot explicitly into `audit_logs`, and open `assistant_circuit_breaker` on repeated failures or overshoots.
   - Re-verify live kill switch and `config.version` immediately before provider invocation (`verifyLivePreDispatchGate`), cleanly releasing unused reservations on race abort.
   - Separate transient `429 RATE_LIMITED` (`Retry-After`) from `429 AI_QUOTA_EXHAUSTED`.
5. **Zero Trust Admin & Knowledge APIs (`/api/admin/assistant*`, `/api/admin/ai-knowledge*`)**:
   - Strict Owner/Editor RBAC: Editors may inspect assistant metrics/entries and draft/submit knowledge revisions; Owners control kill switch, budgets/concurrency/model config, knowledge approval, publication, unpublication, and archival.
   - Record provenance links (`sourceType`, `sourceId`, `sourceRevisionId`, `clientAuthorizationId`), immutable revision history (`ai_knowledge_revisions`), and full `'assistant'` audit trails (`audit_logs`).
6. **Existing ST-Branded Frontend Chatbot Integration & Clean Baseline**:
   - Integrate directly into `SuvraAssistant` (`src/config/assistant.ts`, `src/services/assistantClient.ts`, `src/services/faqEngine.ts`, `src/components/chatbot/*`) with strict runtime DTO validation, verified route allowlisting (`getAllKnownPublicRoutes()`), honest mode labels (`Local AI Simulation`, `Workers AI`, `AI + FAQ Ready`, `Quick Answers`), conditional Turnstile widget support (`VITE_TURNSTILE_SITE_KEY`), and race-guarded conversation reset preserving quota state.
   - Keep `VITE_ENABLE_ASSISTANT_AI="false"`, `ENABLE_ASSISTANT_AI="false"`, `ASSISTANT_PROVIDER_MODE="disabled"`, `assistant_config.ai_backend_enabled = 0`, all `14` pricing rows unpublished, and zero remote provisioning active in the final verified baseline.
