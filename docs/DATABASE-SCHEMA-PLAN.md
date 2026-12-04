# Database Schema Plan — Cloudflare D1 & Drizzle ORM

**Target Engine**: Cloudflare D1 (Distributed SQLite) + Drizzle ORM (`drizzle-orm/sqlite-core`)  
**Scope**: Normalized schema strictly sized for verified Phase 1–2 requirements (no speculative unused tables or fake testimonial/partner schemas).

---

## 1. Entity Overview & Phase Mapping

| Table | Phase | Purpose | PII / Confidentiality Level |
|---|---|---|---|
| `enquiries` | Phase 1 (`B03/B04 Implemented`) | Customer enquiries with consent version, lawful basis, legal hold & retention metadata | **High PII** (name, email, phone, project details) |
| `enquiry_notifications` | Phase 1 (`B04 Implemented`) | Atomic transactional founder notification outbox & retry state | Low (delivery state + channel ref; zero message PII) |
| `pricing_configs` | Phase 1 (`B03/B05 Implemented`) | Commercial INR service pricing, live-snapshot pointer & SQLite publication gate | **Commercial Confidential** until approved & published |
| `pricing_revisions` | Phase 2 (`B05 Implemented`) | Immutable revision history, review/approval stamps & SHA-256 content hashes | **Commercial Confidential** |
| `admin_identities` | Phase 1 (`B03 Implemented`) | Persistent Cloudflare Access RBAC directory (`owner` / `editor`) | Low (verified corporate identity & role) |
| `idempotency_keys` | Phase 1 (`B03/B04 Implemented`) | Atomic fenced `db.batch()` request deduplication & response replay cache | Low (route operation + request SHA-256 fingerprint) |
| `assistant_config` | Phase 1 (`B03 Implemented`) | Singleton (`id = 'default'`) kill-switch (`ai_backend_enabled = 0`), budgets & copy | Low (internal config) |
| `assistant_usage_logs` | Phase 1 (`B03 Implemented`) | Daily atomic request/Neuron counters (`YYYY-MM-DD` bucket) | Zero PII (aggregate counts only) |
| `audit_logs` | Phase 1 (`B03–B06 Implemented`) | Application-level append-only security/auth/commercial/CMS/media trail (email masked, redacted meta) | Low (masked email + action ID) |
| `cms_articles` & `cms_article_revisions` | Phase 2 (`B05/B06 Implemented`) | Versioned technical blog articles, structured JSON sections, `media_asset_id` FK & approval/publish snapshots | Public editorial once published |
| `cms_case_studies`, `cms_case_study_revisions` & `client_authorizations` | Phase 2 (`B05/B06 Implemented`) | Versioned concept blueprints & client-authorized projects with `media_asset_id` FK & explicit expiry/revocation gates | Low (`internal_evidence_ref` Owner-restricted) |
| `media_assets`, `media_upload_sessions`, `storage_usage_counters` | Phase 2 (`B06 Implemented Locally`, R2) | Two-bucket R2 metadata, quarantine upload session reservations, atomic quota counters & audit workflow | Public `public_cms` visuals / Restricted `private_attachments` |
| `ai_knowledge_entries` | Phase 2 (`B07+ Deferred`, AI) | Curated grounded FAQ snippets for Workers AI | Public knowledge |

> **Canonical Schema Reference**: See [`docs/DATABASE-SCHEMA-REFERENCE.md`](./DATABASE-SCHEMA-REFERENCE.md) for the exact `17`-table B06 Drizzle DDL (`0000`–`0003_funny_big_bertha.sql`), SQLite `CHECK` constraints, indexes, and verified query plans, and [`docs/DATABASE-MIGRATION-GUIDE.md`](./DATABASE-MIGRATION-GUIDE.md) for local `wrangler d1` workflows.
> **Design Decision**: `founder_profile` is **omitted as a standalone DB table** unless leadership later opts into CMS editing; even then, `optional_media_enabled` must remain `0` (`false`) per the permanent photo-free Founder & Leadership freeze. `services`, `industries`, and `locations` remain static TypeScript modules (`src/data/*`) in Phase 1–B05 to conserve D1 reads (`5M/day` free limit).

