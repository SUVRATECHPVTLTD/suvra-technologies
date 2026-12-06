# Backend Integration Contract — Suvra Technologies

This handoff specification connects the completed React frontend (`src/services/apiClient.ts`, `src/types/cms.ts`) to the planned **Cloudflare-first backend architecture**.

## 1. Planned Target Infrastructure

| Layer | Technology | Responsibility |
|---|---|---|
| Edge Static Hosting | Cloudflare Workers Static Assets | Serves `dist/` with root `wrangler.jsonc` SPA fallback (`not_found_handling: "single-page-application"`) and `public/_headers` asset caching |
| API Compute | Cloudflare Workers + Hono | Stateless REST endpoints, input validation (`zod`), Turnstile verification, rate limiting |
| Primary Relational DB | Cloudflare D1 + Drizzle ORM | Leads/enquiries, CMS services/projects/articles, audit logs |
| Media & Attachments | Cloudflare R2 | Zero-egress asset storage (verified case study media, approved product screenshots, enquiry attachments) via signed URLs |
| Bot & Abuse Protection | Cloudflare Turnstile + WAF | Protects `POST /api/enquiries` and future newsletter/career routes |
| Admin Access Control | Cloudflare Zero Trust (Access) | Protects `/admin/*` console and `/api/admin/*` routes with identity SSO + RBAC |
| Heavy / Secondary Backup | Oracle Cloud Infrastructure (OCI) | Scheduled encrypted D1/R2 backups and future dedicated compute workloads behind Cloudflare Tunnel |

## 2. Frontend Client Abstraction (`src/services/apiClient.ts`)

`suvraApi` reads from typed local fixtures (`src/data/*`, including `LOCATION_DIRECTORY_ENTRIES` covering `22` markets) by default. Remote Worker execution is strictly opt-in:
- **Enquiry Intake**: executes `POST ${VITE_API_BASE_URL}/api/${endpoint}` only when `VITE_ENABLE_ENQUIRY_API="true"` + `VITE_API_BASE_URL` are configured.
- **Public CMS (Articles & Case Studies)**: executes `GET /api/articles*` and `GET /api/case-studies*` only when `VITE_ENABLE_CMS_API="true"` + `VITE_API_BASE_URL` are configured; withdrawn remote slugs fail cleanly to `404` (`NotFoundPage`).
- **Dynamic INR Pricing**: executes `GET /api/pricing` only when `VITE_ENABLE_PRICING_API="true"` + `VITE_API_BASE_URL` are configured, failing closed to `Custom Pricing` whenever disabled, unreachable, or unpublished.
- **Public CMS R2 Media**: executes `<img src>` loads against `/api/media/:assetId` (prefixed cleanly via `suvraApi.resolvePublicMediaUrl()`) only when `VITE_ENABLE_MEDIA_API="true"` + `VITE_ENABLE_CMS_API="true"` + `VITE_API_BASE_URL` are configured; defaults `"false"` preserving text-clean blog cards and schematic blueprints.

> **Backend Architecture & Contracts**: See [`API-ENDPOINT-INVENTORY.md`](./API-ENDPOINT-INVENTORY.md), [`PRICING-ADMIN-API-CONTRACT.md`](./PRICING-ADMIN-API-CONTRACT.md), [`CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md`](./CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md), [`MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md`](./MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md), [`CMS-APPROVAL-AND-PUBLICATION-WORKFLOW.md`](./CMS-APPROVAL-AND-PUBLICATION-WORKFLOW.md), [`DATABASE-SCHEMA-REFERENCE.md`](./DATABASE-SCHEMA-REFERENCE.md), and [`BACKEND-IMPLEMENTATION-ROADMAP.md`](./BACKEND-IMPLEMENTATION-ROADMAP.md).

## 3. Implemented & Planned API Endpoints

