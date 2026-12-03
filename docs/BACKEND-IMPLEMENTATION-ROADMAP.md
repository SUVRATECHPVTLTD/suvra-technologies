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
2. **Core API Endpoints**:
   - `GET /api/health`, `GET /api/ready` (D1 `SELECT 1` probe), and `GET /api/version` (`B01–B03`)
   - `POST /api/enquiries` & `POST /api/contact` + Admin Lead Triage APIs (`B04` — verified locally; production activation gated on Gate 1 compliance & Founder authorization)
   - `GET /api/pricing*`, `/api/articles*`, `/api/case-studies*` + Admin CMS/Pricing/Audit APIs (`B05` — verified locally with synthetic tests; `14/14` pricing rows remain unpublished `Custom Pricing`)
3. **Frontend Staging & Production Deployment Gate**:
   - Turnstile widget slot, inline Privacy Notice, separate consent checkboxes, idempotency key retention, confirmed receipt UI, and opt-in CMS/pricing context are wired cleanly behind `VITE_ENABLE_*` flags (`"false"` default).
   - Connect remote staging D1 (`suvra-d1-staging`) and enable preview flags only after Gate 1 legal sign-off and passing `GET /api/pricing` confidentiality checks (`0` unpublished draft leaks).
   - **Production Cutover Gate**: Purchase official custom domain, delegate DNS to Cloudflare, configure custom API route & TLS Full (Strict), pair SPA with pre-B10 prerendering/`HTMLRewriter` + dynamic XML sitemap, flip `ALLOW_INDEXING="true"` + custom `SITE_URL`, submit `sitemap.xml` to Search Console, and run external `lighthouse` + `@axe-core/cli`.

---

## Milestone 2 — Visual Zero Trust Admin Console & R2 Media (`B06+ Next Phase`)

**Goal**: Provide a separate visual Zero Trust Admin workspace consuming the B04/B05 APIs plus R2 media uploads and Workers AI controls.

1. Configure **Cloudflare Zero Trust Access** policy protecting `admin.<domain>` and `/api/admin/*` (`<= 50` free seats).
2. Build separate authenticated Admin Console UI modules consuming existing B04/B05 endpoints:
   - **Enquiries Inbox** (status triage & internal notes)
   - **INR Pricing & Revision Manager** (`owner`-only approve/publish toggle `pricingStatus = 'approved'` + `isPublished = true`)
   - **CMS Editorial & Case Study Authorization Manager**
   - **Audit Log Viewer** (`GET /api/admin/audit-logs`)
3. Verify RBAC separation end-to-end across UI and API.

---

## Milestone 3 — Guardrailed Workers AI Assistant (`VITE_ENABLE_ASSISTANT_AI`)

**Goal**: Activate `POST /api/chat` strictly within Cloudflare Workers AI's `10,000` Neurons/day free allowance.

1. Verify currently eligible free-tier text generation model in Cloudflare Workers AI docs and bind `WORKERS_AI_MODEL` server-side.
2. Implement `POST /api/chat` with FAQ-first interception, prompt-injection deflection, `4`-turn context cap, `max_tokens <= 450`, IP/session rate limiting, and atomic D1 `assistant_usage_logs` daily cap (`500` requests/day default).
3. Add Admin Assistant Kill-Switch & Daily Budget Monitor UI (`GET/PATCH /api/admin/assistant`).
4. Load-test `429` exhaustion verifying seamless frontend fallback to local `faqEngine.ts`, then enable `VITE_ENABLE_ASSISTANT_AI="true"`.

---

## Milestone 4 — R2 Media CMS, Case Studies & OCI Automated Off-Site Backups

**Goal**: Add client-authorized media/CMS publishing and resilient encrypted off-site backups.

1. Provision Cloudflare R2 (`suvra-public-media` & `suvra-private-attachments` on Standard tier) + `/api/admin/media/presign` (`<= 5 MB`, safe MIME allowlist).
2. Enable Phase 2 D1 CMS tables (`case_studies` with `client_authorized = 1` gate, `articles`, `ai_knowledge_entries`) and optional `HTMLRewriter` / SSG meta injection for non-JS social crawlers.
3. Configure daily Cloudflare Worker Cron exporting encrypted D1 snapshots to **OCI Object Storage (`10 GB` Always Free)** + monthly restore verification drill.
4. *(Future Optional)* Provision OCI `VM.Standard.A1.Flex` behind `cloudflared` Tunnel only when real heavy async workloads justify compute hosting.
