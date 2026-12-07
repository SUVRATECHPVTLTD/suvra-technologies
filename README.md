# Suvra Technologies — Frontend Web Platform

Official corporate website and multi-route frontend platform for **Suvra Technologies** (*Engineering Tomorrow. Empowering Today.*).

- **Company**: Suvra Technologies (`Technology & Innovation Company`, established 2026)
- **Founder & CEO**: Ravi Ranjan
- **Headquarters**: Ramdyalu, Muzaffarpur, Bihar, India – 842002
- **Contact**: `ofclsuvratech@gmail.com` · `+91 7281921311` (Phone & Business WhatsApp)
- **Target Markets**: India and International Markets

## Technology Stack & Architecture Note

- **Provisioned Runtime**: React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router v7 (`BrowserRouter`), Motion (`motion/react`), Lucide React.
- **Next.js Note**: Because this AI Studio workspace is provisioned on Vite (`vite.config.ts`), the frontend is implemented using Vite + React Router as the documented fallback while keeping components, semantic CSS tokens, typed CMS/service models (`src/types/cms.ts`), and `suvraApi` (`src/services/apiClient.ts`) cleanly structured for future Next.js App Router or Cloudflare Pages/Workers deployment.
- **Cloudflare-First Readiness**: `src/` contains zero Node.js-only runtime imports (`fs`, `path`, `express`, `dotenv`) and compiles into static split bundles (`dist/`) hosted via root `wrangler.jsonc` (`assets.not_found_handling: "single-page-application"`) on Cloudflare Workers Static Assets without legacy `_redirects` catch-all rules.

## Local Setup & Scripts

```bash
npm install
npm run dev      # Starts Vite dev server on port 3000
npm run lint     # Runs TypeScript strict check (tsc --noEmit)
npm run build    # Builds production bundle into dist/
npm run preview  # Previews production build locally
bun scripts/verify-browser.mjs   # Headless Chromium viewport, route & preview audit
bun scripts/verify-b04-e2e.mjs   # Local B04 Playwright + Worker + D1 enquiry integration test
bun scripts/verify-b05-e2e.mjs   # Local B05 Playwright + Worker + D1 CMS & pricing test
bun scripts/verify-b06-e2e.mjs   # Local B06 Playwright + Worker + D1 & R2 media pipeline test
bun scripts/verify-b07-e2e.mjs   # Local B07 Playwright + Worker + D1 AI assistant & budget test
bun scripts/verify-b08-e2e.mjs   # Local B08 Playwright (23 scenarios) + isolated Admin Console test

# Isolated Enterprise Admin Console (apps/admin -> dist-admin/, local port 3001)
bun install --cwd apps/admin --frozen-lockfile
bun run --cwd apps/admin lint
bun run --cwd apps/admin test
bun run --cwd apps/admin build

# Isolated Cloudflare Workers + Hono + local D1/R2/Workers AI backend (Phase B01–B08, local port 8787)
bun install --cwd workers/suvra-api
bun run --cwd workers/suvra-api typecheck
bun x --cwd workers/suvra-api wrangler d1 migrations apply DB --local --force
bun run --cwd workers/suvra-api db:seed:local
bun run --cwd workers/suvra-api test
bun run --cwd workers/suvra-api dev    # Local Worker on http://127.0.0.1:8787
```

### Environment Variables

