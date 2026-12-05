# Phase B07 Implementation Requirements — Live Suvra AI Assistant

**Company**: Suvra Technologies  
**Baseline Commit**: `7aa042bd6aaaf85b3d33b4edaba476bff3695e21` (Phase B06 verified)  
**Target Stack**: Cloudflare Workers + Hono + TypeScript + D1 + Drizzle ORM + Zod + Cloudflare Workers AI (Local Synthetic Test Mode & Verified Free-Tier Model Catalog)  

---

## 1. Authoritative Objectives (`B07.1` – `B07.8`)

1. **Multilingual Deterministic FAQ + Grounded AI Architecture**:
   - Serve **English (`en`)**, **Hindi (`hi` — Devanagari)**, and **Hinglish (`hinglish`)** visitors cleanly.
   - Intercept common brand, founder, contact, service catalog, pricing-policy (`Custom Pricing` / `INR`), and prompt-injection queries deterministically at **0 Neurons** before invoking AI inference.
   - Ground AI responses strictly on published `ai_knowledge_entries` and verified corporate/service summaries, pairing published `is_published = 1 AND pricing_status = 'approved'` INR pricing only when explicitly enabled and approved.
2. **Official Cloudflare Workers AI Catalog & Synthetic Local Testing**:
   - Verified against official Cloudflare Workers AI pricing documentation (`developers.cloudflare.com/workers-ai/platform/pricing/`):
     - Free tier: **10,000 Neurons/day** (resets daily at `00:00 UTC`).
     - `@cf/meta/llama-3.1-8b-instruct-fp8-fast`: `4,119` Neurons / 1M input tokens, `34,868` Neurons / 1M output tokens (primary default candidate).
     - `@cf/meta/llama-3.2-3b-instruct`: `4,625` Neurons / 1M input tokens, `30,475` Neurons / 1M output tokens.
     - `@cf/meta/llama-3.2-1b-instruct`: `2,457` Neurons / 1M input tokens, `18,252` Neurons / 1M output tokens.
   - Implement clean `CloudflareWorkersAiProvider` alongside an explicitly labeled local-only `SyntheticLocalAssistantProvider` (`ASSISTANT_PROVIDER_MODE="synthetic_local"`, strictly blocked outside `APP_ENV="local"`).
3. **Zero-Transcript Privacy, Safety & Injection Defense**:
   - **Never** persist raw visitor chat messages, assistant replies, or conversation transcripts in D1, R2, `localStorage`, or `sessionStorage`.
   - Block/deflect prompt-injection attempts and probes for system instructions, secrets, `.env` vars, internal drafts, unpublished pricing, private R2 documents, enquiries PII, or audit logs.
   - Validate outbound responses against secret/PII leakage, unapproved `$`/USD pricing, HTML/XSS injection, and external URL hallucination; sanitize suggested actions to verified internal routes and `wa.me/917281921311`.
4. **Atomic Quota Reservation, Budgets & Kill Switch**:
   - Reserve daily request & Neuron capacity **atomically inside D1 before inference** (`UPDATE ... WHERE ai_request_count < max AND (neurons_estimated + reserved) <= max_neurons`), preventing concurrent race overruns.
   - Enforce `maxInputChars: 500`, `maxContextTurns: 4`, `maxOutputTokens: 450`, `maxSessionAiRequests: 10 / 600s`, `dailyAiBudgetRequests: 500`, `dailyNeuronBudget: 8000`, and `requestTimeoutMs: 12000`.
   - Apply conservative Neuron accounting on timeouts/errors and degrade seamlessly to deterministic FAQ fallback (`HTTP 429 AI_QUOTA_EXHAUSTED` or safe fallback).
   - Maintain DB-backed emergency kill switch `assistant_config.ai_backend_enabled = 0`.
5. **Zero Trust Admin & Knowledge APIs (`/api/admin/assistant*`, `/api/admin/ai-knowledge*`)**:
   - Strict Owner/Editor RBAC: Editors may inspect assistant metrics/entries and draft/submit knowledge revisions; Owners control kill switch, budgets/model config, knowledge approval, publication, unpublication, and archival.
   - Immutable revision history (`ai_knowledge_revisions`) and full `'assistant'` audit trails (`audit_logs`).
6. **Existing ST-Branded Frontend Chatbot Integration & Clean Baseline**:
   - Integrate directly into `SuvraAssistant` (`src/config/assistant.ts`, `src/services/assistantClient.ts`, `src/services/faqEngine.ts`, `src/components/chatbot/*`) with zero duplicate chat UI.
   - Keep `VITE_ENABLE_ASSISTANT_AI="false"`, `ENABLE_ASSISTANT_AI="false"`, `assistant_config.ai_backend_enabled = 0`, all `14` pricing rows unpublished, and zero remote provisioning active in the final verified baseline.
