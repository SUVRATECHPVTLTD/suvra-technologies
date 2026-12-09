# Backend Implementation Roadmap — Suvra Technologies

**Status**: `APPROVED PHASED ROADMAP — READY FOR EXECUTION UPON FOUNDER AUTHORIZATION`  
**Prerequisite**: Phase 4 Frontend Release Gate passed & Design Freeze signed (`docs/FRONTEND-DESIGN-FREEZE.md`).

---

## Milestone 0 — Pre-Provisioning & Local Readiness Checklist (`Owner Gate`)

- [ ] Review and replace draft copy on `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, and `/cookie-policy` (`docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md`) prior to public commercial launch.
- [ ] Sign off on Phase 4 Frontend Design Freeze.
- [ ] Sync latest clean frontend & B01 backend workspace to GitHub (`SUVRATECHPVTLTD/suvra-technologies`).
- *(Note: Local & staging Worker development proceeds without waiting on custom domain purchase; custom domain purchase and DNS delegation are gated at Milestone 1 Production Cutover below.)*

---

## Milestone 1 — Foundation Backend & Lead Capture (`Recommended First Backend Build`)

**Goal**: Replace preview-mode enquiry drafting with real persistent D1 storage, anti-bot protection, and dynamic INR pricing boundary while keeping AI in zero-cost FAQ mode.

1. **Worker & Database Bootstrap**:
   - **Phase B01 (Completed)**: Initialized isolated Hono + TypeScript + Zod Worker foundation (`workers/suvra-api/`) with `wrangler.jsonc`, security middleware, PII-safe logging, `/api/health` liveness, and `/api/version`.
   - **Phase B02 (Completed)**: Added cryptographic Cloudflare Access JWT verification, Owner/Editor RBAC, Turnstile verification, rate limiting, idempotency, strict JSON security parser, and fail-closed production safeguards.
   - **Phase B03 (Completed Locally)**: Implemented local Cloudflare D1 + Drizzle ORM (`7` tables, SQL migrations, repeatable baseline seed of `14` unpublished INR services + `assistant_config` kill-switch OFF singleton, repositories, privacy retention helpers, atomic `D1IdempotencyAdapter`, `D1SecurityAuditSink`, `GET /api/ready`, and live `databaseState`).
   - **Phase B04 (Completed Locally — Intake Disabled by Default)**: Added SQL migration `0001`, `enquiry_notifications` outbox (`8` total D1 tables), `POST /api/enquiries` & `POST /api/contact` with `D1EnquiryTransactionService` (`reservation_token` fencing + atomic 4-statement `db.batch`), Crockford Base32 reference codes, `NoopLocalTestNotificationAdapter`, protected admin lead management (`GET /api/admin/enquiries`, `GET /api/admin/enquiries/:id`, `PATCH /api/admin/enquiries/:id/status`), and explicit-flag frontend integration (`VITE_ENABLE_ENQUIRY_API="false"` / `ENABLE_ENQUIRY_INTAKE="false"` by default).
   - **Phase B05 (Completed Locally — Public Activation Flags Disabled by Default)**: Added SQL migration `0002_complex_silk_fever.sql` (`14` total D1 tables including `pricing_revisions`, `cms_articles`, `cms_article_revisions`, `cms_case_studies`, `cms_case_study_revisions`, `client_authorizations`), immutable draft/review/approve/publish/unpublish/restore workflows, client authorization revocation auto-unpublish, Owner/Editor RBAC extensions, `GET /api/pricing*`, `GET /api/articles*`, `GET /api/case-studies*`, `GET /api/admin/audit-logs`, and opt-in frontend integration (`VITE_ENABLE_CMS_API="false"`, `VITE_ENABLE_PRICING_API="false"` by default).
   - **Phase B06 (Completed Locally — Public/Media Flags Disabled by Default)**: Added SQL migration `0003_funny_big_bertha.sql` (`17` total D1 tables including `media_assets`, `media_upload_sessions`, `storage_usage_counters`, `media_asset_id` CMS foreign keys, and extended `'media'` audit category), local R2 bucket bindings (`PUBLIC_MEDIA_BUCKET`, `PRIVATE_ATTACHMENTS_BUCKET`), quarantine-first three-step uploads, structural magic/dimension validation, `standard_only` tier enforcement, fail-closed `fail_closed_unconfigured` screening outside local dev, gated `GET/HEAD /api/media/:assetId`, Owner-only private downloads & bounded `/reconcile`, and opt-in frontend rendering (`VITE_ENABLE_MEDIA_API="false"` by default).
2. **Core API Endpoints**:
   - `GET /api/health`, `GET /api/ready` (D1 `SELECT 1` probe), and `GET /api/version` (`B01–B03`)
   - `POST /api/enquiries` & `POST /api/contact` + Admin Lead Triage APIs (`B04` — verified locally; production activation gated on Gate 1 compliance & Founder authorization)
   - `GET /api/pricing*`, `/api/articles*`, `/api/case-studies*` + Admin CMS/Pricing/Audit APIs (`B05` — verified locally with synthetic tests; `14/14` pricing rows remain unpublished `Custom Pricing`)
   - `GET/HEAD /api/media/:assetId` + `/api/admin/media*` (`B06` — verified locally in Miniflare D1/R2 and Playwright E2E; `0` media rows seeded by default)
3. **Frontend Staging & Production Deployment Gate**:
   - Turnstile widget slot, inline Privacy Notice, separate consent checkboxes, idempotency key retention, confirmed receipt UI, and opt-in CMS/pricing context are wired cleanly behind `VITE_ENABLE_*` flags (`"false"` default).
   - Connect remote staging D1 (`suvra-d1-staging`) and enable preview flags only after Gate 1 legal sign-off and passing `GET /api/pricing` confidentiality checks (`0` unpublished draft leaks).
   - **Production Cutover Gate**: Purchase official custom domain, delegate DNS to Cloudflare, configure custom API route & TLS Full (Strict), pair SPA with pre-B10 prerendering/`HTMLRewriter` + dynamic XML sitemap, flip `ALLOW_INDEXING="true"` + custom `SITE_URL`, submit `sitemap.xml` to Search Console, and run external `lighthouse` + `@axe-core/cli`.

---

## Milestone 2 — Visual Zero Trust Admin Console UI (`B08 Implemented Locally`)

**Goal**: Provide a separate, isolated visual Zero Trust Admin workspace consuming the B01–B08 APIs.

1. Isolated Admin Console (`/apps/admin/` building to `/dist-admin/` with strict `noindex, nofollow`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`) completed and verified against local D1/R2 (`B08`).
2. Complete authenticated Admin Console UI modules wired to live Worker endpoints:
   - **Operations Overview** (`GET /api/admin/overview` live SQL aggregates with Editor slice redaction)
   - **Enquiries Inbox** (search `q`, `sourceChannel` filters, optimistic `409` conflict recovery, safe `mailto:`/WhatsApp, Owner-only CSV export)
   - **INR Pricing & Revision Manager** (`owner`-only approve/publish toggle `pricingStatus = 'approved'` + `isPublished = true`, all `14` services in `INR ₹`)
   - **CMS Editorial & Case Study Authorization Manager** (draft preview, `client_authorizations` gate, auto-unpublish on revocation)
   - **R2 Media Upload & Governance Manager** (3-step SHA-256 quarantine upload, Owner-only private downloads, dry-run/committed quota reconciliation)
   - **AI Assistant Operations & Knowledge Base** (kill-switch, `<= 500` req / `<= 8,000` Neurons/day counters, EN/HI/Hinglish knowledge CRUD/publish)
   - **Audit Log Viewer & Security Posture** (`GET /api/admin/audit-logs`, `GET /api/admin/security/context`)