---

## 2. Drizzle Schema Specification (`SQLite / D1`)

### 2.1 `enquiries`
- **Columns**:
  - `id`: `TEXT PRIMARY KEY` (UUID v4)
  - `reference_code`: `TEXT NOT NULL UNIQUE` (e.g., `SUV-2026-8F3K2`)
  - `source_channel`: `TEXT NOT NULL DEFAULT 'start_project'` (`'start_project' | 'contact_page' | 'contact_quick'`)
  - `full_name`: `TEXT NOT NULL`
  - `email`: `TEXT NOT NULL`
  - `phone`: `TEXT` (nullable)
  - `company_name`: `TEXT` (nullable)
  - `services_json`: `TEXT NOT NULL` (JSON string array of selected service IDs/names)
  - `project_description`: `TEXT` (nullable)
  - `budget_range`: `TEXT NOT NULL` (INR range label)
  - `timeline`: `TEXT NOT NULL`
  - `consent_accepted`: `INTEGER NOT NULL DEFAULT 1` (`1` = true)
  - `status`: `TEXT NOT NULL DEFAULT 'new'` (`'new' | 'reviewing' | 'contacted' | 'archived'`)
  - `internal_notes`: `TEXT` (admin-only notes)
  - `ip_hash`: `TEXT` (one-way SHA-256 daily-salted hash for anti-spam correlation; **raw client IP is never stored long-term**)
  - `notification_sent`: `INTEGER NOT NULL DEFAULT 0`
  - `created_at`: `TEXT NOT NULL` (ISO-8601 UTC)
  - `updated_at`: `TEXT NOT NULL` (ISO-8601 UTC)
- **Indexes**:
  - `idx_enquiries_status_created ON enquiries(status, created_at DESC)`
  - `idx_enquiries_email ON enquiries(email)`
- **Retention**: Review and purge archived spam/stale enquiries every `12–24 months` per finalized Privacy Policy.

### 2.2 `pricing_configs`
- **Columns**:
  - `service_id`: `TEXT PRIMARY KEY` (matches `SERVICE_SLUGS`, e.g., `'website-development'`)
  - `pricing_type`: `TEXT NOT NULL` (`'starting_price' | 'fixed_project' | 'monthly_retainer' | 'annual_maintenance' | 'custom_quotation' | 'unpublished'`)
  - `starting_price`: `INTEGER` (nullable; whole rupees INR)
  - `currency`: `TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR')`
  - `billing_interval`: `TEXT NOT NULL DEFAULT 'one_time'` (`'one_time' | 'monthly' | 'annual' | 'custom'`)
  - `pricing_status`: `TEXT NOT NULL DEFAULT 'unpublished'` (`'unpublished' | 'internal_draft' | 'approved'`)
  - `estimated_duration`: `TEXT` (nullable)
  - `included_deliverables_json`: `TEXT NOT NULL` (JSON array of strings)
  - `exclusions_json`: `TEXT NOT NULL` (JSON array of strings)
  - `is_published`: `INTEGER NOT NULL DEFAULT 0` (`0` = false, `1` = true)
  - `updated_by`: `TEXT NOT NULL` (admin email from Zero Trust JWT)
  - `updated_at`: `TEXT NOT NULL`
- **Indexes**:
  - `idx_pricing_public_lookup ON pricing_configs(pricing_status, is_published)`

### 2.3 `assistant_config` (Singleton Row `id = 'default'`)
- **Columns**:
  - `id`: `TEXT PRIMARY KEY DEFAULT 'default'`
  - `enabled`: `INTEGER NOT NULL DEFAULT 1`
  - `ai_backend_enabled`: `INTEGER NOT NULL DEFAULT 0` (kill-switch defaults OFF)
  - `max_input_chars`: `INTEGER NOT NULL DEFAULT 500`
  - `max_output_tokens`: `INTEGER NOT NULL DEFAULT 450`
  - `max_session_ai_requests`: `INTEGER NOT NULL DEFAULT 10`
  - `daily_ai_budget_requests`: `INTEGER NOT NULL DEFAULT 500`
  - `welcome_message`: `TEXT NOT NULL`
  - `fallback_message`: `TEXT NOT NULL`
  - `updated_by`: `TEXT NOT NULL`
  - `updated_at`: `TEXT NOT NULL`

