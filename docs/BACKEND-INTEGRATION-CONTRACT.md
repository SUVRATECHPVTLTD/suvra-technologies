# Backend Integration Contract — Suvra Technologies

This handoff specification connects the completed React frontend (`src/services/apiClient.ts`, `src/types/cms.ts`) to the planned **Cloudflare-first backend architecture**.

## 1. Planned Target Infrastructure

| Layer | Technology | Responsibility |
|---|---|---|
| Edge Static Hosting | Cloudflare Pages (or Workers Assets) | Serves `dist/` with `public/_redirects` SPA routing and immutable asset caching |
| API Compute | Cloudflare Workers + Hono | Stateless REST endpoints, input validation (`zod`), Turnstile verification, rate limiting |
| Primary Relational DB | Cloudflare D1 + Drizzle ORM | Leads/enquiries, CMS services/projects/articles, audit logs |
| Media & Attachments | Cloudflare R2 | Zero-egress asset storage (verified case study media, approved product screenshots, enquiry attachments) via signed URLs |
| Bot & Abuse Protection | Cloudflare Turnstile + WAF | Protects `POST /api/enquiries` and future newsletter/career routes |
| Admin Access Control | Cloudflare Zero Trust (Access) | Protects `/admin/*` console and `/api/admin/*` routes with identity SSO + RBAC |
| Heavy / Secondary Backup | Oracle Cloud Infrastructure (OCI) | Scheduled encrypted D1/R2 backups and future dedicated compute workloads behind Cloudflare Tunnel |

## 2. Frontend Client Abstraction (`src/services/apiClient.ts`)

`suvraApi` currently reads from typed local fixtures (`src/data/*`, including `LOCATION_DIRECTORY_ENTRIES` covering `22` markets) and executes `POST ${VITE_API_BASE_URL}/api/enquiries` only when `VITE_API_BASE_URL` is configured. Without `VITE_API_BASE_URL`, `submitEnquiry()` operates strictly in validated frontend preview mode without storing personal data in browser storage.

> **Phase 4 Planning Suite**: For complete static-vs-dynamic justifications, normalized DDL/indexes, RBAC, Zero Trust JWT verification, free-tier budgets, and phased rollout gates, see [`BACKEND-MASTER-ARCHITECTURE.md`](./BACKEND-MASTER-ARCHITECTURE.md), [`API-ENDPOINT-INVENTORY.md`](./API-ENDPOINT-INVENTORY.md), [`DATABASE-SCHEMA-PLAN.md`](./DATABASE-SCHEMA-PLAN.md), [`CLOUDFLARE-INFRASTRUCTURE-PLAN.md`](./CLOUDFLARE-INFRASTRUCTURE-PLAN.md), [`ADMIN-DASHBOARD-SPECIFICATION.md`](./ADMIN-DASHBOARD-SPECIFICATION.md), [`SECURITY-AND-ACCESS-CONTROL-PLAN.md`](./SECURITY-AND-ACCESS-CONTROL-PLAN.md), [`FREE-TIER-COST-CONTROL.md`](./FREE-TIER-COST-CONTROL.md), and [`BACKEND-IMPLEMENTATION-ROADMAP.md`](./BACKEND-IMPLEMENTATION-ROADMAP.md).

## 3. Planned API Endpoints

### Public Read Endpoints (Dynamic Boundary vs. Static Build-Time)
- `GET /api/health` & `GET /api/version` — **Implemented locally in B01** (`workers/suvra-api/`): liveness probe (`{ success: true, data: { status: "ok" } }`) and sanitized service version (`docs/BACKEND-API-CONVENTIONS.md`); D1 readiness (`SELECT 1`) added in Phase B03 once D1 is provisioned
- `GET /api/pricing` — **Mandatory Phase 1 dynamic boundary**: returns strictly approved/published INR rows (`pricingStatus === 'approved' && isPublished === true`); never leaks draft rows
- `GET /api/services`, `GET /api/services/:slug`, `GET /api/industries`, `GET /api/industries/:slug`, `GET /api/locations`, `GET /api/faqs` — Kept static in Vite build initially to conserve D1 reads; optional Phase 2 D1 override where needed
- `GET /api/projects` & `GET /api/projects/:slug` — Maps to `ProjectConcept` / authorized case studies (`client_authorized = 1` gate in Phase 2)
- `GET /api/articles` & `GET /api/articles/:slug` — Maps to `BlogArticle` (`Phase 2` editorial CMS)

### Public Submission Endpoint (`POST /api/enquiries` & Unified `POST /api/contact`)
- `POST /api/enquiries` (and optional `POST /api/contact` quick-contact alias feeding the unified D1 `enquiries` table via `sourceChannel: 'start_project' | 'contact_page' | 'contact_quick'`)
  - **Request Body (`EnquiryPayload`)**:
    ```json
    {
      "fullName": "string (min 2)",
      "email": "string (valid email)",
      "phone": "string (optional; min 7 digits if provided)",
      "companyName": "string (optional)",
      "services": ["string (min 1)"],
      "projectDescription": "string (optional; min 15 chars if provided)",
      "budgetRange": "string (INR ₹ options)",
      "timeline": "string",
      "consent": true,
      "turnstileToken": "string (optional in preview, required in production Worker)"
    }
    ```
  - **Server Requirements**: Verify Turnstile token with `TURNSTILE_SECRET_KEY`, rate-limit by IP/ASN, support optional `Idempotency-Key`, sanitize/validate payload with Zod, persist record in D1, optionally dispatch notification email/webhook asynchronously via `ctx.waitUntil()`, and return `{ mode: "submitted", referenceCode, timestampIso, notice }`.

