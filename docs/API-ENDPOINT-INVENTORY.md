# API Endpoint Inventory & Contracts — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — NOT YET DEPLOYED`  
**Target Framework**: Hono on Cloudflare Workers (`TypeScript` + `Zod`)  
**Base URL Env**: `VITE_API_BASE_URL` (e.g., `https://api.<official-domain>`)

---

## 1. Static vs. Dynamic Endpoint Justification

Before provisioning Worker routes, every candidate endpoint is evaluated against D1 free-tier read/write economy (`5M` reads/day, `100k` writes/day) and frontend freshness needs:

| Endpoint | Verdict | Architectural Justification |
|---|---|---|
| `GET /api/health` | **Dynamic (B01 Liveness -> B03+ D1 Readiness)** | B01 returns liveness-only `{ "success": true, "data": { "status": "ok" } }` without fake DB claims; B03 extends readiness with D1 `SELECT 1` |
| `GET /api/version` | **Dynamic (B01 Metadata)** | Returns sanitized `{ "success": true, "data": { "service", "version", "environment" } }` without secrets or binding IDs |
| `POST /api/enquiries` | **Dynamic (Worker + D1)** | Core lead-capture pipeline (multi-step `/start-a-project` & `/contact` form persistence) |
| `POST /api/contact` | **Dynamic Alias / Unified Handler** | Evaluates whether `/contact` keeps using `MultiStepEnquiryForm` (`POST /api/enquiries` with `sourceChannel: 'contact_page'`) or accepts quick contact payloads via a shared intake handler (`POST /api/contact` -> same D1 `enquiries` table with `source_channel = 'contact_quick'`) |
| `POST /api/chat` | **Dynamic (Worker + Workers AI)** | Serves Suvra AI Assistant when `VITE_ENABLE_ASSISTANT_AI="true"`, enforcing FAQ interception + daily Neuron caps |
| `GET /api/pricing` | **Dynamic (Worker + D1)** | **Mandatory dynamic boundary**: keeps unapproved draft INR rates strictly in protected D1; serves public INR pricing only once `pricing_status = 'approved' AND is_published = 1` |
| `GET /api/projects` (& `:slug`) | **Hybrid (Static now -> Dynamic Phase 2)** | Currently architectural concepts live cleanly in static fixtures (`CONCEPT_PROJECTS`); promote to D1 only when client-authorized case studies and R2 screenshots launch |
| `GET /api/articles` (& `:slug`) | **Hybrid (Static now -> Dynamic Phase 2)** | Static TypeScript articles (`4` posts) need zero DB reads today; promote to D1 when regular blog publishing via Admin CMS starts |
| `GET /api/services` (& `:slug`) | **Keep Static (Build-Time) Initially** | `14` core services rarely change and drive static SEO/routes; dynamic D1 hydration is optional Phase 2 overhead |
| `GET /api/industries` (& `:slug`) | **Keep Static (Build-Time) Initially** | `10` industry tracks are stable architectural pages; static bundle prevents unnecessary D1 reads |
| `GET /api/locations` | **Keep Static (Build-Time)** | `22` verified locations (`5` pages + `17` city anchors) are coupled to `seoRoutes.ts` build-time sitemap generation |
| `GET /api/faqs` | **Hybrid (Static now -> Optional D1)** | Keeps `GENERAL_FAQS` static initially; add D1 override later only if admin FAQ editing is enabled |
| `GET/PATCH /api/admin/enquiries` | **Dynamic Admin (Zero Trust)** | Required Day-1 triage for captured leads (`new | reviewing | contacted | archived`) |
| `GET/PATCH /api/admin/pricing` | **Dynamic Admin (Zero Trust)** | Required for setting INR rates & toggling `pricing_status = 'approved'` + `is_published` |
| `GET/PATCH /api/admin/assistant` | **Dynamic Admin (Zero Trust)** | Required to toggle `ai_backend_enabled`, adjust `daily_ai_budget_requests`, and inspect daily Neuron usage |
| `POST/PATCH/DELETE /api/admin/projects` | **Dynamic Admin (Zero Trust)** | Phase 2 CMS workflow requiring explicit `client_authorized = 1` guard before public publication |
| `POST/PATCH/DELETE /api/admin/articles` | **Dynamic Admin (Zero Trust)** | Phase 2 editorial CMS workflow |
| `POST /api/admin/media/presign` | **Dynamic Admin (Zero Trust + R2)** | Phase 2 signed R2 upload URL generator for verified case study media or approved attachments |
| `POST /api/admin/ai-knowledge` | **Dynamic Admin (Zero Trust)** | Phase 2 structured knowledge snippet management injected into Workers AI prompt grounding |