See `.env.example` for template keys:
- `SITE_URL` / `VITE_SITE_URL`: Purchased production canonical domain origin (leave blank during development, preview, and staging).
- `ALLOW_INDEXING` / `VITE_ALLOW_INDEXING`: Set to `"true"` **only** when deploying to the verified production domain (`noindex, nofollow` and `Disallow: /` are enforced automatically across development, preview, and staging hosts).
- `GOOGLE_SITE_VERIFICATION` / `VITE_GSC_VERIFICATION`: Optional Google Search Console verification token injected into HTML metadata at launch.
- `VITE_API_BASE_URL`: Base URL for the Cloudflare Workers + Hono API backend.
- `VITE_ENABLE_ENQUIRY_API`: Explicit enquiry intake activation flag (`"false"` by default, preserving non-persistent Email/WhatsApp preview mode until enabled alongside `VITE_API_BASE_URL`).
- `VITE_ENABLE_CMS_API`: Explicit dynamic CMS activation flag (`"false"` by default, preserving verified static `/blog` and `/case-studies` datasets until opted in alongside `VITE_API_BASE_URL`).
- `VITE_ENABLE_PRICING_API`: Explicit dynamic pricing activation flag (`"false"` by default, rendering honest `Custom Pricing` fallbacks without public `/api/pricing` calls until opted in).
- `VITE_ENABLE_MEDIA_API`: Explicit dynamic R2 CMS media rendering flag (`"false"` by default, preserving text-clean blog cards and schematic portfolio blueprints until enabled alongside `VITE_ENABLE_CMS_API` and `VITE_API_BASE_URL`).
- `VITE_TURNSTILE_SITE_KEY` & `VITE_PRIVACY_NOTICE_VERSION`: Optional Turnstile site key and privacy notice version sent with live enquiry submissions.
- `VITE_ENABLE_ASSISTANT_AI`: Feature gate for Cloudflare Workers AI (`"false"` by default, operating Suvra AI Assistant in zero-cost Automated FAQ mode).

## Documentation Index

