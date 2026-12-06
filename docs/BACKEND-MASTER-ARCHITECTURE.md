# Backend Master Architecture — Suvra Technologies

**Status**: `APPROVED ARCHITECTURE PLAN — DEFERRED IMPLEMENTATION`  
**Frontend Baseline**: Frozen Phase 4 SPA (`src/services/apiClient.ts`, `src/services/assistantClient.ts`, `src/types/cms.ts`, `src/types/pricing.ts`, `src/types/assistant.ts`)  
**Stack Policy**: Cloudflare-First Edge Architecture + Selective Oracle Cloud Infrastructure (OCI) Secondary Layer

---

## 1. Architectural Principles

1. **Zero Disruption to Frozen Static Frontend**: The public website continues deploying to **Cloudflare Pages** as static split bundles (`dist/`). Dynamic API capabilities live in a decoupled **Cloudflare Workers + Hono** service accessed via `VITE_API_BASE_URL` cleanly through `suvraApi` (`src/services/apiClient.ts`) and `assistantClient` (`src/services/assistantClient.ts`).
2. **Edge-First, Cost-Predictable**: Maximize Cloudflare free-tier primitives (Pages, Workers, D1, R2, Turnstile, Zero Trust Access, Workers AI free daily Neurons) before provisioning any paid capacity.
3. **Static vs Dynamic Boundary**:
   - Editorial branding (`SITE_CONFIG`), verified founder profile (`FOUNDER_EXECUTIVE_PROFILE`), legal copy, and navigation structure remain statically compiled for instant TTFB and zero D1 read waste.
   - Transactional enquiries, private/approved INR quotations, assistant usage budgets/toggles, authorized case studies, editorial blog CMS updates, and uploaded attachments reside in **D1 + R2**.
4. **Defense-in-Depth Security**: Public lead intake routes are shielded by Cloudflare WAF, Turnstile token verification, IP/ASN rate limits, and Zod schema validation. Admin consoles (`/admin/*`, `/api/admin/*`) sit strictly behind **Cloudflare Zero Trust (Access)** JWT validation.

---

## 2. Logical System Topology

```
                        +---------------------------------------+
                        |     Public Visitors & Crawlers        |
                        +-------------------+-------------------+
                                            |
                                            v
                        +---------------------------------------+
                        |    Cloudflare Edge (DNS, TLS, WAF)    |
                        +--------+---------------------+--------+
                                 |                     |
            Static Routes        |                     | API Calls (/api/*)
            (/*, assets)         v                     v
      +--------------------------+--+       +----------+--------------------------+
      |   Cloudflare Pages (dist/)  |       |  Cloudflare Workers + Hono Runtime  |
      |  - React 19 + Vite SPA      |       |  - Zod Input Validation             |
      |  - _headers & SPA fallback  |       |  - CORS Origin Allowlist            |
      |  - Static FAQ Fallback      |       |  - Rate Limit & Turnstile Guard     |
      +-----------------------------+       +----+-------+--------+---------+-----+
                                                 |       |        |         |
                       +-------------------------+       |        |         |
                       v                                 v        v         v
         +-------------+--------------+   +--------------+--+  +--+-----+  ++---------------------+
         | Cloudflare D1 (SQLite)     |   | Cloudflare R2   |  |Workers |  | Notification Webhook |
         | + Drizzle ORM              |   | (Zero-Egress)   |  |AI (10k |  | / Transactional Mail |
         | - enquiries, pricing       |   | - case media    |  |Neurons/|  | (ctx.waitUntil async)|
         | - assistant_config & logs  |   | - attachments   |  |day)    |  +----------------------+
         | - audit_logs, cms content  |   +--------+--------+  +--------+
         +-------------+--------------+            |
                       |                           |
                       +-------------+-------------+
                                     | Scheduled Encrypted Backup Sync
                                     v
                        +---------------------------------------+
                        | Oracle Cloud Infrastructure (OCI)     |
                        | - Off-site Encrypted Backup Vault     |
                        | - Future Heavy Compute via CF Tunnel  |
                        |   (Cloudflare Zero Trust Shielded)    |
                        +---------------------------------------+
```

---

## 3. Component Responsibilities

