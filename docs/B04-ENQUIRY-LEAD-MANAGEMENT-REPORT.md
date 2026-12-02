# Phase B04 Implementation Report — Secure Customer Enquiries, Lead Management & Frontend-Backend Integration

**Company**: Suvra Technologies  
**Package**: `workers/suvra-api/` (`APP_VERSION: 0.4.0-b04`) + Frontend Integration (`src/services/apiClient.ts`, `src/components/forms/MultiStepEnquiryForm.tsx`)  
**Phase**: `B04 — Secure Customer Enquiries, Lead Management & Frontend-Backend Integration`  
**Status**: **Completed & Verified Locally** (Miniflare D1 Tests + Local Wrangler D1 Migrations/Seed + Live Worker Smoke Suite + Isolated Playwright B04 E2E + 58-Route Frontend Preview Regression Audit)  
**Verified Baseline Preceding B04**: B03 Commit `53b7ce10fbf79ede961ac06d6ddc1f9f2b5b7915` (`feat(database): implement D1 persistence, Drizzle migrations and database security`)  
**Git Sync Status**: Completed in workspace `/app/applet`; awaiting manual repository commit/push to GitHub (`SUVRATECHPVTLTD/suvra-technologies`).  
**Scope Boundary**: Strict **local development and synthetic testing only** — zero remote Cloudflare/OCI provisioning, zero live email/WhatsApp dispatch, zero AI chat backend activation (`ENABLE_ASSISTANT_AI="false"`), zero published pricing rows (`14/14` INR `pricing_configs` remain `unpublished` / `is_published = 0`), and intake flags remain disabled by default (`ENABLE_ENQUIRY_INTAKE="false"`, `VITE_ENABLE_ENQUIRY_API="false"`).

---

## 1. Executive Summary

Phase B04 delivers the end-to-end **secure customer enquiry intake, atomic Cloudflare D1 persistence, idempotent concurrency fencing, notification outbox architecture, Zero Trust admin lead triage APIs, bounded retention cleanup, and opt-in frontend integration** across `/start-a-project` and `/contact` — while keeping default preview behavior, Phase 4 frozen visual design, and all corporate compliance boundaries strictly intact.

---

## 2. Backend & Schema Engineering Deliverables

### 2.1 Runtime Configuration & Production Safety Gates
- **`workers/suvra-api/src/config/env.ts` & `workers/suvra-api/src/types/api.ts`**:
  - Updated `APP_VERSION` to `"0.4.0-b04"`.
  - Added validated runtime controls: `ENABLE_ENQUIRY_INTAKE` (default `"false"`), `ENQUIRY_PROCESSING_BASIS` (`'consent' | 'pre_contractual_request'`, default `'consent'`), `ALLOWED_PRIVACY_NOTICE_VERSIONS`, and `ENQUIRY_RETENTION_DAYS` (`1..3650`).
  - Enforced strict production/staging fail-closed rules:
    - Prohibits `ENABLE_ENQUIRY_INTAKE="true"` outside `APP_ENV="local"` unless `ENFORCE_TURNSTILE="true"`, `ENFORCE_ZERO_TRUST="true"`, non-empty `ALLOWED_PRIVACY_NOTICE_VERSIONS`, and explicit `ENQUIRY_RETENTION_DAYS` are all configured.
    - Prohibits any `draft` or `local-test` privacy notice version tags outside `APP_ENV="local"`.
    - Keeps `ENABLE_ASSISTANT_AI="true"`, `DEV_AUTH_BYPASS="true"`, and `ENABLE_DEV_TURNSTILE_BYPASS="true"` rejected outside local development.
- **`workers/suvra-api/wrangler.jsonc` & `workers/suvra-api/worker-configuration.d.ts`**:
  - Regenerated typed bindings via `bun run --cwd workers/suvra-api cf-typegen`.
  - Default `local`, `staging`, and `production` environments all keep `ENABLE_ENQUIRY_INTAKE="false"`, and `staging`/`production` maintain `"d1_databases": []`.

