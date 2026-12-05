# Suvra AI Assistant Architecture — "Your Technology Guide"

This document outlines the architecture, brand rules, multilingual FAQ engine, future Cloudflare Workers AI contract, free-tier cost controls, and security guardrails for **Suvra AI Assistant**.

## 1. Visual Identity & Official Brand Asset Enforcement

- **Brand Emblem**: Uses exclusively the immutable Option 4 ST transparent PNG symbol (`/brand/logos/symbol-transparent.png`, backed up at `/Suvra-Technologies-Brand-Assets/`).
- **Components**:
  - `AssistantLauncher.tsx`: Circular Midnight Navy (`#0A192F` / `#071426`) floating button with crisp ST symbol and a lightweight surrounding SVG orbital ring (`motion.svg`). Accessible tooltip reads `"Ask Suvra AI"`.
  - `AssistantHeader.tsx`: Displays ST symbol, `"Suvra AI Assistant"`, `"Your Technology Guide"`, and an honest live mode pill (`"Quick Answers"` by default or when degraded/kill-switched/quota-exhausted; `"Workers AI"` only when live opt-in backend AI is active), plus **Reset Conversation** and **Close** controls.
  - `AssistantPanel.tsx`: Floating panel (`380px–420px` wide on desktop) / bottom sheet on mobile with auto-focus on open, `Escape` key dismissal restoring focus to `AssistantLauncher`, multiline `ChatInput` (`Enter` sends, `Shift+Enter` adds a newline, `500`-character limit), `SuggestedQuestions`, `ChatMessage` bubble actions (internal React Router route buttons + WhatsApp enquiry handoff), and privacy footer (`Powered by Suvra Technologies` + `/privacy-policy`).
- **Coordinated Bottom-Right Stack (`Layout.tsx`)**: Renders `BackToTop` (scroll-revealed) -> `FloatingWhatsApp` (`#25D366`, authentic white glyph, hover/focus tooltip `"Chat with Suvra Technologies on WhatsApp"`, `wa.me/917281921311`) -> `AssistantLauncher` cleanly above footer safe areas across all routes.
- **No Deceptive UI**: Zero fake unread notification dots, zero fake "online" availability claims, and zero auto-opening modal popups.

## 2. Deterministic Multilingual FAQ Engine (`src/services/faqEngine.ts` & Worker `faqRouter.ts`)

In the default static phase (`VITE_ENABLE_ASSISTANT_AI="false"`), all queries execute instantaneously client-side with `0` API calls and `0` Neurons:

- **Single Source of Truth**: Client reads `src/data/assistantKnowledge.ts` (`SITE_CONFIG`, `14` services, `10` industries, `7` process phases, `13` tech stack items, and `getPublicServicePricing()`). When backend AI is enabled (`POST /api/chat`), the Worker queries strictly published D1 `ai_knowledge_entries` (`20` baseline seeded items), published `cms_articles`/`cms_case_studies`, and `is_published = 1 AND pricing_status = 'approved'` INR pricing.
- **Language Support**: Understands and responds cleanly in:
  - **English (`en`)**
  - **Hindi (`hi` — Devanagari script)** (e.g. `वेबसाइट`, `मोबाइल ऐप`, `संपर्क`, `कीमत`, `ऑटोमेशन`)
  - **Hinglish (`hinglish` — Romanized Hindi)** (e.g. `Mujhe mobile app banwana hai`, `website kitne me banegi`, `suvra kya karta hai`)
- **Project Planning Handoff**: Multi-step requirement queries (`"Help me plan my project"`, `"I need custom software"`) guide users toward structured scoping and offer one-click navigation to `/start-a-project`, `/contact`, or prefilled WhatsApp chat.
- **Honest Fallback**: Out-of-scope, unverified, or unknown topics return the approved fallback (`"I can help with information about Suvra Technologies and our services. For more specific assistance, please contact our team."`) alongside contact links.