| Component | Technology | Responsibility |
|---|---|---|
| **Static Edge Web** | Cloudflare Workers Static Assets (`dist/`) | Serves pre-compressed HTML/JS/CSS and Option 4 brand assets cleanly via `wrangler.jsonc` (`single-page-application`) & `public/_headers` |
| **API Runtime** | Cloudflare Workers + Hono + TypeScript | Modular route handlers (`/api/health`, `/api/pricing`, `/api/enquiries`, `/api/chat`, `/api/admin/*`), structured JSON error envelopes, CORS policy |
| **Relational Data** | Cloudflare D1 + Drizzle ORM | Typed SQL persistence for enquiries, service pricing approval state, AI budgets, CMS articles/projects/FAQs, and admin audit logs |
| **Object Storage** | Cloudflare R2 | Stores enquiry attachments, verified case study visuals, and authorized assets using presigned PUT/GET URLs |
| **Bot Mitigation** | Cloudflare Turnstile + WAF | Server-verified anti-spam checks on `POST /api/enquiries`, `POST /api/contact`, and thresholded `POST /api/chat` requests |
| **Admin Identity** | Cloudflare Zero Trust Access | Identity SSO (Google/GitHub/Email OTP), `CF-Access-Jwt-Assertion` cryptographic verification, RBAC role mapping |
| **AI Inference** | Cloudflare Workers AI (`env.AI`) | Grounded English/Hindi/Hinglish responses gated behind deterministic FAQ interception and daily Neuron/request budgets |
| **Secondary Cloud** | Oracle Cloud Infrastructure (OCI) | Off-site encrypted backups of D1 exports and R2 manifests; optional future isolated compute behind Cloudflare Tunnel |

---

## 4. Integration Contract with Existing Frontend (`src/`)

1. **`src/services/apiClient.ts` (`suvraApi`)**:
   - Currently resolves read datasets from `src/data/*` and handles `POST /api/enquiries` when `VITE_API_BASE_URL` is populated.
   - Phase 1 Backend integration connects `POST /api/enquiries`, `GET /api/pricing`, and `GET /api/health` first while keeping static fallbacks resilient if network latency or backend downtime occurs.
2. **`src/services/assistantClient.ts` (`sendAssistantMessage`)**:
   - Only activates `POST ${VITE_API_BASE_URL}/api/chat` when `VITE_ENABLE_ASSISTANT_AI === 'true'`.
   - Enforces client-side pre-flight checks (`500` chars max, session cap `10` requests, prompt-injection deflection) and automatically degrades to local `faqEngine.ts` on `429`, `5xx`, or timeout.
3. **Price Confidentiality Invariant**:
   - `src/config/pricing.ts` stores `startingPrice: null`, `pricingStatus: 'unpublished'`, `isPublished: false`.
   - Public API (`GET /api/pricing`) strictly filters `WHERE pricing_status = 'approved' AND is_published = 1` at the SQL query level so unapproved INR figures never serialize over HTTP.
4. **Founder Profile Invariant**:
   - Any admin or CMS table representing leadership must default `optional_media_enabled = 0` (`false`) and never mandate an image upload or fallback placeholder.

---

## 5. Asynchronous Processing & Reliability Patterns

- **Non-Blocking Lead Alerts**: `POST /api/enquiries` writes the lead row to D1 first (authoritative persistence), returns `201 Created` immediately with a unique `referenceCode` (e.g., `SUV-2026-8F3K2`), and triggers founder email/webhook notifications inside `ctx.waitUntil(...)` with failure logging so transient email errors never lose a customer enquiry.
- **Idempotency Keys**: Enquiry and contact submissions support an optional `Idempotency-Key` header cached briefly to prevent duplicate rows on double-taps or mobile network retries.
- **Edge Caching Rules**: Public CMS reads (`GET /api/pricing`, `GET /api/services`, `GET /api/faqs`) return `Cache-Control: public, max-age=60, stale-while-revalidate=300` while admin mutations immediately bust or bypass cache.
- **Graceful Degradation**: Every frontend page continues rendering verified TypeScript fixtures cleanly even if D1 reads or Workers AI experience maintenance windows.
