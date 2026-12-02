# API Endpoint Inventory & Contracts — Suvra Technologies

**Status**: `B01–B04 IMPLEMENTED LOCALLY (PRODUCTION DEPLOYMENT & INTAKE DISABLED BY DEFAULT)`  
**Target Framework**: Hono on Cloudflare Workers (`TypeScript` + `Zod` + `Drizzle ORM`)  
**Base URL Env**: `VITE_API_BASE_URL` (requires `VITE_ENABLE_ENQUIRY_API="true"` for remote enquiry submission)

---

## 1. Static vs. Dynamic Endpoint Justification

Before provisioning Worker routes, every candidate endpoint is evaluated against D1 free-tier read/write economy (`5M` reads/day, `100k` writes/day) and frontend freshness needs:

| Endpoint | Verdict | Architectural Justification |
|---|---|---|
| `GET /api/health` & `GET /api/ready` | **Implemented Locally (B01/B03)** | `GET /api/health` returns liveness `{ success: true, data: { status: "ok" } }`; `GET /api/ready` probes local D1 (`SELECT 1` + schema tables) |
| `GET /api/version` | **Implemented Locally (B01)** | Returns sanitized `{ success: true, data: { service, version, environment } }` without secrets or binding IDs |
| `POST /api/enquiries` | **Implemented Locally (B04 — Disabled by Default)** | Core project intake pipeline (`start_project`), gated behind `ENABLE_ENQUIRY_INTAKE="true"` (`503` when disabled) and `VITE_ENABLE_ENQUIRY_API="true"` |
| `POST /api/contact` | **Implemented Locally (B04 — Disabled by Default)** | Unified general contact handler feeding the same D1 `enquiries` table (`contact_page` / `contact_quick`), permitting `services: []` |
| `POST /api/chat` | **Planned (Phase B05+ Workers AI)** | Serves Suvra AI Assistant when `VITE_ENABLE_ASSISTANT_AI="true"`, enforcing FAQ interception + daily Neuron caps |
| `GET /api/pricing` | **Planned (Phase B05+ Dynamic Boundary)** | Keeps unapproved draft INR rates strictly in protected D1 (`14` rows seeded unpublished); serves public INR pricing only once `pricing_status = 'approved' AND is_published = 1` |
| `GET /api/projects` (& `:slug`) | **Hybrid (Static now -> Dynamic Phase 2)** | Currently architectural concepts live cleanly in static fixtures (`CONCEPT_PROJECTS`); promote to D1 only when client-authorized case studies and R2 screenshots launch |
| `GET /api/articles` (& `:slug`) | **Hybrid (Static now -> Dynamic Phase 2)** | Static TypeScript articles (`4` posts) need zero DB reads today; promote to D1 when regular blog publishing via Admin CMS starts |
| `GET /api/services` (& `:slug`) | **Keep Static (Build-Time) Initially** | `14` core services rarely change and drive static SEO/routes; dynamic D1 hydration is optional Phase 2 overhead |
| `GET /api/industries` (& `:slug`) | **Keep Static (Build-Time) Initially** | `10` industry tracks are stable architectural pages; static bundle prevents unnecessary D1 reads |
| `GET /api/locations` | **Keep Static (Build-Time)** | `22` verified locations (`5` pages + `17` city anchors) are coupled to `seoRoutes.ts` build-time sitemap generation |
| `GET /api/faqs` | **Hybrid (Static now -> Optional D1)** | Keeps `GENERAL_FAQS` static initially; add D1 override later only if admin FAQ editing is enabled |
| `GET /api/admin/enquiries`, `GET /api/admin/enquiries/:id`, `PATCH /api/admin/enquiries/:id/status` | **Implemented Locally (B04 — Zero Trust)** | Protected Owner/Editor lead listing, detail inspection, and optimistic-locked (`expectedVersion`) status triage (`new`, `reviewing`, `contacted`, `archived`, `spam`) |
| `GET/PATCH /api/admin/pricing` | **Planned (Phase B05+ Zero Trust)** | Required for setting INR rates & toggling `pricing_status = 'approved'` + `is_published` |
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

### 3.3 `POST /api/enquiries` & Unified `POST /api/contact` *(Implemented Locally in B04 — See `docs/ENQUIRY-API-CONTRACT.md`)*
- **Frontend Alignment**: Matches `EnquiryPayload` (`src/types/cms.ts`) and `suvraApi.submitEnquiry()` (`src/services/apiClient.ts`). Disabled by default via `ENABLE_ENQUIRY_INTAKE="false"` (`503 SERVICE_UNAVAILABLE`) and `VITE_ENABLE_ENQUIRY_API="false"`.
- **Auth & Abuse Guards**:
  - Single-use `turnstileToken` validated against `https://challenges.cloudflare.com/turnstile/v0/siteverify` (bypassed only in local tests when `ENABLE_DEV_TURNSTILE_BYPASS="true"`).
  - IP Rate Limit: `5` submissions per `15 minutes` per IP (`HTTP 429 RATE_LIMITED`).
  - Required `Idempotency-Key` header (`8..64` URL-safe chars) backed by D1 `reservation_token` fencing and atomic `db.batch` persistence.
