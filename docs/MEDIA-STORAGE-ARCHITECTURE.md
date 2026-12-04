# Media Storage Architecture — Suvra Technologies

**Phase**: `B06 — Cloudflare R2 Media Storage, Secure File Management & CMS Media Integration`  
**Package**: `workers/suvra-api` (`0.6.0-b06`)  
**Status**: `VERIFIED LOCALLY IN MINIFLARE / WRANGLER DEV (REMOTE R2 BUCKETS NOT PROVISIONED)`

---

## 1. Two-Bucket Scope Isolation Model

Suvra Technologies strictly separates public CMS imagery from confidential operational or client-verification documents across two logical Cloudflare R2 buckets bound only in local Wrangler development (`workers/suvra-api/wrangler.jsonc`):

| Binding Name | `bucketScope` | Allowed Categories (`src/db/constants.ts`) | Allowed MIME Types | Default / Hard Size Caps | Public Exposure |
|---|---|---|---|---|---|
| `PUBLIC_MEDIA_BUCKET` | `public_cms` | `cms_article_cover`, `cms_case_study_visual`, `cms_portfolio_asset` | `image/png`, `image/jpeg`, `image/webp` | `MAX_IMAGE_UPLOAD_BYTES` default `5,242,880 B` (`5 MiB`, bounds `1,024..5,242,880 B`) | `GET` / `HEAD /api/media/:assetId` (only when `ENABLE_PUBLIC_MEDIA_DELIVERY="true"`, Owner-approved, linked to a published CMS entry, and authorization verified) |
| `PRIVATE_ATTACHMENTS_BUCKET` | `private_attachments` | `client_authorization_evidence`, `private_client_attachment`, `private_admin_document` | `image/png`, `image/jpeg`, `image/webp`, `application/pdf` | `MAX_PRIVATE_DOC_BYTES` default `10,485,760 B` (`10 MiB`, bounds `1,024..10,485,760 B`) | **Never** publicly exposed (`404 NOT_FOUND` on `/api/media/*`); Owner-only via short-lived HMAC download token |

> **Fail-Closed Non-Local Configuration**: `env.staging` and `env.production` explicitly declare `"r2_buckets": []` and `"d1_databases": []` in `workers/suvra-api/wrangler.jsonc`. Outside `APP_ENV="local"`, `validateRuntimeConfig()` (`src/config/env.ts`) blocks `synthetic_local` malware screening, defaults `MEDIA_SCREENING_MODE` to `"fail_closed_unconfigured"`, requires `MEDIA_SIGNING_SECRET` (`>= 32` chars) + Zero Trust auth whenever media flags are enabled, and forces all activation toggles (`ENABLE_MEDIA_STORAGE`, `ENABLE_PUBLIC_MEDIA_DELIVERY`, `ENABLE_PRIVATE_ATTACHMENTS`) to default `"false"`.

---

## 2. Deterministic Non-Predictable Object Key Layout (`src/lib/storage/r2Binding.ts`)

User-supplied filenames are **never** used directly as R2 keys (preventing path traversal, extension spoofing, and silent object overwrites). Every upload session mints fresh UUIDv4 `assetId` and `uploadId` identifiers:

- **Quarantine Stage Key**:  
  `quarantine/{bucketScope}/{YYYY/MM}/{assetId}/{uploadId}.{ext}`
- **Validated Active Asset Key**:
  - `public_cms`: `public-cms/{category}/{YYYY/MM}/{assetId}.{ext}`
  - `private_attachments`: `private-attachments/{category}/{YYYY/MM}/{assetId}.{ext}`

Sanitized original filenames (`original_filename_sanitized`) are stored solely in D1 metadata and quoted inside `Content-Disposition: attachment; filename="..."` headers for Owner-only private downloads.

---

## 3. Standard-Only Storage Tier & Free-Tier Separation

- **Storage Tier Policy**: Locked to `MEDIA_STORAGE_TIER_POLICY="standard_only"` in `validateRuntimeConfig()` and `CHECK (storage_tier = 'standard')` in D1 `media_assets`. Cloudflare R2 Infrequent Access (minimum storage duration and retrieval charges), Cloudflare Images, Cloudflare Stream, and paid AV SaaS tiers are disallowed.
- **Static Corporate Brand Asset Isolation**: Corporate brand lockups under `/Suvra-Technologies-Brand-Assets/` (immutable) and `/public/brand/` remain static Cloudflare Pages assets rendered via `src/components/ui/BrandMark.tsx` (`0` Worker CPU, `0` R2 operations). The Founder & CEO section remains strictly photo-free typography.

---

## 4. Coordinated Relational Schema (`0003_funny_big_bertha.sql`)

Cloudflare D1 and Cloudflare R2 do not share a single cross-system ACID transaction engine. D1 serves as the authoritative metadata ledger across three new B06 tables (`workers/suvra-api/src/db/schema/`) plus indexed CMS foreign-key links, coordinated via quarantine-first two-phase promotion and bounded reconciliation:

1. **`media_assets`** (`src/db/schema/mediaAssets.ts`): Tracks `bucket_scope`, `category`, `storage_tier = 'standard'`, unique `object_key`, nullable `quarantine_key`, sanitized filename, declared vs. `sniffed_mime_type`, `byte_size`, `sha256`, bounded `width`/`height` (`1..4096`), `lifecycle_status`, `validation_status`, `screening_status`, `client_authorization_id` linkage, `legal_hold`, `retention_until`, optimistic `version`, and approval/withdrawal audit stamps.
2. **`media_upload_sessions`** (`src/db/schema/mediaUploadSessions.ts`): Tracks upload reservations (`initiated | uploaded_quarantine | completed | expired | failed | cancelled`), `declared_max_bytes`, `reserved_quota_bytes`, `actual_byte_size`, `actual_sha256`, `token_nonce`, and UTC `expires_at`.
3. **`storage_usage_counters`** (`src/db/schema/storageUsageCounters.ts`): Maintains per-scope rows (`public_cms`, `private_attachments`) storing `active_bytes`, `reserved_bytes`, `active_object_count`, `pending_session_count`, and `last_reconciled_at`.
4. **CMS Revision Foreign Keys & Extended Audit Trail**: Adds nullable indexed `media_asset_id` columns on `cms_article_revisions` and `cms_case_study_revisions`, and rebuilds `audit_logs` (`src/db/schema/auditLogs.ts`) with the `'media'` event category, `MEDIA_*` events, and `'media_asset' | 'media_upload' | 'storage_quota'` targets.
