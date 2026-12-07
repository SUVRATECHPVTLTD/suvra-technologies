# API Endpoint Inventory & Contracts — Suvra Technologies

**Status**: `B01–B08 IMPLEMENTED LOCALLY (PRODUCTION DEPLOYMENT & PUBLIC ACTIVATION FLAGS DISABLED BY DEFAULT)`  
**Target Framework**: Hono on Cloudflare Workers (`TypeScript` + `Zod` + `Drizzle ORM`)  
**Base URL & Opt-In Envs**: Public `VITE_API_BASE_URL` (requires `VITE_ENABLE_*` explicitly enabled) and isolated Admin Console `apps/admin` (`/dist-admin/`) using `/api/admin/*` behind Zero Trust (`X-Dev-Auth-Email` permitted strictly in local dev).

---

## 1. Static vs. Dynamic Endpoint Justification

Before provisioning Worker routes, every candidate endpoint is evaluated against D1 free-tier read/write economy (`5M` reads/day, `100k` writes/day) and frontend freshness needs:

| Endpoint | Verdict | Architectural Justification |
|---|---|---|
| `GET /api/health` & `GET /api/ready` | **Implemented Locally (B01/B03)** | `GET /api/health` returns liveness `{ success: true, data: { status: "ok" } }`; `GET /api/ready` probes local D1 (`SELECT 1` + schema tables) |
| `GET /api/version` | **Implemented Locally (B01)** | Returns sanitized `{ success: true, data: { service, version, environment } }` without secrets or binding IDs |
| `POST /api/enquiries` | **Implemented Locally (B04 — Disabled by Default)** | Core project intake pipeline (`start_project`), gated behind `ENABLE_ENQUIRY_INTAKE="true"` (`503` when disabled) and `VITE_ENABLE_ENQUIRY_API="true"` |
| `POST /api/contact` | **Implemented Locally (B04 — Disabled by Default)** | Unified general contact handler feeding D1 `enquiries` (`contact_page` / `contact_quick`), permitting `services: []` |
| `GET /api/pricing` & `GET /api/pricing/:serviceId` | **Implemented Locally (B05 — Disabled by Default)** | Keeps confidential draft INR rates in protected D1 (`14` rows seeded unpublished); serves published INR snapshots only when `ENABLE_PRICING_PUBLICATION="true"` and `pricing_status = 'approved' AND is_published = 1` |
| `GET /api/articles` & `GET /api/articles/:slug` | **Implemented Locally (B05 — Disabled by Default)** | Serves published D1 articles cleanly when `ENABLE_PUBLIC_CMS_API="true"` (`503` when disabled; `404` when withdrawn) |
| `GET /api/case-studies` & `GET /api/case-studies/:slug` | **Implemented Locally (B05 — Disabled by Default)** | Serves published concept demonstrations & authorized client case studies when `ENABLE_PUBLIC_CMS_API="true"` (`404` if unauthorized/revoked) |
| `GET /api/admin/overview` & `/api/admin/security/context` | **Implemented Locally (B08 — Zero Trust)** | Live indexed SQL operational KPIs (`overview`) + sanitized non-secret runtime flags and storage/budget caps (`security/context`) |
| `GET/PATCH/POST /api/admin/pricing*` | **Implemented Locally (B05/B08 — Zero Trust)** | Full versioned draft/review/approve/reject/publish/unpublish/restore INR pricing lifecycle |
| `GET/POST/PATCH /api/admin/articles*` & `/api/admin/case-studies*` | **Implemented Locally (B05/B08 — Zero Trust)** | Full versioned draft/review/approve/reject/publish/unpublish/archive/restore CMS lifecycle + client authorization create/revoke endpoints |
| `GET /api/admin/audit-logs` | **Implemented Locally (B05/B08 — Zero Trust)** | Owner-only bounded (`limit <= 50`) audit log reader with masked emails and `eventCategory`, `outcome`, `eventType` filters |
| `GET/PATCH /api/admin/enquiries*` | **Implemented Locally (B04/B08 — Zero Trust)** | Protected Owner/Editor lead listing (`q`, `sourceChannel`, `status`), single detail lookup, optimistic-locked status triage, and Owner-only CSV export (`/export`) |
| `GET/HEAD /api/media/:assetId` | **Implemented Locally (B06 — Disabled by Default)** | Serves approved, validated `public_cms` images linked to published CMS entries when `ENABLE_PUBLIC_MEDIA_DELIVERY="true"` (`503` when disabled; `404` for private/withdrawn/revoked assets) |
| `POST/GET/PUT /api/admin/media*` | **Implemented Locally (B06/B08 — Zero Trust)** | Quarantine-first R2 uploads (`POST uploads`, `PUT uploads/:id/content`, `POST uploads/:id/complete`), Owner approval/withdraw/delete, Owner-only private downloads & bounded `/reconcile` (see [`MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md`](./MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md)) |
| `POST /api/chat` | **Implemented Locally (B07 — Disabled by Default)** | Multilingual EN/HI/Hinglish Suvra AI Assistant: Turnstile, prompt-injection defense, `0`-Neuron FAQ interception, atomic D1 budget reservation, and `CloudflareWorkersAiProvider` / local `SyntheticLocalAssistantProvider` (`ai_backend_enabled = 0` & `ENABLE_ASSISTANT_AI="false"` by default) |
| `GET /api/services`, `/industries`, `/locations`, `/faqs` | **Static (Build-Time)** | Stable corporate catalog & SEO routes kept static in TypeScript (`src/data/*`) to conserve D1 reads |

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