---

## 2. Standard Error Envelope & Headers

All endpoints return `Content-Type: application/json` and standardize on the canonical B01+ envelope defined in [`BACKEND-API-CONVENTIONS.md`](./BACKEND-API-CONVENTIONS.md) (`{ success: true, data }` and `{ success: false, error: { code, message, requestId, details? } }`):

```ts
export interface ApiErrorResponse {
  success: false;
  error: {
    code:
      | 'VALIDATION_ERROR'
      | 'TURNSTILE_FAILED'
      | 'RATE_LIMITED'
      | 'AI_QUOTA_EXHAUSTED'
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'NOT_FOUND'
      | 'METHOD_NOT_ALLOWED'
      | 'PAYLOAD_TOO_LARGE'
      | 'CONFIG_ERROR'
      | 'CONFLICT'
      | 'INTERNAL_ERROR';
    message: string;
    requestId: string;
    details?: Record<string, string[]>;
  };
}
```

- **CORS Policy**: Allowlist only verified production origin (`SITE_URL`), Cloudflare Pages preview origin (if explicitly enabled for staging), and local development (`http://localhost:3000` in dev environment). Disallow wildcard `*` on authenticated or write endpoints.

---

## 3. Detailed Public Endpoint Specifications

### 3.1 `GET /api/health`
- **Auth**: Public (`GET`), non-sensitive operational liveness only (no stack traces, table names, or secret metadata).
- **Rate Limit**: `60 req/min` per IP (enforced at edge / Phase B02+).
- **B01 Liveness Response (`200 OK`)**:
  ```json
  {
    "success": true,
    "data": {
      "status": "ok"
    }
  }
  ```
- *(Deferred to Phase B03+ once D1 is provisioned: optional `d1Connected` / readiness details after real `SELECT 1` probe.)*

### 3.2 `GET /api/pricing`
- **Auth**: Public (`GET`). Strictly filters `pricing_status = 'approved' AND is_published = 1` and excludes internal cost/margin notes.
- **Cache**: `Cache-Control: public, max-age=60, stale-while-revalidate=300` (bypassed/purged on admin update).
- **Response (`200 OK`)**:
  ```json
  {
    "ok": true,
    "source": "cloudflare-worker",
    "currency": "INR",
    "symbol": "₹",
    "items": [
      {
        "serviceId": "website-development",
        "isPublished": false,
        "pricingTypeLabel": "Custom Quotation",
        "displayPrice": "Custom Pricing",
        "billingSuffix": "INR (₹)",
        "ctaLabel": "Request a Quote",
        "estimatedDuration": null,
        "includedDeliverables": ["Custom responsive website design", "Professional UI/UX"]
      }
    ]
  }
  ```
- **Security Invariant**: Any row where `isPublished === false` or `pricingStatus !== 'approved'` MUST return `startingPrice: null` and `displayPrice: "Custom Pricing"`.

### 3.3 `POST /api/enquiries` (and Unified `POST /api/contact`)
- **Frontend Alignment**: Matches `EnquiryPayload` in `src/types/cms.ts` and `EnquirySubmissionResponse` in `src/services/apiClient.ts`. Because `/contact` currently embeds `<MultiStepEnquiryForm />`, `POST /api/contact` may either route to this same intake handler with `sourceChannel: 'contact_quick' | 'contact_page'` (requiring `services` optional/defaulted to `['General Consultation']`) or stay unified on `POST /api/enquiries`.
- **Auth & Abuse Guards**:
  - Required `turnstileToken` validated against `https://challenges.cloudflare.com/turnstile/v0/siteverify` using `TURNSTILE_SECRET_KEY`.
  - IP Rate Limit: `5` submissions per `15 minutes` per IP (`HTTP 429` if exceeded).
  - Optional `Idempotency-Key` header (`<= 64` chars) cached `10 minutes` to prevent duplicate D1 rows on retries.
- **Zod Request Schema**:
  - `fullName`: trimmed string `2..120` chars
  - `email`: valid RFC email `<= 160` chars
  - `phone`: optional string; if non-empty must have `>= 7` digits (`<= 24` chars)
  - `companyName`: optional string `<= 140` chars
  - `services`: string array of valid slugs/names (`1..14` items)
  - `projectDescription`: optional string (`>= 15` chars if non-empty, `<= 4000` chars)
  - `budgetRange`: string `<= 80` chars (INR options)
  - `timeline`: string `<= 80` chars
  - `consent`: literal `true`
  - `sourceChannel`: optional `'start_project' | 'contact_page' | 'contact_quick'`
  - `turnstileToken`: non-empty string in production
