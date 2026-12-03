# B05 CMS, Service Pricing, Versioned Content & Publication Implementation Report — Suvra Technologies

**Phase**: `B05 — Dynamic CMS, Service Pricing, Versioned Content & Secure Publication Management`  
**Status**: `COMPLETED (VERIFIED LOCALLY; REMOTE CLOUD PROVISIONING & PUBLIC ACTIVATION FLAGS DISABLED BY DEFAULT)`  
**Verified Baseline Commit**: `b989fcb1a5227ac28be8ed866a5dd5cc99023508` (`feat: implement enquiry intake gates and migrate to Bun`)  
**Worker Package**: `workers/suvra-api` (`0.5.0-b05`)

---

## 1. Executive Summary

Phase B05 implements versioned, audit-tracked, approval-gated **Service Pricing** and **CMS Content Management (Technical Articles & Portfolio/Case Studies)** on Cloudflare Workers + Hono + Drizzle ORM + Cloudflare D1, paired with explicit-flag opt-in integration on the React frontend (`src/services/apiClient.ts`, `src/context/PublicContentContext.tsx`, `src/config/pricing.ts`).

All activation gates (`ENABLE_PUBLIC_CMS_API`, `ENABLE_PRICING_PUBLICATION`, `VITE_ENABLE_CMS_API`, `VITE_ENABLE_PRICING_API`, `ENABLE_ENQUIRY_INTAKE`, `VITE_ENABLE_ENQUIRY_API`, `ENABLE_ASSISTANT_AI`, `VITE_ENABLE_ASSISTANT_AI`) remain defaulted to `"false"`. All `14/14` baseline service pricing configurations in local D1 remain strictly `unpublished` with `starting_price = NULL`, preserving public `Custom Pricing` (`INR`, `₹`) and confidentiality.

---

## 2. Database & Migration Deliverables (`0002_complex_silk_fever.sql`)

Local D1 expanded from `8` tables (B04) to **`14` normalized tables**:
- **`pricing_configs` (extended)**: Added `version`, `current_draft_revision_id`, `published_revision_id`, `published_snapshot_json`, `published_at`, `published_by_identity_id`, `unpublished_at` with SQLite `CHECK (chk_pricing_publication_consistency)`.
- **`pricing_revisions` (new)**: Immutable revision history per `service_id` + `revision_number`, `parent_revision_id`, `review_status` (`draft | submitted_for_review | approved | rejected`), `change_summary`, SHA-256 `content_hash`, approval/rejection evidence, and INR/billing compatibility `CHECK` constraints.
- **`cms_articles` & `cms_article_revisions` (new)**: Editorial lifecycle (`draft | in_review | approved | published | unpublished | archived`), optimistic `version`, `published_revision_id`, SHA-256 `content_hash`, structured `sections_json`, SEO metadata, and approval evidence `CHECK` constraints.
- **`cms_case_studies` & `cms_case_study_revisions` (new)**: Portfolio & concept lifecycle enforcing `is_concept` vs `project_classification` SQLite `CHECK (chk_cms_cs_concept_consistency)` (`Concept Demonstration`, `Architecture Blueprint`, `Authorized Client Project`).
- **`client_authorizations` (new)**: Non-concept client verification table tracking `verification_status` (`pending | verified | expired | revoked`), `client_reference`, `authorization_scope`, `internal_evidence_ref` (Owner-only visibility), and optional expiration (`expires_at`).
- **`audit_logs` (extended)**: Added `commercial` and `cms` event categories and canonical pricing/content/client-authorization audit event types + target categories.

Baseline repeatable seeding (`bun run --cwd=workers/suvra-api db:seed:local`):
- Inserts `14/14` unpublished `pricing_configs` (`starting_price = NULL`, `is_published = 0`), `assistant_config` (`ai_backend_enabled = 0`), `4` baseline articles, and `4` concept case studies (`INSERT OR IGNORE`, non-destructive to existing edited records).

---

## 3. Backend Domain, Security & Route Architecture