### 3.2 `GET /api/pricing` & `GET /api/pricing/:serviceId` *(Implemented Locally in B05 — See `docs/PRICING-ADMIN-API-CONTRACT.md`)*
- **Auth & Flag Gate**: Public (`GET`). Strictly filters `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'`. When `ENABLE_PRICING_PUBLICATION !== "true"`, fails closed with `publicationEnabled: false` and `services: []`.
- **Cache**: `Cache-Control: no-store` (ensuring instant withdrawal to `Custom Pricing` on `unpublish` before edge CDN purge webhooks launch).
- **Canonical Response (`200 OK`)**:
  ```json
  {
    "success": true,
    "data": {
      "publicationEnabled": false,
      "mode": "published_only",
      "currency": "INR",
      "locale": "en-IN",
      "services": []
    }
  }
  ```
- **Security Invariant**: Draft/unpublished rows never appear in `/api/pricing`; client views render `"Custom Pricing"` (`INR (₹)`) for any unlisted service. See [`PRICING-ADMIN-API-CONTRACT.md`](./PRICING-ADMIN-API-CONTRACT.md) and [`CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md`](./CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md) for `/api/articles` & `/api/case-studies` contracts.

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
  - **Budget & Rate Controls**: Max `10` AI requests per `conversationId`/IP per `10 min`; daily circuit breaker (`daily_ai_budget_requests`, default `500` / day; `8,000` Neurons / day) checked in D1 `assistant_usage_logs`.
- **Responses**:
  - `200 OK`: `{ message, mode: "ai" | "faq" | "fallback", requestId, suggestedActions, availability: "ai_available" | "faq_only" }`
  - `429 Too Many Requests`: `{ ok: false, errorCode: "AI_QUOTA_EXHAUSTED", availability: "quota_exhausted", ... }` — triggers automatic client fallback to local `faqEngine.ts`.

---

## 4. Protected Admin Endpoint Specifications (`/api/admin/*`)

Every `/api/admin/*` route enforces `ADMIN_ALLOWED_ORIGINS` CORS, `RATE_LIMIT_POLICIES.admin` (`300 req/min` sliding window), `Cache-Control: no-store`, cryptographic `CF-Access-Jwt-Assertion` verification (`RS256`/`ES256` against Zero Trust JWKS + `CLOUDFLARE_ACCESS_AUD` + active D1 `admin_identities` / role allowlists), strict `Sec-Fetch-Site`/Origin CSRF checks on writes, granular `requirePermission(...)`, and D1 `audit_logs` recording. In `APP_ENV === 'local'` with `DEV_AUTH_BYPASS === 'true'` and `!ENFORCE_ZERO_TRUST`, `X-Dev-Auth-Email` permits local role switching strictly between configured Owner/Editor identities.

