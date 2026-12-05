# Suvra AI Assistant Architecture — "Your Technology Guide"

This document outlines the architecture, brand rules, multilingual FAQ engine, future Cloudflare Workers AI contract, free-tier cost controls, and post-audit security guardrails (`H01`–`H07`) for **Suvra AI Assistant**.

## 1. Visual Identity & Official Brand Asset Enforcement

- **Brand Emblem**: Uses exclusively the immutable Option 4 ST transparent PNG symbol (`/brand/logos/symbol-transparent.png`, backed up at `/Suvra-Technologies-Brand-Assets/`).
- **Components**:
  - `AssistantLauncher.tsx`: Circular Midnight Navy (`#0A192F` / `#071426`) floating button with crisp ST symbol and a lightweight surrounding SVG orbital ring (`motion.svg`). Accessible tooltip reads `"Ask Suvra AI"`.
  - `AssistantHeader.tsx`: Displays ST symbol, `"Suvra AI Assistant"`, `"Your Technology Guide"`, and a strictly truthful live mode label (`"Quick Answers"` by default or when degraded/kill-switched/quota-exhausted; `"AI + FAQ Ready"` when opt-in backend is enabled before the first server-confirmed response; `"Local AI Simulation"` when `executionProvenance === 'synthetic_local'`; and `"Workers AI"` exclusively when `executionProvenance === 'workers_ai'`), plus **Reset Conversation** and **Close** controls.
  - `AssistantPanel.tsx`: Floating panel (`380px–420px` wide on desktop) / bottom sheet on mobile with auto-focus on open, `Escape` key dismissal restoring focus to `AssistantLauncher`, multiline `ChatInput` (`Enter` sends, `Shift+Enter` adds a newline, `500`-character limit), `SuggestedQuestions`, `ChatMessage` bubble actions (verified SPA route buttons allowlisted via `getAllKnownPublicRoutes()` + WhatsApp enquiry handoff), conditional Cloudflare Turnstile widget (`VITE_TURNSTILE_SITE_KEY`), and privacy footer (`Powered by Suvra Technologies` + `/privacy-policy`).
- **Coordinated Bottom-Right Stack (`Layout.tsx`)**: Renders `BackToTop` (scroll-revealed) -> `FloatingWhatsApp` (`#25D366`, authentic white glyph, hover/focus tooltip `"Chat with Suvra Technologies on WhatsApp"`, `wa.me/917281921311`) -> `AssistantLauncher` cleanly above footer safe areas across all routes.
- **No Deceptive UI**: Zero fake unread notification dots, zero fake "online" availability claims, and zero auto-opening modal popups.

## 2. Deterministic Multilingual FAQ Engine (`src/services/faqEngine.ts` & Worker `faqRouter.ts`)

In the default static phase (`VITE_ENABLE_ASSISTANT_AI="false"`), all queries execute instantaneously client-side with `0` API calls and `0` Neurons:

- **Single Source of Truth**: Client reads `src/data/assistantKnowledge.ts` (`SITE_CONFIG`, `14` services, `10` industries, `7` process phases, `13` tech stack items, and `getPublicServicePricing()`). When backend AI is enabled (`POST /api/chat`), the Worker queries strictly published D1 `ai_knowledge_entries` (`20` baseline seeded items verified against publication and active `client_authorizations`), published `cms_articles`/`cms_case_studies` (only when `ENABLE_PUBLIC_CMS_API="true"`), and `is_published = 1 AND pricing_status = 'approved'` INR pricing (only when `ENABLE_PRICING_PUBLICATION="true"`).
- **Language Support**: Understands and responds cleanly in:
  - **English (`en`)**
  - **Hindi (`hi` — Devanagari script)** (e.g. `वेबसाइट`, `मोबाइल ऐप`, `संपर्क`, `कीमत`, `ऑटोमेशन`)
  - **Hinglish (`hinglish` — Romanized Hindi)** (e.g. `Mujhe mobile app banwana hai`, `website kitne me banegi`, `suvra kya karta hai`)
- **Project Planning Handoff**: Multi-step requirement queries (`"Help me plan my project"`, `"I need custom software"`) guide users toward structured scoping and offer one-click navigation to `/start-a-project`, `/contact`, or prefilled WhatsApp chat.
- **Honest Fallback**: Out-of-scope, unverified, or unknown topics return the approved fallback (`"I can help with information about Suvra Technologies and our services. For more specific assistance, please contact our team."`) alongside contact links.