### 2.2 D1 Schema Evolution (`0001_true_kulan_gath.sql`)
- Restored/verified sequential Drizzle migrations:
  - `workers/suvra-api/migrations/0000_friendly_excalibur.sql` (`7` baseline B03 tables + `14` indexes).
  - `workers/suvra-api/migrations/0001_true_kulan_gath.sql` (non-destructive table rebuilds + new `enquiry_notifications` outbox table):
    - **`enquiries`**: Added `processing_consent` (`INTEGER`, `CHECK IN (0, 1)`), `version` (`INTEGER >= 1` for optimistic concurrency), and updated `chk_enquiries_services_json` so `contact_page` / `contact_quick` allow `>= 0` services while `start_project` enforces `>= 1`.
    - **`idempotency_keys`**: Added `reservation_token` (`16..64` chars when non-null) for fencing ownership across concurrent/stale writes.
    - **`audit_logs`**: Expanded `chk_audit_logs_event_type` and `chk_audit_logs_target_category` for `ENQUIRY_CREATED`, `ENQUIRY_DUPLICATE_REPLAYED`, `ENQUIRY_ACCESSED`, `ENQUIRY_STATUS_UPDATED`, `ENQUIRY_NOTIFICATION_FAILED`, `ENQUIRY_RETENTION_CLEANUP`, and `enquiry_notification`.
    - **`enquiry_notifications`**: New durable outbox table (`id`, `enquiry_id` FK `ON DELETE CASCADE`, `channel`, `status`, `attempt_count`, `max_attempts`, `next_retry_at`, `provider_ref`, `last_error_code`, unique `dedupe_key`) indexed on `(status, next_retry_at)` and `enquiry_id`.

### 2.3 Canonical Validation, Reference Generation & Atomic D1 Transaction Service
- **`workers/suvra-api/src/lib/enquiries/validation.ts`**:
  - Strict Zod schema (`CanonicalEnquiryPayloadSchema.strict()`) rejecting unknown/administrative fields (`status`, `lawfulBasis`, `internalNotes`, `version`, `ipHash`, `legalHold`).
  - Validates international contacts (`+` / international phone formats `7–20` digits, Unicode names, lowercased trimmed emails `<= 160` chars), normalizes blank optionals to `null`, enforces verified service slugs (`VERIFIED_SERVICE_SLUGS`, deduplicated), requires `enquiryNoticeAcknowledged === true`, validates `privacyNoticeVersion` against `ALLOWED_PRIVACY_NOTICE_VERSIONS`, and enforces explicit `processingConsent === true` when `ENQUIRY_PROCESSING_BASIS="consent"`.
  - `generateEnquiryReferenceCode()`: Cryptographic Crockford Base32 identifier (`SUV-<UTC_YEAR>-<10_CHARS>`, 50 bits CSPRNG entropy; strictly a non-secret tracking code, never an authorization token).
- **`workers/suvra-api/src/db/repositories/enquiryTransactionService.ts` (`D1EnquiryTransactionService`)**:
  - Computes durable customer-isolated scope hash `sub:<sha256(email|IP_HASH_SALT)[:48]>` so one customer's `Idempotency-Key` can never replay another customer's record while surviving midnight rollovers and client IP rotation.
  - Step 1: Atomic `db.batch` reservation (`INSERT ... ON CONFLICT DO UPDATE WHERE expires_at <= now OR status = 'failed'`, plus `SELECT`) with unique `reservationToken`.
  - Step 2: Verifies Turnstile **after** completed replay detection so legitimate idempotent retries never re-consume single-use Turnstile tokens. Releases failed reservations cleanly for safe client retries.
  - Step 3–4: Executes fenced atomic 4-statement `d1.batch` (`INSERT INTO enquiries ... FROM idempotency_keys WHERE reservation_token = ?`, guarded `UPDATE idempotency_keys SET status = 'completed' WHERE EXISTS (SELECT 1 FROM enquiries ...)`, `INSERT INTO enquiry_notifications`, and PII-safe `INSERT INTO audit_logs`), automatically retrying `UNIQUE(reference_code)` collisions up to 3 attempts and failing closed (`409 CONFLICT`) if ownership fencing fails.
  - Step 5: Post-commit notification dispatch runs outside the intake transaction so downstream notification failures mark `pending -> failed` with retry backoff and `ENQUIRY_NOTIFICATION_FAILED` audit logging **without** rolling back or failing the `201 Created` customer submission.

### 2.4 Non-Blocking Notification Outbox & Retention Cleanup
- **`workers/suvra-api/src/lib/notifications/enquiryNotifier.ts`**:
  - Implements `NoopLocalTestNotificationAdapter` for local/synthetic testing, explicitly recording `status = 'skipped'` (`noop-local-test:<ref>`) and never sending external emails/WhatsApp alerts or fabricating `'sent'`.
  - Guards against duplicate sends when job status is `'sent'` or `'skipped'` and enforces `attemptCount < maxAttempts` (`maxAttempts = 3`) with exponential retry timestamps on adapter errors.
- **`workers/suvra-api/src/db/repositories/retention.ts`**:
  - Updated `runBoundedRetentionCleanup()` to support `dryRun` and bounded batch purging across `enquiry_notifications`, `enquiries`, `idempotency_keys`, and `audit_logs` while strictly preserving rows under `legal_hold = 1` (and recording `ENQUIRY_RETENTION_CLEANUP` audit logs).

