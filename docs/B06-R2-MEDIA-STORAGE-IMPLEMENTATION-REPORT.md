# B06 Cloudflare R2 Media Storage, File Security & CMS Integration Report — Suvra Technologies

**Phase**: `B06 — Cloudflare R2 Media Storage, Secure File Management & CMS Media Integration`  
**Status**: `COMPLETED (VERIFIED LOCALLY IN MINIFLARE D1 + R2 & HEADLESS CHROMIUM; REMOTE PROVISIONING & PUBLIC ACTIVATION FLAGS DISABLED BY DEFAULT)`  
**Verified Baseline Commit**: `d4b7c6262ccffd88e25e18d59b95297863ea65f9` (`feat(cms): implement versioned content, secure pricing and approval publication workflows`)  
**Worker Package**: `workers/suvra-api` (`0.6.0-b06`)

---

## 1. Executive Summary

Phase B06 delivers a local, end-to-end **Cloudflare R2** object storage and secure file-management foundation for **Suvra Technologies** using Hono, TypeScript, Drizzle ORM, Cloudflare D1, Zod, and existing Zero Trust Owner/Editor RBAC:

- **Two-Bucket Scope Isolation**: `PUBLIC_MEDIA_BUCKET` (`public_cms`, `PNG/JPEG/WebP` up to `5 MiB` default/max) and `PRIVATE_ATTACHMENTS_BUCKET` (`private_attachments`, `PNG/JPEG/WebP/PDF` up to `10 MiB` default/max) bound locally in `workers/suvra-api/wrangler.jsonc`, with `staging` and `production` locked to empty `"r2_buckets": []` / `"d1_databases": []`.
- **Standard-Only Tier & Free-Tier Economics**: Storage tier constrained to `MEDIA_STORAGE_TIER_POLICY="standard_only"` and D1 `CHECK (storage_tier = 'standard')` (zero Infrequent Access retrieval charges, zero Cloudflare Images, zero paid AV SaaS), paired with atomic D1 quota counters (`1 GiB` / `2 GiB` default caps, `3 GiB` combined vs. `10 GB` free allowance) and static Pages brand assets.
- **Quarantine-First Validation & Security**: Signed short-lived HMAC upload tokens (`X-Upload-Token`, default `120s`), compression-bomb rejection (`Content-Encoding`), bounded stream size enforcement, SHA-256 verification, PNG/JPEG/WebP/PDF magic-byte + header inspection (`<= 4096x4096`, `<= 16,777,216` px), polyglot/SVG/active-PDF blocking, local synthetic malware screening (`APP_ENV="local"` only), and fail-closed `fail_closed_unconfigured` default outside local dev.
- **Controlled Access & Lifecycle**: Gated `GET/HEAD /api/media/:assetId` (`Cross-Origin-Resource-Policy: cross-origin` exclusively on verified public image streams; `same-site` on JSON/error/private routes), Owner-only `60s` private download tokens (`X-Download-Token`), legal-hold/published-link deletion guards (`400 VALIDATION_ERROR`), bounded R2+D1 reconciliation (`LIMIT 50` default), and opt-in React frontend rendering (`VITE_ENABLE_MEDIA_API`).

All activation gates (`ENABLE_MEDIA_STORAGE`, `ENABLE_PUBLIC_MEDIA_DELIVERY`, `ENABLE_PRIVATE_ATTACHMENTS`, `VITE_ENABLE_MEDIA_API`, alongside all B04–B05 & AI flags) remain defaulted to `"false"`.

---

## 2. Database & Migration Summary (`0003_funny_big_bertha.sql`)

Local D1 expanded cleanly from `14` tables (B05) to **`17` normalized tables**:
- **`media_assets`** (`src/db/schema/mediaAssets.ts`): Tracks non-predictable object keys, bucket scope, category, `standard` storage tier constraint, sniffed MIME (`image/png | image/jpeg | image/webp | application/pdf`), SHA-256, bounded `width`/`height`, validation & screening statuses, client authorization link, `legal_hold`, optimistic `version`, and approval/withdrawal audit stamps (`chk_media_assets_approved_integrity`).
- **`media_upload_sessions`** (`src/db/schema/mediaUploadSessions.ts`): Tracks quarantine session reservations, token nonces, declared vs. actual sizes, expiration, and failure codes.
- **`storage_usage_counters`** (`src/db/schema/storageUsageCounters.ts`): Atomic per-bucket active/reserved bytes and object/session counters (`public_cms`, `private_attachments`).
- **`audit_logs`** (`src/db/schema/auditLogs.ts`): Rebuilt non-destructively to add `'media'` event category, `MEDIA_*` audit events, and `'media_asset' | 'media_upload' | 'storage_quota'` target categories.
- **CMS Revision Foreign Keys**: Added indexed nullable `media_asset_id` columns (`ON DELETE SET NULL`) on `cms_article_revisions` and `cms_case_study_revisions`.

---

## 3. Architectural File Inventory