## 3. Cloudflare Workers AI Contract (`B07 Implemented Locally — Opt-In Disabled by Default`)

- **Feature Gate**: Controlled via `ASSISTANT_REMOTE_AI_ENABLED` (`VITE_ENABLE_ASSISTANT_AI === 'true' && Boolean(VITE_API_BASE_URL)`). Defaults strictly to `"false"`.
- **Endpoint**: `POST ${VITE_API_BASE_URL}/api/chat` (`workers/suvra-api/src/routes/chat.ts`) accepting `ChatApiRequest` (`message`, `conversationId`, `language`, `currentPage`, `limitedConversationContext` capped at last 4 turns, optional `turnstileToken`) with `credentials: 'include'` (supporting HMAC-signed `suvra_chat_sid` session binding), and returning `{ success: true, data: ChatApiResponse }` validated strictly at runtime by `parseValidatedChatResponse()`.
- **Dual Provider Adapter (`providerAdapter.ts`)**:
  - `CloudflareWorkersAiProvider` wraps `env.AI.run()` with approved models in `VERIFIED_WORKERS_AI_MODELS` (`@cf/meta/llama-3.1-8b-instruct-fp8-fast` default, plus `llama-3.2-3b-instruct` and `llama-3.2-1b-instruct`), rejecting unknown models fail-closed.
  - `SyntheticLocalAssistantProvider` (`ASSISTANT_PROVIDER_MODE="synthetic_local"`) enables local Worker + E2E browser testing without network calls or remote charges (`executionProvenance: 'synthetic_local'`) and is strictly rejected outside `APP_ENV="local"`.

## 4. Free-Tier Cost Controls & Security Guardrails

1. **Deterministic Sensitive-Data & FAQ Short-Circuit First (`0` Neurons)**: Pre-provider `detectSensitiveDataDisclosure()` blocks credentials/OTPs/cards/Aadhaar/PAN/UPI/bank numbers, while greetings, brand facts, founder/`SUVRIXA` distinction, headquarters/contact details, single-service specs, and general INR pricing policy return `mode: 'faq'` at `0` Neurons before any budget reservation.
2. **Atomic Batch Reservation, Conservative Accounting, Concurrency Leases & Circuit Breaker (`D1AssistantBudgetService`)**:
   - `maxInputChars: 500`, `maxOutputTokens: 450`, `maxContextTurns: 4`, `maxConcurrentAi: 3`, `requestTimeoutMs: 12000`
   - Bounded server prompt assembly (`MAX_TOTAL_PROMPT_TOKENS = 3600`, `MAX_TOTAL_PROMPT_BYTES = 14000`) wrapping escaped reference entries in `<verified_reference_data>`.
   - `maxSessionAiRequests: 10` per `600s` sliding window (`assistant_session_windows` keyed by server-controlled `ipHash` / HMAC-verified `suvra_chat_sid` cookie — never caller `conversationId`).
   - Single-transaction `DB.batch()` budget + concurrency + session reservation, idempotent completion/failure settlement (never double-counting duplicates and never refunding unverified estimated headroom), live pre-dispatch kill-switch & config-version check, overshoot detection, and `assistant_circuit_breaker` automatic cooldown on repeated failures/overshoots.
   - Distinguishes transient `429 RATE_LIMITED` (`Retry-After`) from `429 AI_QUOTA_EXHAUSTED`; reset preserves session quota counters cleanly (`AssistantProvider.tsx`).
3. **Security & Zero-Transcript Privacy**:
   - **Zero Persisted Chat Transcripts**: Visitor prompts and assistant replies stay strictly in React memory (`AssistantProvider.tsx`) and are never written to D1, R2, `localStorage`, or `sessionStorage`.
   - **Strict Outbound Sanitization**: Stateless secret patterns (no `/g` stateful regex), unconditional INR commercial/discount/guarantee validation (even when >=1 service pricing is published), HTML stripping, `URL`-parsed `sanitizeOutboundUrls()` without `suvra.tech`, and verified SPA route allowlists. See [`AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md`](./AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md), [`WORKERS-AI-MODEL-AND-BUDGET-POLICY.md`](./WORKERS-AI-MODEL-AND-BUDGET-POLICY.md), [`MULTILINGUAL-ASSISTANT-POLICY.md`](./MULTILINGUAL-ASSISTANT-POLICY.md), and [`AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md`](./AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md).