### 2.5 Public Intake & Zero Trust Admin Lead APIs
- **`workers/suvra-api/src/routes/enquiries.ts`**:
  - `POST /api/enquiries` and `POST /api/contact`: protected by explicit route CORS (`createCorsMiddleware`), rate limiting (`5` requests / 15m per IP under `RATE_LIMIT_POLICIES.enquiry`), `ENABLE_ENQUIRY_INTAKE` runtime gate (`503` when disabled), required `Idempotency-Key` header (`400` if missing/invalid), bounded secure JSON parsing (`parseSecureJsonBody`, `maxDepth: 6`, `maxKeys: 32`, `64 KiB` limit), and `Cache-Control: no-store`.
  - Returns canonical `{ success: true, data: { mode: "submitted", referenceCode, status: "new", timestampIso, notice } }` (`201 Created`), setting `X-Idempotency-Replayed: true` on safe replays. Unsupported HTTP methods return `405` with explicit `Allow: POST, OPTIONS`.
- **`workers/suvra-api/src/routes/adminEnquiries.ts`**:
  - `GET /api/admin/enquiries` (`enquiries:read`): Zero Trust JWT + RBAC (`owner` / `editor`), bounded pagination (`limit` `1..50`, `offset` `0..100000`), optional `status` filter, and minimal list projection omitting `projectDescription`, `internalNotes`, `phone`, and `ipHash`.
  - `GET /api/admin/enquiries/:id` (`enquiries:read`): Strict enquiry ID validation (`^[a-zA-Z0-9-]{8,64}$`), full admin record retrieval (`404` if missing), and `ENQUIRY_ACCESSED` audit recording.
  - `PATCH /api/admin/enquiries/:id/status` (`enquiries:triage`): Strict `.strict()` Zod payload (`status`, integer `expectedVersion`, optional sanitized `internalNotes`), transition state machine enforcement (`ENQUIRY_STATUS_TRANSITIONS`), optimistic concurrency locking (`WHERE id = ? AND version = ?`, `409 CONFLICT` on stale version), and `ENQUIRY_STATUS_UPDATED` audit logging without recording `internalNotes` or raw customer PII in audit metadata or logs.
  - `workers/suvra-api/src/middleware/zeroTrustAuth.ts`: Enforces inactive persistent identity blocking against `admin_identities` (`is_active = 0` rejects even when `ADMIN_OWNER_EMAILS`/`ADMIN_EDITOR_EMAILS` contain the email or `sub` changed).

---

## 3. Frontend Integration Deliverables (`src/`)

- **`src/services/apiClient.ts`**:
  - Reads explicit build-time flags `VITE_ENABLE_ENQUIRY_API` (disabled by default) and `VITE_API_BASE_URL`, plus optional `VITE_TURNSTILE_SITE_KEY` and `VITE_PRIVACY_NOTICE_VERSION`.
  - Preserves exact Frontend Preview Mode draft flow when disabled; when explicitly enabled, submits canonical JSON to `POST /api/enquiries` or `POST /api/contact` with `15s` `AbortController` timeout, caller `Idempotency-Key`, strict `WorkerSuccessEnvelope` validation, safe user-facing HTTP status mapping (`400`, `403`, `409`, `413`, `415`, `429` with `Retry-After`, `503`), and explicit `uncertainDelivery` feedback for network outages.
- **`src/components/forms/MultiStepEnquiryForm.tsx` & `src/pages/ResourcesAndContactPages.tsx`**:
  - Supports both guided `/start-a-project` (`entryPoint="start_project"`, `>= 1` verified service slug) and `/contact` (`entryPoint="contact_page"`, allowing empty service list for general enquiries).
  - Generates a per-attempt `Idempotency-Key` via `crypto.randomUUID()` and retains that exact key across retries after uncertain/failed network deliveries until `Start New Enquiry` resets state.
  - Enforces double-submit locking via `submitting` state.
  - When `remoteEnabled` is true, renders the inline **Enquiry Privacy Notice**, links cleanly to `/privacy-policy`, provides explicit processing consent acknowledgement + optional **unchecked-by-default** marketing consent, mounts Turnstile on Step 4 only when `VITE_TURNSTILE_SITE_KEY` is configured, and renders confirmed D1 status + copyable `SUV-YYYY-...` reference code.
  - Stores **zero PII and zero enquiry data** in `localStorage` or `sessionStorage` (`suvra-theme` remains the sole permitted browser key).

---

## 4. Verification Summary (All Executed Locally)