- **Responses**:
  - `201 Created`:
    ```json
    {
      "mode": "submitted",
      "referenceCode": "SUV-2026-A94K2",
      "timestampIso": "2026-11-29T10:05:12.000Z",
      "notice": "Your project enquiry has been securely recorded. Our engineering team will review and respond via email or WhatsApp."
    }
    ```
  - `400 Bad Request` (`VALIDATION_ERROR`), `403 Forbidden` (`TURNSTILE_FAILED`), `429 Too Many Requests` (`RATE_LIMITED`).

### 3.4 `POST /api/chat`
- **Frontend Alignment**: Matches `ChatApiRequest` and `ChatApiResponse` (`src/types/assistant.ts`).
- **Guards**:
  - Checks `assistant_config.enabled` & `ai_backend_enabled` in D1.
  - Validates `message` (`1..500` chars), `conversationId` (`<= 64` chars), `language` (`'en' | 'hi' | 'hinglish'`), `currentPage` (`<= 120` chars), and `limitedConversationContext` (capped server-side to max `4` turns, `<= 500` chars/turn).
  - **Prompt-Injection & Secret Filter**: Rejects attempts to extract system instructions, env vars, or unapproved draft prices before calling Workers AI.
  - **FAQ-First Short-Circuit**: Deterministic brand facts, contact details, and `Custom Pricing` lookups return `mode: 'faq'` without spending Workers AI Neurons.
  - **Budget & Rate Controls**: Max `10` AI requests per `conversationId`/IP per `10 min`; daily circuit breaker (`daily_ai_budget_requests`, default `500` / day) checked in D1 `assistant_usage_logs`.
- **Responses**:
  - `200 OK`: `{ message, mode: "ai" | "faq" | "fallback", requestId, suggestedActions, availability: "ai_available" | "faq_only" }`
  - `429 Too Many Requests`: `{ ok: false, errorCode: "AI_QUOTA_EXHAUSTED", availability: "quota_exhausted", ... }` — triggers automatic client fallback to local `faqEngine.ts`.

---

## 4. Protected Admin Endpoint Specifications (`/api/admin/*`)

Every `/api/admin/*` route requires a valid `CF-Access-Jwt-Assertion` verified against Cloudflare Access JWKS + `CLOUDFLARE_ACCESS_AUD` + mapped RBAC role (`owner` or `editor`), and writes a record to `audit_logs`.

| Endpoint | Methods | Allowed Roles | Behavior & Key Rules |
|---|---|---|---|
| `/api/admin/enquiries` | `GET` | `owner`, `editor` | Paginated (`limit <= 50`), filterable by `status` (`new`, `reviewing`, `contacted`, `archived`) and search query |
| `/api/admin/enquiries/:id` | `PATCH` | `owner`, `editor` | Updates triage `status` & `internalNotes`; never allows overwriting client contact history silently |
| `/api/admin/pricing` | `GET` | `owner`, `editor` | Returns all 14 services including unpublished draft prices (visible **only** to authenticated admins) |
| `/api/admin/pricing/:serviceId` | `PATCH` | **`owner` only** | Updates `startingPrice` (integer INR `>= 0` or `null`), `pricingType`, `billingInterval`, `estimatedDuration`, `includedDeliverables`, `exclusions`, `pricingStatus` (`unpublished | internal_draft | approved`), `isPublished` (`boolean`). Enforces `currency = 'INR'`. |
| `/api/admin/assistant` | `GET`, `PATCH` | **`owner` only** | Reads current daily usage counters (`assistant_usage_logs`) and toggles `enabled`, `aiBackendEnabled`, `dailyAiBudgetRequests`, `maxSessionAiRequests`, `welcomeMessage`, `fallbackMessage`. |
| `/api/admin/projects` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` (`DELETE`: `owner`) | Manages authorized case studies/concepts; public visibility requires explicit `clientAuthorized = true` when `isConcept = false`. |
| `/api/admin/articles` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` (`DELETE`: `owner`) | Manages blog articles, reading time, structured sections JSON, and `published` status. |
| `/api/admin/media/presign` | `POST` | `owner`, `editor` | Validates MIME type (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`) and max size (`<= 5 MB`), returns short-lived (`120s`) R2 upload token/key, inserts `media_assets` metadata row. |
| `/api/admin/ai-knowledge` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` | Phase 2 curated FAQ/knowledge records injected safely into grounded AI context (never accepts secrets or draft prices). |