- [`AGENTS.md`](./AGENTS.md) — Engineering standards, brand asset rules, and content truthfulness guardrails for future contributors.
- [`docs/FRONTEND-ARCHITECTURE.md`](./docs/FRONTEND-ARCHITECTURE.md) — Component topology, state management, chunk splitting, `_headers`, and Cloudflare compatibility.
- [`docs/ROUTE-INVENTORY.md`](./docs/ROUTE-INVENTORY.md) — Complete public route map (`58` runtime routes: `53` indexable routes including `/sitemap`, `5` dedicated location pages + `17` city directory anchors on `/locations`, `4` legal drafts including `/refund-policy`, custom 404).
- [`docs/ENTERPRISE-NAVIGATION-IMPLEMENTATION-REPORT.md`](./docs/ENTERPRISE-NAVIGATION-IMPLEMENTATION-REPORT.md) — Enterprise floating capsule header, hover-intent mega menus, animated Call Us CTA, and 22-market location coverage verification.
- [`docs/DESIGN-SYSTEM.md`](./docs/DESIGN-SYSTEM.md) — Typography, light/dark color tokens, WCAG 2.2 AA contrast, and motion specifications.
- [`docs/BRAND-ASSET-USAGE.md`](./docs/BRAND-ASSET-USAGE.md) — Integration rules for the immutable Option 4 ST monogram and raster derivatives.
- [`docs/SERVICE-PRICING-CONFIGURATION.md`](./docs/SERVICE-PRICING-CONFIGURATION.md) — Independent INR pricing schema, deliverables configuration, and bundle confidentiality policy.
- [`docs/SUVRA-AI-ASSISTANT-ARCHITECTURE.md`](./docs/SUVRA-AI-ASSISTANT-ARCHITECTURE.md) — Suvra AI Assistant design, English/Hindi/Hinglish FAQ engine, free-tier limits, and security guardrails.
- [`docs/BACKEND-INTEGRATION-CONTRACT.md`](./docs/BACKEND-INTEGRATION-CONTRACT.md) — Future API endpoints (`POST /api/enquiries`, `POST /api/chat`, `GET /api/pricing`), D1/Drizzle entities, R2 media, Turnstile, and Cloudflare Zero Trust handoff.
- [`docs/FRONTEND-SECURITY-AUDIT.md`](./docs/FRONTEND-SECURITY-AUDIT.md) — Phase 3 frontend security review, bundle confidentiality patch, XSS/prompt-injection checks, and Cloudflare edge headers.
- [`docs/PERFORMANCE-SEO-ACCESSIBILITY-REPORT.md`](./docs/PERFORMANCE-SEO-ACCESSIBILITY-REPORT.md) — Production chunk weights, Web Vitals runtime checks, SEO `noindex` safety, and WCAG 2.2 AA audit.
- [`docs/PRODUCTION-DEPLOYMENT-CHECKLIST.md`](./docs/PRODUCTION-DEPLOYMENT-CHECKLIST.md) — Domain purchase, Cloudflare Pages/Workers deployment, Search Console, and backend launch readiness steps.
- [`docs/FINAL-FRONTEND-RELEASE-GATE.md`](./docs/FINAL-FRONTEND-RELEASE-GATE.md) — **Phase 4 release gate**: verification statuses (`PASS`/`FIXED`/`WARNING`/`NOT TESTED`/`BLOCKER`), exact bundle sizes, 9-route lab metrics, and reproducible external audit commands.
- [`docs/FRONTEND-DESIGN-FREEZE.md`](./docs/FRONTEND-DESIGN-FREEZE.md) — **Phase 4 design freeze**: locked brand identity, header/mega-nav, 15-section homepage, 56 routes, photo-free founder policy, INR-only rules, and motion freeze.
- [`docs/BACKEND-MASTER-ARCHITECTURE.md`](./docs/BACKEND-MASTER-ARCHITECTURE.md) — **Backend Phase Plan**: Cloudflare-first (Pages, Workers + Hono, D1, R2, Turnstile, Zero Trust, Workers AI) + OCI hybrid topology.
- [`docs/API-ENDPOINT-INVENTORY.md`](./docs/API-ENDPOINT-INVENTORY.md) — **Backend Phase Plan**: Static-vs-dynamic endpoint evaluation and Hono/Zod public + admin contracts.
- [`docs/DATABASE-SCHEMA-PLAN.md`](./docs/DATABASE-SCHEMA-PLAN.md) — **Backend Phase Plan**: Normalized Cloudflare D1 + Drizzle ORM schema, indexes, PII classification, and retention rules.
- [`docs/CLOUDFLARE-INFRASTRUCTURE-PLAN.md`](./docs/CLOUDFLARE-INFRASTRUCTURE-PLAN.md) — **Backend Phase Plan**: Cloudflare services topology, DNS/TLS, R2 buckets, Zero Trust, and OCI off-site encrypted backup + Tunnel plan.
- [`docs/ADMIN-DASHBOARD-SPECIFICATION.md`](./docs/ADMIN-DASHBOARD-SPECIFICATION.md) — **Backend Phase Plan**: Phase 1 MVP vs Phase 2 admin modules, RBAC matrix, and INR price approval gates.
- [`docs/SECURITY-AND-ACCESS-CONTROL-PLAN.md`](./docs/SECURITY-AND-ACCESS-CONTROL-PLAN.md) — **Backend Phase Plan**: Zero Trust JWT validation, Turnstile, R2 upload limits, CORS/CSP, and secret rotation.
- [`docs/FREE-TIER-COST-CONTROL.md`](./docs/FREE-TIER-COST-CONTROL.md) — **Backend Phase Plan**: Verified Cloudflare & OCI free-tier allowances, AI neuron/request circuit breakers, and zero-surprise-bill rules.
- [`docs/BACKEND-IMPLEMENTATION-ROADMAP.md`](./docs/BACKEND-IMPLEMENTATION-ROADMAP.md) — **Backend Phase Plan**: Sequenced Milestones 0–4 starting with B01 Worker foundation and D1/enquiry milestones.
- [`docs/B01-BACKEND-FOUNDATION-REPORT.md`](./docs/B01-BACKEND-FOUNDATION-REPORT.md) — **Phase B01 Report**: Isolated `workers/suvra-api/` Cloudflare Workers + Hono foundation, security middleware, tests, and deferred boundaries.
- [`docs/B02-BACKEND-SECURITY-REPORT.md`](./docs/B02-BACKEND-SECURITY-REPORT.md) — **Phase B02 Report**: Cryptographic Zero Trust JWT verification (`RS256`/`ES256`), Owner/Editor RBAC, Turnstile verification, route-specific CORS, sliding-window rate limiting, idempotency, strict JSON security parser, and fail-closed production safeguards.
- [`docs/B03-DATABASE-IMPLEMENTATION-REPORT.md`](./docs/B03-DATABASE-IMPLEMENTATION-REPORT.md) — **Phase B03 Report**: Local Cloudflare D1 + Drizzle ORM `7`-table schema, SQL migrations, baseline unpublished INR seed, B02 carry-forward security fixes, `/api/ready`, and Miniflare test results.
- [`docs/B04-ENQUIRY-LEAD-MANAGEMENT-REPORT.md`](./docs/B04-ENQUIRY-LEAD-MANAGEMENT-REPORT.md) — **Phase B04 Report**: Local enquiry intake (`POST /api/enquiries`, `/api/contact`), D1 `reservation_token` fencing, `enquiry_notifications` outbox, Zero Trust lead management, explicit-flag frontend integration, and E2E verification.
- [`docs/B05-CMS-AND-PRICING-IMPLEMENTATION-REPORT.md`](./docs/B05-CMS-AND-PRICING-IMPLEMENTATION-REPORT.md) — **Phase B05 Report**: Local versioned service pricing, blog & case-study CMS, `client_authorizations` gate, Zero Trust admin/public publication workflows, and E2E verification.
- [`docs/B06-R2-MEDIA-STORAGE-IMPLEMENTATION-REPORT.md`](./docs/B06-R2-MEDIA-STORAGE-IMPLEMENTATION-REPORT.md) — **Phase B06 Report**: Local Cloudflare R2 two-bucket isolation (`public_cms` / `private_attachments`), quarantine upload pipeline, magic/dimension validation, atomic D1 quota counters, CMS media linking, and Playwright E2E verification.
- [`docs/B07-LIVE-AI-ASSISTANT-IMPLEMENTATION-REPORT.md`](./docs/B07-LIVE-AI-ASSISTANT-IMPLEMENTATION-REPORT.md) — **Phase B07 Report**: Grounded Workers AI assistant integration, EN/HI/Hinglish FAQ-first interception, atomic Neuron budgeting, zero-transcript privacy, kill switch, and local E2E verification.
- [`docs/B08-ADMIN-DASHBOARD-IMPLEMENTATION-REPORT.md`](./docs/B08-ADMIN-DASHBOARD-IMPLEMENTATION-REPORT.md) — **Phase B08 Report**: Isolated Enterprise Admin Console (`/apps/admin/` -> `dist-admin/`), Zero Trust RBAC, targeted B08 Worker endpoints, 23-scenario Playwright E2E, and bundle isolation audit.
- [`docs/B08-IMPLEMENTATION-REQUIREMENTS.md`](./docs/B08-IMPLEMENTATION-REQUIREMENTS.md) & [`docs/B08-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B08-BACKEND-IMPLEMENTATION-CHECKPOINT.md) — **Phase B08 Specs & Checkpoint**: `B08-R2` requirements, Admin API integration matrix, Cloudflare Zero Trust free-plan limits, and stage completion log.
- [`docs/WORKERS-AI-MODEL-AND-BUDGET-POLICY.md`](./docs/WORKERS-AI-MODEL-AND-BUDGET-POLICY.md), [`docs/AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md`](./docs/AI-KNOWLEDGE-GROUNDING-SPECIFICATION.md), [`docs/MULTILINGUAL-ASSISTANT-POLICY.md`](./docs/MULTILINGUAL-ASSISTANT-POLICY.md), [`docs/AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md`](./docs/AI-SAFETY-AND-PROMPT-INJECTION-DEFENSE.md), [`docs/B07-SECURITY-AND-COMPLIANCE-CHECKLIST.md`](./docs/B07-SECURITY-AND-COMPLIANCE-CHECKLIST.md), & [`docs/B07-TEST-EXECUTION-REPORT.md`](./docs/B07-TEST-EXECUTION-REPORT.md) — **Phase B07 AI Specs**: Model Neuron rates, 20 grounded knowledge entries, EN/HI/Hinglish policy, prompt-injection defense, and `synthetic_local` vs remote test scope.
- [`docs/MEDIA-STORAGE-ARCHITECTURE.md`](./docs/MEDIA-STORAGE-ARCHITECTURE.md), [`docs/MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md`](./docs/MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT.md), [`docs/MEDIA-SECURITY-AND-FILE-VALIDATION.md`](./docs/MEDIA-SECURITY-AND-FILE-VALIDATION.md), [`docs/MEDIA-LIFECYCLE-AND-RECONCILIATION.md`](./docs/MEDIA-LIFECYCLE-AND-RECONCILIATION.md), [`docs/R2-STORAGE-COST-CONTROL.md`](./docs/R2-STORAGE-COST-CONTROL.md), [`docs/CLIENT-MEDIA-AUTHORIZATION-AND-WITHDRAWAL.md`](./docs/CLIENT-MEDIA-AUTHORIZATION-AND-WITHDRAWAL.md), & [`docs/CMS-MEDIA-INTEGRATION-GUIDE.md`](./docs/CMS-MEDIA-INTEGRATION-GUIDE.md) — **Phase B06 R2 & Media Specs**: Standard-only tier controls, HMAC upload/download tokens, structural binary sniffing, quota reconciliation, immediate withdrawal, and opt-in frontend rendering.
- [`docs/CMS-CONTENT-MANAGEMENT-ARCHITECTURE.md`](./docs/CMS-CONTENT-MANAGEMENT-ARCHITECTURE.md), [`docs/CMS-APPROVAL-AND-PUBLICATION-WORKFLOW.md`](./docs/CMS-APPROVAL-AND-PUBLICATION-WORKFLOW.md), [`docs/PRICING-ADMIN-API-CONTRACT.md`](./docs/PRICING-ADMIN-API-CONTRACT.md), [`docs/CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md`](./docs/CMS-PUBLIC-AND-ADMIN-API-CONTRACT.md), & [`docs/CMS-REVISION-AND-AUDIT-STRATEGY.md`](./docs/CMS-REVISION-AND-AUDIT-STRATEGY.md) — **Phase B05 CMS & Pricing Specs**: Versioned revision model, state machines, Owner/Editor RBAC contracts, live-snapshot isolation, and audit history.
- [`docs/ENQUIRY-API-CONTRACT.md`](./docs/ENQUIRY-API-CONTRACT.md), [`docs/ENQUIRY-TRANSACTION-AND-IDEMPOTENCY.md`](./docs/ENQUIRY-TRANSACTION-AND-IDEMPOTENCY.md), [`docs/LEAD-MANAGEMENT-WORKFLOW.md`](./docs/LEAD-MANAGEMENT-WORKFLOW.md), & [`docs/ENQUIRY-PRIVACY-AND-RETENTION-GUIDE.md`](./docs/ENQUIRY-PRIVACY-AND-RETENTION-GUIDE.md) — **Phase B04 Enquiry Specs**: Canonical intake/admin contracts, fenced atomic D1 transaction lifecycle, optimistic status transitions, and consent/retention governance.
- [`docs/DATABASE-SCHEMA-REFERENCE.md`](./docs/DATABASE-SCHEMA-REFERENCE.md), [`docs/DATABASE-MIGRATION-GUIDE.md`](./docs/DATABASE-MIGRATION-GUIDE.md), & [`docs/DATABASE-DATA-INTEGRITY-AND-RETENTION.md`](./docs/DATABASE-DATA-INTEGRITY-AND-RETENTION.md) — **Phase B03–B07 Database Docs**: Mermaid ER diagram (`21` tables), SQLite `CHECK` constraints, local `wrangler d1` workflows (`0000`–`0004_broad_phil_sheldon.sql`), retention governance, and atomic concurrency guarantees.
- [`docs/BACKEND-API-CONVENTIONS.md`](./docs/BACKEND-API-CONVENTIONS.md), [`docs/BACKEND-ENVIRONMENT-CONFIGURATION.md`](./docs/BACKEND-ENVIRONMENT-CONFIGURATION.md), & [`docs/BACKEND-LOCAL-DEVELOPMENT-GUIDE.md`](./docs/BACKEND-LOCAL-DEVELOPMENT-GUIDE.md) — **Phase B01–B07 Engineering Docs**: Envelope/error specs (`/api/ready` included), env fail-closed rules, and local `wrangler dev` + D1/R2 guide.
- [`docs/B01-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B01-BACKEND-IMPLEMENTATION-CHECKPOINT.md), [`docs/B02-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B02-BACKEND-IMPLEMENTATION-CHECKPOINT.md), [`docs/B03-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B03-BACKEND-IMPLEMENTATION-CHECKPOINT.md), [`docs/B04-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B04-BACKEND-IMPLEMENTATION-CHECKPOINT.md), [`docs/B05-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B05-BACKEND-IMPLEMENTATION-CHECKPOINT.md), [`docs/B06-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B06-BACKEND-IMPLEMENTATION-CHECKPOINT.md), & [`docs/B07-BACKEND-IMPLEMENTATION-CHECKPOINT.md`](./docs/B07-BACKEND-IMPLEMENTATION-CHECKPOINT.md) — **Backend Recovery Checkpoints**: Verified B01–B07 execution records.
- [`docs/PHASE-4.1-FOOTER-LEGAL-SEO-REPORT.md`](./docs/PHASE-4.1-FOOTER-LEGAL-SEO-REPORT.md) — **Phase 4.1 Report**: 5-column Corporate Footer, Legal Trust Center (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`), HTML/XML Sitemap, and QA results.
- [`docs/LEGAL-COMPLIANCE-RESEARCH.md`](./docs/LEGAL-COMPLIANCE-RESEARCH.md) — **Phase 4.2 Legal Research**: Primary Indian & Bihar regulatory verification (IT Act Sec. 43A/72A & SPDI Rules active to May 2027, DPDP Act 2023 & Rules 2025 phased timeline, Consumer Protection Act 2019, Copyright Act Sec. 17, GST SAC & Bihar establishment transition).
- [`docs/COMMERCIAL-POLICY-DECISIONS.md`](./docs/COMMERCIAL-POLICY-DECISIONS.md) — **Phase 4.2 Commercial Matrix**: Separates owner-confirmed baseline rules (including milestone-based refund principle), recommended defaults pending sign-off, and unconfirmed entity/tax/court decisions.
- [`docs/CLIENT-CONTRACT-FRAMEWORK.md`](./docs/CLIENT-CONTRACT-FRAMEWORK.md) — **Phase 4.2 Internal Templates**: Structured MSA, SOW, NDA, SLA, Proposal, Change Request, Acceptance, DPA, and Maintenance frameworks (stored strictly in `/docs/`, excluded from `dist/`).
- [`docs/PRIVACY-AND-DATA-GOVERNANCE-PLAN.md`](./docs/PRIVACY-AND-DATA-GOVERNANCE-PLAN.md) — **Phase 4.2 Governance & SOP**: Active processing inventory (`suvra-theme` only), retention/deletion rules, AI/international boundaries, and 10-category Customer Assistance & Grievance SOP.
- [`docs/BACKEND-COMPLIANCE-GATES.md`](./docs/BACKEND-COMPLIANCE-GATES.md) — **Phase 4.2 Release Gates**: Mandatory compliance, consent, PCI-DSS isolation, and DPDP prerequisites before enabling D1 enquiries, Workers AI, analytics, checkout, or R2/OCI.
- [`docs/LEGAL-POLICY-FINALIZATION-REPORT.md`](./docs/LEGAL-POLICY-FINALIZATION-REPORT.md) — **Phase 4.2 Final Report**: Comprehensive legal/commercial/UI finalization summary, GitHub public-repo exposure review, QA verification, and outstanding owner/counsel decisions.
- [`docs/IMPLEMENTATION-CHECKPOINT.md`](./docs/IMPLEMENTATION-CHECKPOINT.md) — **Phase 4.2 Recovery Checkpoint**: Verified requirement matrix, modified files inventory, post-resume test results, and pending owner/counsel approvals.
- [`docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md`](./docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md) — Legal review & publication gate required before marking draft policies effective or indexable.
- [`docs/SEO-GEO-AEO-STRATEGY.md`](./docs/SEO-GEO-AEO-STRATEGY.md) — Technical SEO, GEO/AEO structure, and honest SPA prerendering / Cloudflare `HTMLRewriter` roadmap.
- [`docs/SITEMAP-ARCHITECTURE.md`](./docs/SITEMAP-ARCHITECTURE.md) — Single-source route derivation (`src/config/seoRoutes.ts`), clean XML schema, and `robots.txt` rules.
- [`docs/CONTENT-DISCOVERY-ROADMAP.md`](./docs/CONTENT-DISCOVERY-ROADMAP.md) — Post-domain organic discovery, technical content, and regional governance roadmap.
- [`docs/PHASE-3-FRONTEND-READINESS-REPORT.md`](./docs/PHASE-3-FRONTEND-READINESS-REPORT.md) — Earlier Phase 3 engineering readiness report.
- [`docs/FRONTEND-QA-REPORT.md`](./docs/FRONTEND-QA-REPORT.md) & [`docs/FRONTEND-FINAL-REPORT.md`](./docs/FRONTEND-FINAL-REPORT.md) — Earlier Phase 1–2 QA and release audit records.