### Public AI Assistant Endpoint (`POST /api/chat`)
- **Purpose**: Grounded Cloudflare Workers AI endpoint powering **Suvra AI Assistant** when `VITE_ENABLE_ASSISTANT_AI="true"`.
- **Request Body (`ChatApiRequest` in `src/types/assistant.ts`)**:
  ```json
  {
    "message": "string (1..500 chars)",
    "conversationId": "string",
    "language": "en | hi | hinglish",
    "currentPage": "string (pathname)",
    "limitedConversationContext": [{ "role": "user | assistant", "content": "string" }],
    "turnstileToken": "string (optional / Turnstile enforced at threshold)"
  }
  ```
- **Server Safeguards**:
  - Verify current Cloudflare Workers AI free-tier Neuron allowance (`10,000` Neurons/day) before selecting `WORKERS_AI_MODEL` in Worker `workers/suvra-api/wrangler.jsonc` / env (not hardcoded in frontend client).
  - Enforce FAQ-first interception for deterministic company/contact/pricing queries before calling `env.AI.run()`.
  - Cap `max_tokens <= 450`, truncate history to last `4` turns, enforce per-IP rate limiting + daily Worker request budget (`500` req/day default), and return `HTTP 429` on exhaustion so the frontend automatically falls back to local `faqEngine.ts`.
  - Inject only verified Suvra knowledge context + approved/published pricing rows (`isPublished === true && pricingStatus === 'approved'`). Never pass secrets or unpublished draft prices into AI system prompts.

### Protected Admin Endpoints (`/api/admin/*` via Cloudflare Zero Trust)
- `GET /api/admin/enquiries`, `PATCH /api/admin/enquiries/:id` (status triage: `new | reviewing | contacted | archived`)
- `GET /api/admin/pricing`, `PATCH /api/admin/pricing/:serviceId` (`owner`-only explicit INR quotation edit + `pricingStatus: 'approved'` / `isPublished` publication toggle)
- `GET /api/admin/assistant`, `PATCH /api/admin/assistant` (`owner`-only toggle `enabled`, `aiBackendEnabled`, daily/session limits, welcome/fallback copy)
- `POST/PATCH/DELETE /api/admin/projects` (authorized client case studies — requires explicit `clientAuthorized = true` before public display)
- `POST/PATCH/DELETE /api/admin/articles` & `GET/POST/PATCH/DELETE /api/admin/ai-knowledge` (Phase 2 CMS)
- `GET/PATCH /api/admin/refund-requests` & `POST /api/refund-requests` (Phase 2 commercial triage workflow—strictly requires `owner` sign-off before settlement status updates; never collects raw card CVV/PIN/OTP data)
- `GET/PATCH /api/admin/legal-policies` (Phase 2 legal lifecycle publication & `effectiveDate` control synced with edge `sitemap.xml` / `noindex` headers)
- `POST /api/admin/media/presign` (short-lived R2 upload URLs for verified case study media and approved asset uploads; strict MIME & `<= 5 MB` limit)
- **Edge SEO / Non-JS Crawler Meta Note**: Pair Cloudflare Pages static hosting (`dist/`) with a future Cloudflare Pages Function / Worker `HTMLRewriter` pass (or static pre-rendering) prior to production indexing so inner routes serve route-specific `<title>`, `<meta>`, `og:*`, and `<link rel="canonical">` tags on initial HTTP response.
- **Founder & Leadership CMS Note**: The Founder & CEO profile intentionally uses a professional, photo-free, typography-based executive presentation. A personal photograph is not required, and missing founder photography must not be treated as an outstanding implementation requirement. Any future `founder_profile` CMS media field must remain strictly optional (`optionalMedia.enabled = false` by default).

## 4. Planned D1 Relational Entities (Drizzle Schema Outline — `DATABASE-SCHEMA-PLAN.md`)

- **Phase 1 Core**: `enquiries` (includes `source_channel` & daily-salted `ip_hash`), `pricing_configs` (`currency = 'INR'` constraint), `assistant_config`, `assistant_usage_logs`, `audit_logs`
- **Phase 2 CMS & R2**: `case_studies` (`client_authorized` gate), `articles`, `media_assets`, `ai_knowledge_entries`

## 5. Required Environment Variables (Future Backend Phase)

- Frontend: `VITE_SITE_URL`, `VITE_ALLOW_INDEXING`, `VITE_API_BASE_URL`, `VITE_TURNSTILE_SITE_KEY`, `VITE_ENABLE_ASSISTANT_AI` (defaults `"false"`)
- Worker Secrets & Bindings (`workers/suvra-api/wrangler.jsonc` / `wrangler secret put`): `AI` (Workers AI binding), `WORKERS_AI_MODEL`, `TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, `NOTIFICATION_WEBHOOK_URL` / mail provider key, `OCI_BACKUP_ENDPOINT`