- **Canonical Zod Schema (`.strict()`, rejects unexpected admin fields)**:
  - `fullName`: trimmed string `2..120` chars (supports international Unicode names)
  - `email`: valid RFC email `5..160` chars (lowercased server-side)
  - `phone`: optional `string | null`; `7..32` chars (`7..20` digits) when provided
  - `companyName`: optional `string | null` (`<= 160` chars)
  - `services`: deduplicated slugs verified against `VERIFIED_SERVICE_SLUGS` (`>= 1` for `start_project`; `>= 0` for `contact_page`/`contact_quick`)
  - `projectDescription`: optional `string | null` (`15..4000` chars when non-empty)
  - `budgetRange`: INR range label (`required` on `start_project`, defaults to `'Custom Pricing — Request a Quote'` on `/api/contact`)
  - `timeline`: verified option (`Flexible / Exploratory`, `4 – 8 Weeks`, `2 – 4 Months`, `Ongoing Partnership`)
  - `enquiryNoticeAcknowledged`: literal `true`; `processingConsent`: required `true` under `ENQUIRY_PROCESSING_BASIS="consent"`; `marketingConsent`: optional boolean (default `false`); `privacyNoticeVersion`: validated against `ALLOWED_PRIVACY_NOTICE_VERSIONS`
- **Canonical Responses**:
  - `201 Created`:
    ```json
    {
      "success": true,
      "data": {
        "mode": "submitted",
        "referenceCode": "SUV-2026-8F3K7P2M9X",
        "status": "new",
        "timestampIso": "2026-12-01T12:00:00.000Z",
        "notice": "Your enquiry has been received and recorded by Suvra Technologies."
      }
    }
    ```
  - `400` (`VALIDATION_ERROR`), `403` (`FORBIDDEN` / `TURNSTILE_FAILED`), `409` (`CONFLICT`), `413` (`PAYLOAD_TOO_LARGE`), `415` (`UNSUPPORTED_MEDIA_TYPE`), `429` (`RATE_LIMITED`), `503` (`SERVICE_UNAVAILABLE`).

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
| `/api/admin/enquiries` | `GET` | `owner`, `editor` | **Implemented Locally (B04)**: Paginated (`limit <= 50`), filterable by `status` (`new`, `reviewing`, `contacted`, `archived`, `spam`); returns minimal projection without `projectDescription`/`internalNotes`/`phone` |
| `/api/admin/enquiries/:id` | `GET` | `owner`, `editor` | **Implemented Locally (B04)**: Strict `[a-zA-Z0-9-]{8,64}` ID validation; returns full `AdminEnquirySummary` detail (excluding `ipHash`) |
| `/api/admin/enquiries/:id/status` | `PATCH` | `owner`, `editor` | **Implemented Locally (B04)**: Requires `{ status, expectedVersion, internalNotes? }`; enforces transition rules + optimistic concurrency (`409 CONFLICT`) |
| `/api/admin/pricing` | `GET` | `owner`, `editor` | Returns all 14 services including unpublished draft prices (visible **only** to authenticated admins) |
| `/api/admin/pricing/:serviceId` | `PATCH` | **`owner` only** | Updates `startingPrice` (integer INR `>= 0` or `null`), `pricingType`, `billingInterval`, `estimatedDuration`, `includedDeliverables`, `exclusions`, `pricingStatus` (`unpublished | internal_draft | approved`), `isPublished` (`boolean`). Enforces `currency = 'INR'`. |
| `/api/admin/assistant` | `GET`, `PATCH` | **`owner` only** | Reads current daily usage counters (`assistant_usage_logs`) and toggles `enabled`, `aiBackendEnabled`, `dailyAiBudgetRequests`, `maxSessionAiRequests`, `welcomeMessage`, `fallbackMessage`. |
| `/api/admin/projects` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` (`DELETE`: `owner`) | Manages authorized case studies/concepts; public visibility requires explicit `clientAuthorized = true` when `isConcept = false`. |
| `/api/admin/articles` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` (`DELETE`: `owner`) | Manages blog articles, reading time, structured sections JSON, and `published` status. |
| `/api/admin/media/presign` | `POST` | `owner`, `editor` | Validates MIME type (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`) and max size (`<= 5 MB`), returns short-lived (`120s`) R2 upload token/key, inserts `media_assets` metadata row. |
| `/api/admin/ai-knowledge` | `GET`, `POST`, `PATCH`, `DELETE` | `owner`, `editor` | Phase 2 curated FAQ/knowledge records injected safely into grounded AI context (never accepts secrets or draft prices). |