| Endpoint | Methods | Allowed Roles | Behavior & Key Rules |
|---|---|---|---|
| `/api/admin/me` | `GET` | `owner`, `editor` | **Implemented (B02/B08)**: Returns authenticated actor `email`, `role`, `permissions`, and `authMethod` (`zero_trust_jwt` or `local_dev_bypass`) |
| `/api/admin/security/context` | `GET` | **`owner` only** | **Implemented + Enhanced (B02/B08)**: Returns sanitized non-secret `runtimeFlags`, `limits`, `databaseState`, and security posture |
| `/api/admin/overview` | `GET` | `owner`, `editor` | **Added in B08**: Live indexed SQL KPIs across modules (`enquiries`, `pricing`, `cms`, `publicMedia`, `ai`); Owner-only `privateAttachments`, `auditSummary`, and `readiness` redacted (`null`) for Editors |
| `/api/admin/enquiries`, `/:id`, `/:id/status` | `GET`, `PATCH` | `owner`, `editor` | **Implemented + Enhanced (B04/B08)**: Bounded (`limit <= 50`) listing with `q` search, `sourceChannel` & `status` filters, single detail lookup, and optimistic status transitions (`expectedVersion`) |
| `/api/admin/enquiries/export` | `GET` | **`owner` only** | **Added in B08**: Bounded (`limit <= 250`) RFC 4180 CSV export with spreadsheet formula-injection neutralization (`'`), `Cache-Control: no-store`, and `ENQUIRY_EXPORTED` audit log |
| `/api/admin/pricing`, `/:serviceId`, `/:serviceId/revisions` | `GET` | `owner`, `editor` | **Implemented (B05/B08)**: Read all 14 services (including drafts) & immutable revision history |
| `/api/admin/pricing/:serviceId/draft`, `submit-review`, `revisions/:rev/restore` | `PATCH`, `POST` | `owner`, `editor` | **Implemented (B05/B08)**: Confidential INR draft editing, review submission, and safe historical restore into `draft` |
| `/api/admin/pricing/:serviceId/approve`, `reject`, `publish`, `unpublish` | `POST` | **`owner` only** | **Implemented (B05/B08)**: Two-stage Owner commercial approval & publication toggle |
| `/api/admin/articles*` | `GET`, `POST`, `PATCH` | `owner`, `editor` (`approve`/`publish`/`unpublish`/`archive`: **`owner`**) | **Implemented (B05/B08)**: Versioned structured blog articles workflow (`submit-review`, `approve`, `reject`, `publish`, `unpublish`, `archive`, `restore`) |
| `/api/admin/case-studies*` | `GET`, `POST`, `PATCH` | `owner`, `editor` (`approve`/`publish`/`unpublish`/`archive`/auth: **`owner`**) | **Implemented (B05/B08)**: Versioned case studies workflow + client authorization verify/revoke endpoints (`internalEvidenceRef` redacted for `editor`; revocation auto-unpublishes live study) |
| `/api/admin/audit-logs` | `GET` | **`owner` only** | **Implemented + Enhanced (B05/B08)**: Bounded (`limit <= 50`) audit viewer with masked emails and `eventCategory`, `outcome`, `eventType` filters |
| `/api/admin/media*` | `GET`, `HEAD`, `POST`, `PUT`, `PATCH` | `owner`, `editor` (`approve`/`withdraw`/`delete`/`reconcile`/private scope: **`owner`**) | **Implemented (B06/B08)**: Quarantine R2 uploads, structural validation, screening, approval/withdrawal, private signed downloads, and bounded quota reconciliation (`MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md`) |
| `/api/admin/assistant*`, `/api/admin/ai-knowledge*` | `GET`, `POST`, `PATCH` | `owner`, `editor` (`approve`/`publish`/`unpublish`/`archive`/config/kill-switch: **`owner`**) | **Implemented (B07/B08)**: Assistant config/kill-switch/usage dashboard APIs (`ASSISTANT_PROVIDER_MODE` & Neuron telemetry) plus versioned grounded AI knowledge workflow |
