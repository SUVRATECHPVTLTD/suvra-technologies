# Phase B08 Implementation Requirements & Architecture Plan — Suvra Technologies

**Document Version**: `B08-R2`  
**Date**: `2026-12-06`  
**Company**: `Suvra Technologies` (`Technology & Innovation Company` · Established `2026` · Founder & CEO: `Ravi Ranjan`)  
**Scope**: Isolated Enterprise Admin Dashboard, Zero Trust Management Console & Centralized Business Operations integrating existing B01–B07 Cloudflare Workers + Hono + D1 + R2 + AI Assistant APIs.

---

## 1. Verified Baseline & Architectural Precedence

- **Hosting & Deployment Baseline**:
  - Root `wrangler.jsonc` targets public static Worker `name: "www"` on `https://www.suvratech.workers.dev` (account subdomain `suvratech`), serving `./dist` via Cloudflare Workers Static Assets with `"not_found_handling": "single-page-application"`.
  - Legacy `public/_redirects` has been permanently removed (avoiding Cloudflare API error `100324`). Never recreate `_redirects`.
  - Backend Worker configuration `workers/suvra-api/wrangler.jsonc` keeps `d1_databases: []` and `r2_buckets: []` on `staging` and `production` environments, and keeps all runtime activation flags (`ENABLE_*`, `ASSISTANT_PROVIDER_MODE`, `ALLOW_INDEXING`) disabled by default.
  - Local D1 baseline schema spans migrations `0000` through `0005` (`22` normalized tables): all `14` baseline service pricing rows remain `unpublished` (`starting_price = NULL`), `assistant_config.ai_backend_enabled = 0`, and `20` published grounded `ai_knowledge_entries` are seeded.
- **Strict Build & Origin Isolation**:
  - The Admin Console lives exclusively in `/apps/admin/`, compiling to `/dist-admin/`.
  - Public `dist/` MUST contain zero `/admin` routes, zero Admin UI components, zero admin-only API helpers, and zero internal `/assets/aistudio/` prompt files.
  - `src/services/apiClient.ts` MUST contain only public website runtime APIs; any preparatory admin media methods (`*AdminMedia*`) are relocated strictly into `/apps/admin/`.
  - Admin HTML and `_headers` enforce `noindex, nofollow`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, restrictive `Content-Security-Policy` (`frame-ancestors 'none'`, `object-src 'none'`, `script-src 'self'`), and `Cache-Control: no-store` on HTML documents.

---

## 2. Cloudflare Zero Trust Free-Plan Boundaries

Verified against official Cloudflare One / Zero Trust documentation:
- **Free Seat Allowance**: Up to **50 active users** free per Cloudflare Zero Trust organization. Exceeding 50 users blocks additional logins until inactive users are removed or a paid tier is chosen.
- **Custom Applications**: Up to **50 Access applications** per account.
- **Authentication**: Identity provider integrations (Google Workspace / GitHub / One-Time PIN) and Service Tokens are supported on the Free plan. Custom HTML/Liquid block/login pages and Access mTLS require paid tiers; standard Cloudflare Access login templates are sufficient for Suvra's initial two-role team (`owner` and `editor`).
- **Role Precedence**: `admin_identities` table in D1 takes precedence (inactive `is_active = 0` users immediately receive `403 FORBIDDEN`), falling back to explicit `ADMIN_OWNER_EMAILS` / `ADMIN_EDITOR_EMAILS` allowlists in runtime configuration.
- **Local Development Mode**: `DEV_AUTH_BYPASS` and controlled `X-Dev-Auth-Email` identity switching are permitted **strictly** when `APP_ENV === 'local'`, `DEV_AUTH_BYPASS === 'true'`, and `!ENFORCE_ZERO_TRUST`, validated against allowlisted Owner/Editor identities and D1 `is_active` state. Outside `APP_ENV === 'local'`, runtime validation fails closed with `500 CONFIG_ERROR`.

---

## 3. Role-Based Access Control (RBAC) Matrix

| Module / Capability | Owner (`Ravi Ranjan` / allowlisted owner) | Editor (`Content / Ops`) |
|---|---|---|
| Overview KPIs (Public CMS, Enquiries, Pricing, AI summary) | Allowed | Allowed |
| Overview Owner-only metrics (Private attachments quota, Audit summary, Readiness flags) | Allowed | Redacted / Hidden (`null`) |
| Enquiries Inbox, Search, Detail & Optimistic Triage (`expectedVersion`) | Allowed | Allowed |
| Enquiries Bounded CSV Export (`GET /api/admin/enquiries/export`) | **Allowed (Exclusive)** | Denied (`403 FORBIDDEN`) |
| Pricing Draft Edit, Submit Review & Revision History Read | Allowed | Allowed |
| Pricing Approve, Reject, Publish, Unpublish, Restore-then-Approve | **Allowed (Exclusive)** | Denied (`403 FORBIDDEN`) |
| Articles & Case Studies Draft Edit, Submit Review, Preview, History | Allowed | Allowed |
| Articles & Case Studies Approve, Reject, Publish, Unpublish, Archive | **Allowed (Exclusive)** | Denied (`403 FORBIDDEN`) |
| Client Authorizations (`create`, `revoke`, full `internalEvidenceRef`) | **Allowed (Exclusive)** | Denied (`403` / `[OWNER_RESTRICTED]`) |
| Media (`public_cms` upload, metadata edit, submit review, list) | Allowed | Allowed (`public_cms` only) |
| Media (`private_attachments` upload/read/download, approve, withdraw, delete, reconcile) | **Allowed (Exclusive)** | Denied (`403 FORBIDDEN`) |
| AI Assistant Config, Kill-Switch & AI Knowledge Approve/Publish/Archive | **Allowed (Exclusive)** | Read-only config & draft/submit knowledge only |
| Audit Logs (`GET /api/admin/audit-logs`) & Security Context (`GET /api/admin/security/context`) | **Allowed (Exclusive)** | Denied (`403 FORBIDDEN`) |