## Known Limitations (Frontend Phase)

1. **Remote Cloud Provisioning & Production Activation Disabled by Default (`B01–B08` Implemented Locally)**: Cloudflare Workers + Hono (`workers/suvra-api/`) and the isolated Enterprise Admin Console (`apps/admin/` -> `dist-admin/`) implement B01–B08 locally across `22` D1 tables (`0000`–`0005` migrations) and local R2 buckets (`PUBLIC_MEDIA_BUCKET`/`PRIVATE_ATTACHMENTS_BUCKET`) with Miniflare Vitest + Playwright verification. Public `dist/` preserves zero `/admin` routes, zero `X-Dev-Auth-Email` helpers, and native Cloudflare Workers SPA routing (`wrangler.jsonc` `name: "www"`). All `14/14` service pricing records remain `unpublished` (`starting_price = NULL`), `assistant_config.ai_backend_enabled` remains `0`, and all public runtime flags (`ENABLE_*`, `VITE_ENABLE_*`, `ALLOW_INDEXING`) default to `"false"` until Gate 1 legal/founder sign-off and cloud cutover.
2. **Draft Legal Pages**: `/privacy-policy` (`SUVRA-POL-PRIVACY`), `/terms-and-conditions` (`SUVRA-POL-TERMS`), `/refund-policy` (`SUVRA-POL-REFUND`), and `/cookie-policy` (`SUVRA-POL-COOKIE`) remain at `v0.2.0-draft` (`pending_review`, `noindex, nofollow`, `effectiveDate: null`) pending formal legal counsel review and founder sign-off.
3. **Founder & Leadership Presentation**: The Founder & CEO profile intentionally uses a professional, photo-free, typography-based executive presentation. A personal photograph is not required, and missing founder photography must not be treated as an outstanding implementation requirement.
4. **Domain & Third-Party Audits Pending**: Official production domain purchase, Google Search Console verification, and external Lighthouse CLI / `axe-core` CLI scans remain `PENDING` / `NOT TESTED` inside this container.