3. Remote Cloudflare Zero Trust Access policy (`admin.<domain>` and `/api/admin/*`, `<= 50` free seats) and production hosting remain deferred to remote cutover.

---

## Milestone 3 — Guardrailed Workers AI Assistant (`B07 Implemented Locally — VITE_ENABLE_ASSISTANT_AI="false" Default`)

**Goal**: Activate `POST /api/chat` strictly within Cloudflare Workers AI's `10,000` Neurons/day free allowance (`500` requests/day & `8,000` Neurons/day ceilings).

1. Grounded multilingual `POST /api/chat` (`B07`) implemented with FAQ-first interception, prompt-injection deflection, `4`-turn context cap, `max_tokens <= 450`, IP/session rate limiting, and atomic D1 `assistant_usage_logs` / `assistant_budget_reservations`.
2. Admin Assistant Kill-Switch & Daily Budget Monitor UI (`AiAssistantPage` + `AiKnowledgePage`) integrated cleanly in `/apps/admin/`.
3. Remote Workers AI activation (`ENABLE_ASSISTANT_AI="true"`, `ASSISTANT_PROVIDER_MODE="workers_ai"`, `VITE_ENABLE_ASSISTANT_AI="true"`) remains disabled until remote cloud cutover and staging Neuron verification.

---

## Milestone 4 — Remote R2 Provisioning, External Malware Screening & OCI Automated Backups

**Goal**: Cut over verified B05/B06 CMS & R2 pipelines to remote cloud storage with external AV screening and resilient encrypted off-site backups.

1. Provision remote Cloudflare R2 buckets (`suvra-public-media` & `suvra-private-attachments` on `standard_only` tier), connect external malware screening before setting `MEDIA_SCREENING_MODE="external_webhook"`, and set `MEDIA_SIGNING_SECRET`.
2. Configure `ai_knowledge_entries` + optional `HTMLRewriter` / SSG meta injection for non-JS social crawlers.
3. **Phase B09 (Completed Locally — Remote Cutover Disabled by Default)**: Implemented isolated zero-dependency backup/DR engine (`tools/backup/`) with WAL-safe D1 `22`-table snapshots (`0000`–`0005`), Miniflare/S3 R2 scoped backups (`public_cms` & `private_attachments`), `AES-256-GCM` chunked encryption + `HMAC-SHA256` manifests, OCI S3-compatible destination adapter (`suvra-encrypted-backups`, `10 GB` internal safety ceiling vs `20 GB` OCI Always Free allowance, `25k` req/mo), `14` daily / `4` weekly UTC+IST retention (`dry-run` default), and 12-step safe isolated restore + Post-Restore Security Reconciliation (`BACKUP_REMOTE_ENABLED="false"`).
4. *(Future Optional)* Provision OCI `VM.Standard.A1.Flex` behind `cloudflared` Tunnel only when real heavy async workloads justify compute hosting.