- **Content Sanitization & Validation (`src/lib/cms/contentValidation.ts`)**: Strict Zod schemas rejecting HTML/script/style/iframe/svg markup, `javascript:`/`vbscript:`/`data:text/html` URLs, invalid slugs, reserved path segments, unsafe `mediaRef` traversal paths, non-INR currencies, negative/fractional rupee integers, and incompatible `pricingType` + `billingInterval` pairs.
- **Transactional Publication Coordinator (`src/lib/cms/publicationService.ts`)**: Coordinates `d1.batch()` writes pairing state mutations (`WHERE version = ?`) with conditional SQLite audit inserts (`WHERE (SELECT changes()) = 1`) so optimistic-lock conflicts or revoked authorizations commit zero partial state and zero false audit records.
- **Public Read Routes (`Cache-Control: no-store`)**:
  - `GET /api/pricing`, `GET /api/pricing/:serviceId` (`publicPricing.ts`)
  - `GET /api/articles`, `GET /api/articles/:slug` (`publicArticles.ts`)
  - `GET /api/case-studies`, `GET /api/case-studies/:slug` (`publicCaseStudies.ts`)
- **Zero Trust Protected Admin Routes (`/api/admin/*`)**:
  - Pricing (`adminPricing.ts`): list, detail + revisions, save draft, submit review, approve, reject, publish, unpublish, restore revision.
  - Articles (`adminArticles.ts`): list, create, detail, revisions, save draft, submit review, approve, reject, publish, unpublish, archive, restore revision.
  - Case Studies (`adminCaseStudies.ts`): list, create, detail (redacting `internalEvidenceRef` to `[OWNER_RESTRICTED]` for `editor` role), revisions, save draft, submit review, approve, reject, publish, unpublish, archive, restore, create/revoke client authorizations.
  - Audit Viewer (`adminAudit.ts`): `GET /api/admin/audit-logs` (`owner` only, bounded `<= 50`, redacted emails/IPs).
- **CSRF & Origin Separation**: Wildcard admin subpaths (`POST /api/admin/pricing/*`, `/articles/*`, `/case-studies/*`) bound cleanly in `routes.ts`; cookie-authenticated browser mutations verify `Origin` against `ADMIN_ALLOWED_ORIGINS` and block `Sec-Fetch-Site: cross-site`.

---

## 4. Frontend Opt-In Integration (`src/services/apiClient.ts`, `src/context/PublicContentContext.tsx`)

- **Default Flag Behavior (`VITE_ENABLE_CMS_API="false"`, `VITE_ENABLE_PRICING_API="false"`)**: Zero HTTP calls emitted to `/api/pricing`, `/api/articles`, or `/api/case-studies`; service UI renders `Custom Pricing`; blog/portfolio use static verified baseline content.
- **Activated Local Testing Mode**:
  - Strict client DTO validators (`parsePublicPricingApiItem`, `parsePublicArticle*`, `parsePublicCaseStudy*`) fail closed on non-INR currencies, negative prices, invalid concept classifications, or malformed fields.
  - Request deduplication and `AbortController` cleanup prevent duplicate concurrent fetches.
  - Withdrawn or unpublished remote articles/case studies return honest `404` (`NotFoundPage`) without falling back to deleted static entries; network failures surface honest retryable error states (`ErrorState`) or safe `Custom Pricing`.

---

## 5. Verification Summary & Known Limitations

- **Worker Typecheck & Tests**: `bun --cwd=workers/suvra-api run typecheck` (`0` errors) and all `8` Vitest suites (`48/48` tests) passed locally against Miniflare D1.
- **B05 E2E Playwright Suite (`scripts/verify-b05-e2e.mjs`)**: Verified default static mode (`0` CMS/pricing requests), baseline unpublished `Custom Pricing`, live INR formatting (`Starting ₹75,000`), draft isolation (`194827` never exposed), instant unpublish reversion, live article & case study publication/withdrawal -> `404`, network outage UI states, dark/light themes, `320px`/`390px` viewports, browser storage isolation, and `dist/` bundle confidentiality.
- **Known Limitations**:
  - Client SPA routes rely on runtime fetch when `VITE_ENABLE_CMS_API="true"` / `VITE_ENABLE_PRICING_API="true"`; non-JS crawlers require pre-B10 prerendering or Cloudflare Workers `HTMLRewriter` + dynamic XML sitemap generation at cutover.
  - Public endpoints return `Cache-Control: no-store` in B05 rather than edge CDN caching (edge cache purge hooks deferred until custom domain cutover).
  - Visual Admin Console UI (`/admin/*`) and Cloudflare R2 media uploads (`mediaRef` storage) remain deferred to B06+.