### Public Read Endpoints (`Cache-Control: no-store` for B05 Dynamic Endpoints)
- `GET /api/health`, `GET /api/ready` (D1 `SELECT 1` probe), & `GET /api/version` — **Implemented locally (B01/B03)**
- `GET /api/pricing` & `GET /api/pricing/:serviceId` — **Implemented locally (B05, gated via `ENABLE_PRICING_PUBLICATION`)**: returns strictly approved/published INR snapshots (`pricingStatus === 'approved' && isPublished === 1`); never leaks draft rows (`Custom Pricing` fallback)
- `GET /api/articles` & `GET /api/articles/:slug` — **Implemented locally (B05, gated via `ENABLE_PUBLIC_CMS_API`)**: published technical insights only (`404` when withdrawn)
- `GET /api/case-studies` & `GET /api/case-studies/:slug` — **Implemented locally (B05, gated via `ENABLE_PUBLIC_CMS_API`)**: published concept blueprints & verified client-authorized projects (`client_authorizations` checked at query & publication time)
- `GET/HEAD /api/media/:assetId` — **Implemented locally (B06, gated via `ENABLE_PUBLIC_MEDIA_DELIVERY`)**: streams approved `public_cms` images linked to live published CMS revisions (`Cross-Origin-Resource-Policy: cross-origin`, `Cache-Control: no-store`; `404` if withdrawn/revoked)
- `GET /api/services`, `/industries`, `/locations`, `/faqs` — Kept static in Vite build to conserve D1 free-tier reads

### Public Intake Endpoints (`POST /api/enquiries` & Unified `POST /api/contact` — Implemented Locally in B04)
- **Activation Gate**: Disabled by default (`ENABLE_ENQUIRY_INTAKE="false"` -> `HTTP 503 SERVICE_UNAVAILABLE`). Canonical request/response schemas and idempotency semantics are documented in [`ENQUIRY-API-CONTRACT.md`](./ENQUIRY-API-CONTRACT.md).
- `POST /api/enquiries` (`sourceChannel: 'start_project'`, requires `>= 1` verified service slug) & `POST /api/contact` (`sourceChannel: 'contact_page' | 'contact_quick'`, permits `services: []` general consultation):
  - **Canonical Envelope (`201 Created`)**: `{ success: true, data: { mode: "submitted", referenceCode: "SUV-YYYY-<10chars>", status: "new", timestampIso, notice } }`.
  - **Server Pipeline**: Validates strict Zod schema (`enquiryNoticeAcknowledged`, `processingConsent`, `marketingConsent`, `privacyNoticeVersion`), reserves idempotency in D1 (`reservation_token` fencing), verifies single-use `turnstileToken`, atomically persists `enquiries` + `enquiry_notifications` + `idempotency_keys` + `audit_logs` via `db.batch()`, and dispatches non-blocking notification adapter (`NoopLocalTestNotificationAdapter` in local testing).

### Public AI Assistant Endpoint (`POST /api/chat` — Implemented Locally in B07)
- **Purpose**: Grounded Cloudflare Workers AI endpoint powering **Suvra AI Assistant** when `VITE_ENABLE_ASSISTANT_AI="true"` and `ENABLE_ASSISTANT_AI="true"`.
- **Request Body (`ChatApiRequest` in `src/types/assistant.ts`)**:
  ```json
  {
    "message": "string (1..500 chars)",
    "conversationId": "string",
    "language": "en | hi | hinglish",
    "currentPage": "string (pathname)",
    "limitedConversationContext": [{ "role": "user | assistant", "content": "string" }],
    "turnstileToken": "string (optional / Turnstile verified)"
  }
  ```
- **Server Safeguards**:
  - Dual provider adapter (`CloudflareWorkersAiProvider` for `env.AI.run()` and local-only `SyntheticLocalAssistantProvider` strictly blocked outside `APP_ENV="local"`).
  - Enforces deterministic EN/HI/Hinglish FAQ-first interception (`0` Neurons) before invoking AI inference.
  - Enforces `maxOutputTokens <= 450`, truncates history to last `4` turns, applies atomic D1 pre-invocation reservation (`500` req/day, `8,000` Neurons/day, `10` req/`600s` per hashed session) + conservative timeout settlement (`12s`), and returns `HTTP 429` on exhaustion so `assistantClient.ts` falls back to `faqEngine.ts`.
  - Injects strictly published `ai_knowledge_entries`, published CMS summaries, and approved/published `INR` pricing rows (`isPublished === 1 && pricingStatus === 'approved'`). Never persists visitor prompts or transcripts.