### 2.4 `assistant_usage_logs`
- **Columns**:
  - `day_bucket`: `TEXT PRIMARY KEY` (`YYYY-MM-DD` UTC; aligns with Cloudflare Workers AI 00:00 UTC reset)
  - `ai_request_count`: `INTEGER NOT NULL DEFAULT 0`
  - `faq_intercept_count`: `INTEGER NOT NULL DEFAULT 0`
  - `quota_rejected_count`: `INTEGER NOT NULL DEFAULT 0`
  - `neurons_estimated`: `INTEGER NOT NULL DEFAULT 0`
  - `updated_at`: `TEXT NOT NULL`
- **PII Guard**: Stores **zero** chat transcripts or user prompts; only atomic aggregate daily counters for cost protection.

### 2.5 `audit_logs`
- **Columns**:
  - `id`: `TEXT PRIMARY KEY` (UUID v4)
  - `actor_email`: `TEXT NOT NULL`
  - `actor_role`: `TEXT NOT NULL` (`'owner' | 'editor'`)
  - `action`: `TEXT NOT NULL` (e.g., `'PRICING_PUBLISHED'`, `'ENQUIRY_STATUS_UPDATED'`, `'AI_KILL_SWITCH_TOGGLED'`)
  - `target_table`: `TEXT NOT NULL`
  - `target_id`: `TEXT NOT NULL`
  - `summary_json`: `TEXT` (redacted diff summary; never raw PII)
  - `created_at`: `TEXT NOT NULL`
- **Indexes**:
  - `idx_audit_logs_created ON audit_logs(created_at DESC)`
  - `idx_audit_logs_actor ON audit_logs(actor_email, created_at DESC)`

### 2.6 B05/B06 Implemented CMS & Media Tables + Deferred B07+ Tables
- **Implemented in B05 (`0002_complex_silk_fever.sql`)**: `pricing_revisions`, `cms_articles`, `cms_article_revisions`, `cms_case_studies`, `cms_case_study_revisions`, and `client_authorizations`. See [`docs/DATABASE-SCHEMA-REFERENCE.md`](./DATABASE-SCHEMA-REFERENCE.md) and [`docs/CMS-CONTENT-MANAGEMENT-ARCHITECTURE.md`](./CMS-CONTENT-MANAGEMENT-ARCHITECTURE.md) for canonical definitions, revision hashes, approval timestamps, and immediate revocation semantics.
- **Implemented Locally in B06 (`0003_funny_big_bertha.sql`)**: `media_assets` (`src/db/schema/mediaAssets.ts`), `media_upload_sessions` (`src/db/schema/mediaUploadSessions.ts`), and `storage_usage_counters` (`src/db/schema/storageUsageCounters.ts`), plus `media_asset_id` FKs on CMS revisions and `'media'` events in `audit_logs`. See [`docs/MEDIA-STORAGE-ARCHITECTURE.md`](./MEDIA-STORAGE-ARCHITECTURE.md).
- **`ai_knowledge_entries` (`B07+ Deferred` — Workers AI)**: `id PK`, `topic_key UNIQUE`, `language` (`'en' | 'hi' | 'hinglish'`), `question_patterns_json`, `verified_answer`, `route_href`, `is_active INTEGER DEFAULT 1`, `updated_by`, `updated_at`.

---

## 3. Data Integrity & Backup Rules

- **Migrations**: Versioned sequentially via `drizzle-kit generate` under `/migrations/` and applied to staging D1 before production D1.
- **Zero-Data-Loss Updates**: No destructive `DROP TABLE` migrations in production; archive columns or mark deprecated instead.
- **Automated Daily Export**: Triggered via Cloudflare Worker Cron -> compressed JSON/SQL dump encrypted with AES-GCM/age before upload to OCI Object Storage (`< 10 GB` Always Free vault).