## 3. Cloudflare Workers AI Contract (`B07 Implemented Locally — Opt-In Disabled by Default`)

- **Feature Gate**: Controlled via `ASSISTANT_REMOTE_AI_ENABLED` (`VITE_ENABLE_ASSISTANT_AI === 'true' && Boolean(VITE_API_BASE_URL)`). Defaults strictly to `"false"`.
- **Endpoint**: `POST ${VITE_API_BASE_URL}/api/chat` (`workers/suvra-api/src/routes/chat.ts`) accepting `ChatApiRequest` (`message`, `conversationId`, `language`, `currentPage`, `limitedConversationContext` capped at last 4 turns, optional `turnstileToken`) and returning `{ success: true, data: ChatApiResponse }` (unwrapped transparently by `src/services/assistantClient.ts`).
- **Dual Provider Adapter (`providerAdapter.ts`)**:
  - `CloudflareWorkersAiProvider` wraps `env.AI.run()` with approved models in `VERIFIED_WORKERS_AI_MODELS` (`@cf/meta/llama-3.1-8b-instruct-fp8-fast` default, plus `llama-3.2-3b-instruct` and `llama-3.2-1b-instruct`).
  - `SyntheticLocalAssistantProvider` (`ASSISTANT_PROVIDER_MODE="synthetic_local"`) enables local Worker + E2E browser testing without network calls or remote charges and is strictly rejected outside `APP_ENV="local"`.

## 4. Free-Tier Cost Controls & Security Guardrails

1. **Deterministic FAQ-First Interception**: Greetings, founder/`SUVRIXA` facts, headquarters/contact details, general service catalogs, and `Custom Pricing` INR inquiries return `mode: 'faq'` at **0 Neurons** before any budget reservation.
2. **Atomic D1 Reservation, Conservative Accounting & Caps (`D1AssistantBudgetService`)**:
   - `maxInputChars: 500`, `maxOutputTokens: 450`, `maxContextTurns: 4`, `requestTimeoutMs: 12000`
   - `maxSessionAiRequests: 10` per `600s` sliding window (`assistant_session_windows` using daily salted `SHA-256` session hashes)
   - `dailyAiBudgetRequests: 500` & `dailyNeuronBudget: 8000` (`80%` margin inside Cloudflare's `10,000` Neurons/day free tier)
   - **Conservative Timeout/Error Accounting**: Failed or `12s` timed-out invocations retain worst-case reserved Neurons against daily caps while degrading immediately to grounded FAQ fallback.
   - **Graceful Quota & Kill-Switch Fallback**: On `429 AI_QUOTA_EXHAUSTED`, network failure, or DB kill switch (`assistant_config.ai_backend_enabled = 0`), the UI updates the header badge to `Quick Answers` and continues answering via deterministic FAQ.
3. **Security & Zero-Transcript Privacy**:
   - **Zero Persisted Chat Transcripts**: Visitor prompts and assistant replies stay strictly in React memory (`AssistantProvider.tsx`) and are never written to D1, R2, `localStorage`, or `sessionStorage`.
   - **XSS & Output Sanitization**: `sanitizeAssistantOutput()` strips raw HTML, `$`/USD pricing leaks, env secrets, and unapproved external URLs; `ChatMessage.tsx` renders pure React text nodes.
   - **Prompt-Injection & Secret Guardrails**: `detectPromptInjectionAttempt()` blocks prompt overrides, tag spoofing, secret/DB extraction, and multi-turn context poisoning at `0` Neurons (`audit_logs` records metadata counters only). See [`AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md`](./AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md), [`WORKERS-AI-MODEL-AND-BUDGET-POLICY.md`](./WORKERS-AI-MODEL-AND-BUDGET-POLICY.md), [`MULTILINGUAL-ASSISTANT-POLICY.md`](./MULTILINGUAL-ASSISTANT-POLICY.md), and [`AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md`](./AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md).