### Protected Admin Endpoints (`/api/admin/*` via Cloudflare Zero Trust)
- `GET /api/admin/enquiries`, `GET /api/admin/enquiries/:id`, `PATCH /api/admin/enquiries/:id/status` (**Implemented Locally in B04**: Owner/Editor triage `new | reviewing | contacted | archived | spam` with optimistic `expectedVersion` locking)
- `GET/PATCH/POST /api/admin/pricing*` (**Implemented Locally in B05**: draft save, submit review, `owner`-only approve/reject/publish/unpublish, revision restore)
- `GET/POST/PATCH /api/admin/articles*` & `/api/admin/case-studies*` (**Implemented Locally in B05**: versioned drafts, review/approval/publication/withdrawal + client authorization verify/revoke)
- `GET /api/admin/audit-logs` (**Implemented Locally in B05**: `owner`-only sanitized audit viewer)
- `POST/GET/PUT /api/admin/media*` (**Implemented Locally in B06**: quarantine R2 upload flow, validation/screening, Owner approval/withdrawal/deletion, Owner-only private downloads, and bounded `/reconcile`)
- `GET/PATCH/POST /api/admin/assistant*` & `GET/POST/PATCH /api/admin/ai-knowledge*` (**Implemented Locally in B07**: Workers AI config/model/budget updates, Owner-only DB kill switch toggle, usage counter telemetry, and versioned grounded knowledge lifecycle)
- **Edge SEO / Non-JS Crawler Meta Note**: Pair Cloudflare Pages static hosting (`dist/`) with a pre-B10 prerendering step or Cloudflare Worker `HTMLRewriter` pass + dynamic D1-backed XML sitemap prior to production indexing so inner dynamic routes serve route-specific `<title>`, `<meta>`, `og:*`, and `<link rel="canonical">` tags on initial HTTP response.
- **Founder & Leadership CMS Note**: The Founder & CEO profile intentionally uses a professional, photo-free, typography-based executive presentation. Missing founder photography must not be treated as an outstanding implementation requirement.

## 4. Implemented D1 Relational Entities (`DATABASE-SCHEMA-REFERENCE.md`)

- **B03–B07 Implemented Locally (`21` Tables)**: `enquiries`, `enquiry_notifications`, `pricing_configs`, `pricing_revisions`, `cms_articles`, `cms_article_revisions`, `cms_case_studies`, `cms_case_study_revisions`, `client_authorizations`, `admin_identities`, `idempotency_keys`, `assistant_config`, `assistant_usage_logs`, `assistant_budget_reservations`, `assistant_session_windows`, `ai_knowledge_entries`, `ai_knowledge_revisions`, `audit_logs`, `media_assets`, `media_upload_sessions`, `storage_usage_counters`.

## 5. Required Environment Variables

- Frontend: `VITE_SITE_URL`, `VITE_ALLOW_INDEXING`, `VITE_API_BASE_URL`, `VITE_ENABLE_ENQUIRY_API` (`"false"`), `VITE_ENABLE_CMS_API` (`"false"`), `VITE_ENABLE_PRICING_API` (`"false"`), `VITE_ENABLE_MEDIA_API` (`"false"`), `VITE_TURNSTILE_SITE_KEY`, `VITE_PRIVACY_NOTICE_VERSION`, `VITE_ENABLE_ASSISTANT_AI` (`"false"`)
- Worker Secrets & Bindings (`workers/suvra-api/wrangler.jsonc` / `wrangler secret put`): `ENABLE_ENQUIRY_INTAKE` (`"false"`), `ENABLE_PUBLIC_CMS_API` (`"false"`), `ENABLE_PRICING_PUBLICATION` (`"false"`), `ENABLE_MEDIA_STORAGE` (`"false"`), `ENABLE_PUBLIC_MEDIA_DELIVERY` (`"false"`), `ENABLE_PRIVATE_ATTACHMENTS` (`"false"`), `ENABLE_ASSISTANT_AI` (`"false"`), `ASSISTANT_PROVIDER_MODE` (`"disabled"`), `ASSISTANT_AI_MODEL`, `MEDIA_STORAGE_TIER_POLICY` (`"standard_only"`), `MEDIA_SCREENING_MODE` (`"synthetic_local"` locally; `"fail_closed_unconfigured"` non-locally), `MEDIA_SIGNING_SECRET`, `ENQUIRY_PROCESSING_BASIS`, `ALLOWED_PRIVACY_NOTICE_VERSIONS`, `ENQUIRY_RETENTION_DAYS`, `TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN`, `ADMIN_OWNER_EMAILS`, `ADMIN_EDITOR_EMAILS`, `IP_HASH_SALT`