- **Backend**: `workers/suvra-api/wrangler.jsonc`, `src/config/env.ts`, `src/types/api.ts`, `src/db/constants.ts`, `src/db/types.ts`, `src/db/schema/{mediaAssets,mediaUploadSessions,storageUsageCounters,auditLogs,cmsArticleRevisions,cmsCaseStudyRevisions,index}.ts`, `migrations/0003_funny_big_bertha.sql`, `src/db/repositories/{mediaRepository,storageQuotaRepository,cmsArticlesRepository,cmsCaseStudiesRepository}.ts`, `src/lib/auth/rbac.ts`, `src/lib/storage/r2Binding.ts`, `src/lib/media/{tokens,fileValidation,screening,uploadService,cmsMediaBinding,reconciliationService}.ts`, `src/lib/cms/publicationService.ts`, `src/routes/{publicMedia,adminMedia,publicCms,adminArticles,adminCaseStudies,routes}.ts`, `src/app.ts`.
- **Frontend (Opt-In)**: `src/types/cms.ts`, `src/services/apiClient.ts`, `src/components/ui/VerifiedCmsMedia.tsx`, `src/components/cards/DomainCards.tsx`, `src/pages/ProductsAndWorkPages.tsx`, `src/pages/ResourcesAndContactPages.tsx`, `.env.example`, `.github/workflows/ci.yml`.
- **Verification & Specs**: `workers/suvra-api/tests/{b06-storage,b06-validation-quarantine,b06-auth-download,b06-cms-lifecycle}.test.ts`, `scripts/verify-b06-e2e.mjs`, `docs/{MEDIA-STORAGE-ARCHITECTURE,MEDIA-UPLOAD-AND-DOWNLOAD-API-CONTRACT,MEDIA-SECURITY-AND-FILE-VALIDATION,MEDIA-LIFECYCLE-AND-RECONCILIATION,R2-STORAGE-COST-CONTROL,CLIENT-MEDIA-AUTHORIZATION-AND-WITHDRAWAL,CMS-MEDIA-INTEGRATION-GUIDE}.md`.

---

## 4. Verification Results & Limitations

### Observed Local Verification Results (`2026-12-04`)
- **Frontend Build, Typecheck & Audits**: `bun run lint` (`0` errors), `bun run build` (`dist/` built cleanly), `.github/workflows/ci.yml` JS confidentiality grep (`0` leaks), and `bun audit --prod --audit-level=moderate` (`0` advisories).
- **Worker Typegen, Typecheck, Audits & Dry-Runs**: `cf-typegen`, `typecheck` (`0` errors), `bun --cwd=workers/suvra-api audit --prod --audit-level=moderate`, and `wrangler deploy --dry-run` across default, `staging`, and `production` (`"d1_databases": []`, `"r2_buckets": []`, `"fail_closed_unconfigured"`).
- **Worker Automated Suite (`vitest-pool-workers` + Miniflare D1/R2)**: `12 / 12` test files passed (`68 / 68` tests passed across B01–B06, including `20` B06 media security, quarantine, download token, reconciliation & CMS lifecycle tests).
- **Headless Chromium E2E & Route Regression Suites**:
  - `bun scripts/verify-b06-e2e.mjs`: **`7 / 7` PASS** (disabled static mode, disabled `503`, `1200x675` R2 PNG rendering, immediate withdrawal `404`, Owner private PDF SHA-256 round-trip, deletion + `/reconcile` returning counters to `0`, and bundle/storage isolation).
  - `bun scripts/verify-b05-e2e.mjs`: **`9 / 9` PASS** (baseline unpublished pricing, draft isolation, article/case-study publish + withdrawal, error states, mobile & theme toggles).
  - `bun scripts/verify-b04-e2e.mjs` (isolated local preview `:4175` + Worker `:8789`): **`11 / 11` PASS** (validation, privacy notice, double-submit guard, D1 persistence, idempotent retry, 429 UI, mobile & storage isolation).
  - `bun scripts/verify-browser.mjs`: **`58 / 58` routes PASS** (`0` broken images, `53` unique SEO metadata titles/descriptions + XML URLs, dark mode & reduced motion verified).
- **Local D1 Baseline Hygiene**: `17` tables, `14/14` unpublished NULL INR pricing rows, `4` published articles, `4` published concept case studies, `0` enquiries, `0` client authorizations, `0` media assets/sessions, `0` residual quota bytes, `ai_backend_enabled = 0`, zero `.dev.vars` or temp dist directories remaining.

### Honest B06 Limitations
1. Outside `APP_ENV="local"`, `MEDIA_SCREENING_MODE` defaults to `"fail_closed_unconfigured"` until a verified external scanner is wired before cloud activation.
2. Structural magic-byte, header, active-PDF, polyglot, and dimension checks run cleanly natively; full raster pixel decoding/re-encoding and EXIF metadata stripping are not performed locally yet.
3. Cloudflare D1 and R2 do not share a single cross-engine transaction; B06 pairs guarded `db.batch()` updates with quarantine-first promotion and Owner-only bounded `POST /api/admin/media/reconcile`.
4. Public media responses emit `Cache-Control: no-store` so withdrawals and authorization revocations take effect immediately; remote custom-domain edge purge rules and visual Admin Media UI belong to B08+.