| Check / Suite | Scope | Result |
|---|---|---|
| Worker Typegen & Typecheck | `cf-typegen`, `tsc --noEmit` inside `workers/suvra-api` | **PASS** (`0` errors) |
| Local Wrangler D1 Migrations | `0000_friendly_excalibur.sql` -> `0001_true_kulan_gath.sql` clean reset + repeat run | **PASS** (1st run applied both; 2nd run `No migrations to apply!`) |
| Local Wrangler D1 Seed | `bun run --cwd workers/suvra-api db:seed:local` (double execution) | **PASS** (15 `INSERT OR IGNORE` statements; `14/14` unpublished INR prices; `assistant_config.ai_backend_enabled = 0`) |
| Cloudflare Workers + Miniflare D1 Test Suite (`vitest`) | `api.test.ts` (10), `security-config.test.ts` (6), `b02-security.test.ts` (10), `b03-database.test.ts` (7), `b04-enquiries.test.ts` (5) | **PASS** — **`5/5` files, `38/38` tests passed** in `33.38s` |
| Worker Bundle Dry-Runs (`wrangler deploy --dry-run`) | Default (`local`) and `--env staging` (`"d1_databases": []`, intake disabled) | **PASS** (`Total Upload: 1224.14 KiB / gzip: 215.35 KiB`) |
| Live Local Worker `curl` Smoke Tests (`127.0.0.1:8787`) | `/api/health` (`200`), `/api/ready` (`200`), `/api/version` (`0.4.0-b04`), `/api/admin/enquiries` (`401`), `POST /api/enquiries` (`201`), `POST /api/contact` (`201`) | **PASS** |
| Playwright B04 E2E Integration (`scripts/verify-b04-e2e.mjs`) | Temporary `/tmp/suvra-e2e-dist` (`VITE_ENABLE_ENQUIRY_API=true`) + local Worker: validation, privacy notice/consent, double-click prevention, real D1 persistence (`SUV-2026-YX12M3TH11`), light/dark confirmation, zero storage PII, `/contact` network-abort retry with identical `Idempotency-Key`, `429` UX state, mobile `390x844` layout | **PASS** (`11/11` E2E checks passed, `0` console/page errors) |
| 58-Route Frontend Regression Audit (`scripts/verify-browser.mjs`) | Default preview build (`VITE_ENABLE_ENQUIRY_API` disabled) across all `58` routes & `53` indexable SEO URLs, `15` home sections, megamenus, Suvra AI Assistant guardrails, WhatsApp circular button, photo-free Founder presentation, Footer, Light/Dark themes | **PASS** (`58/58` routes, `0` duplicate titles/empty descriptions, `0` leaked draft prices, `0` broken images) |
| Frontend Build, TypeScript & Isolation Audit | `npm run lint`, `npm run build` (`2135` modules in `3.17s`), `compile_applet`, `lint_applet`, `dist/` confidentiality grep, 4/4 `cmp -s` brand logo parity check | **PASS** (`BUNDLE_ISOLATION_CLEAN`, `BRAND_PARITY_4_OF_4_PASS`) |
| Dependency Security Audit (`bun audit`) | Production & full lockfile audits (root `bun.lock` + `workers/suvra-api/bun.lock`) | **0 production runtime vulnerabilities** (`87` root prod / `4` worker prod packages). Worker dev-only dependencies report `2` upstream CLI/simulator advisories never bundled into Worker or browser runtimes: `esbuild@0.18.20` (`GHSA-67mh-4wv8-2f99`, moderate, via `drizzle-kit > @esbuild-kit/core-utils`) and `ws@8.21.0` (`GHSA-37g9-w4hg-h9qr`, high, via Miniflare/Wrangler local dev). |

---

## 5. Companion Phase B04 Documentation

- `docs/ENQUIRY-API-CONTRACT.md`
- `docs/ENQUIRY-TRANSACTION-AND-IDEMPOTENCY.md`
- `docs/ENQUIRY-PRIVACY-AND-RETENTION-GUIDE.md`
- `docs/LEAD-MANAGEMENT-WORKFLOW.md`
- `docs/B04-BACKEND-IMPLEMENTATION-CHECKPOINT.md`
- Updated system specs: `docs/DATABASE-SCHEMA-REFERENCE.md`, `docs/API-ENDPOINT-INVENTORY.md`, `docs/BACKEND-INTEGRATION-CONTRACT.md`, `docs/BACKEND-IMPLEMENTATION-ROADMAP.md`, `docs/BACKEND-COMPLIANCE-GATES.md`, `docs/BACKEND-LOCAL-DEVELOPMENT-GUIDE.md`, and `README.md`.