---

## 4. Admin API Integration Matrix (`workers/suvra-api`)

| Endpoint Group | Method(s) | Status | Notes |
|---|---|---|---|
| `/api/admin/me`, `/api/admin/security/context` | `GET` | **Implemented + Enhanced (B08)** | Adds sanitized non-secret operational flags & cap limits (`runtimeFlags`, `limits`) to `/security/context`. |
| `/api/admin/overview` | `GET` | **Added in B08** | Indexed SQL KPI aggregation across modules; redacts Owner-only private/audit/readiness slices from Editors. |
| `/api/admin/enquiries` | `GET` | **Implemented + Enhanced (B08)** | Adds `sourceChannel` and bounded parameterized `q` search (`referenceCode`, `fullName`, `email`, `companyName`). |
| `/api/admin/enquiries/export` | `GET` | **Added in B08** | Owner-only (`enquiries:export`), bounded `limit <= 250`, RFC 4180 CSV with formula-injection neutralization, `no-store`, writes `ENQUIRY_EXPORTED` audit record. |
| `/api/admin/enquiries/:id`, `/:id/status` | `GET`, `PATCH` | **Implemented (B04)** | Optimistic concurrency (`expectedVersion`), valid status state machine transitions, notes validation. |
| `/api/admin/pricing*` | `GET`, `PATCH`, `POST` | **Implemented (B05)** | All 14 services in `INR` (`₹`, `en-IN`), revision history, review/approve/reject/publish/unpublish/restore. |
| `/api/admin/articles*` | `GET`, `POST`, `PATCH` | **Implemented (B05)** | Versioned structured articles, SEO fields, `mediaAssetId`, review/publish/archive/restore workflow. |
| `/api/admin/case-studies*` | `GET`, `POST`, `PATCH` | **Implemented (B05)** | Concept/blueprint/client project classification, `client_authorizations` gate, Editor evidence redaction. |
| `/api/admin/media*` | `GET`, `POST`, `PUT`, `PATCH` | **Implemented (B06)** | Quarantine-first 3-step R2 upload (`uploads -> content -> complete`), SHA-256 verification, approval/withdraw/delete, Owner-only signed download & `/reconcile`. |
| `/api/admin/assistant*` | `GET`, `PATCH`, `POST` | **Implemented (B07)** | Kill-switch (`POST /kill-switch`), config (`PATCH`), bounded daily usage logs (`GET /usage`), model catalog & hard ceilings (`<= 500` req/day, `<= 8,000` Neurons/day). |
| `/api/admin/ai-knowledge*` | `GET`, `POST`, `PATCH` | **Implemented (B07)** | Multilingual (`en`/`hi`/`hinglish`) knowledge CRUD, provenance tracking, Owner approve/publish/unpublish/archive. |
| `/api/admin/audit-logs` | `GET` | **Implemented + Enhanced (B08)** | Owner-only bounded (`limit <= 50`) pagination with `eventType`, `eventCategory`, and `outcome` filters. |

---

## 5. Corporate, Legal & Security Non-Negotiables

1. **Brand Integrity**: Always use verified Option 4 Suvra Technologies assets (`horizontal-light.png` / `horizontal-dark.png`, `symbol-light-background.png` / `symbol-transparent.png`); never display `"Option 4"` labels or draw substitute monograms.
2. **Founder Privacy & Honesty**: Keep `/leadership` / company copy photo-free; never invent client logos, testimonials, revenue figures, team rosters, or `"Workers AI connected"` indicators unless live `workers_ai` is active.
3. **SUVRIXA Distinction**: Document SUVRIXA strictly as Ravi Ranjan's separate student-focused local second-hand book initiative.
4. **INR Exclusivity**: Reject any non-`INR` currency input; format all monetary values via `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })`.
5. **No PII in Browser Storage**: Keep `localStorage` limited exclusively to theme preference (`suvra-theme` or `suvra-admin-theme`); keep `sessionStorage` empty and never cache enquiries, pricing drafts, audit logs, or private tokens in browser storage.
6. **Zero Remote Provisioning**: Keep staging/production D1 & R2 bindings empty, all `ENABLE_*` / `VITE_ENABLE_*` / `ALLOW_INDEXING` flags `"false"`, and do not run `wrangler deploy` without `--dry-run`.
