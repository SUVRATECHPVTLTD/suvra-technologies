# Database Schema Reference — Suvra Technologies (`workers/suvra-api`)

**Engine**: Cloudflare D1 (Distributed SQLite)  
**ORM / Schema Layer**: Drizzle ORM (`drizzle-orm/sqlite-core` `0.45.4`)  
**Migration Baseline**: `0000_friendly_excalibur.sql` + `0001_true_kulan_gath.sql` + `0002_complex_silk_fever.sql` + `0003_funny_big_bertha.sql` + `0004_broad_phil_sheldon.sql` + `0005_fearless_tomas.sql`  
**Phase Status**: **Phase B07 Hardened Locally (`H01`–`H07`)** (`22` tables in Local D1 + Miniflare D1/R2 Test Suite; Remote Cloudflare D1, R2 & Workers AI provisioning remain deferred until founder-authorized cloud cutover).

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
  admin_identities {
    text id PK
    text provider
    text provider_subject
    text issuer
    text verified_email UK
    text role
    integer is_active
    text created_at
    text updated_at
  }

  pricing_configs {
    text service_id PK
    text pricing_type
    integer starting_price
    text currency
    text locale
    text billing_interval
    text pricing_status
    text estimated_duration
    text included_deliverables_json
    text exclusions_json
    integer is_published
    integer version
    text current_draft_revision_id
    text published_revision_id
    text published_snapshot_json
    text published_at
    text published_by_identity_id
    text unpublished_at
    text updated_by_identity_id FK
    text updated_by_actor
    text updated_at
  }

  pricing_revisions {
    text id PK
    text service_id FK
    integer revision_number
    text parent_revision_id
    text pricing_type
    integer starting_price
    text currency
    text locale
    text billing_interval
    text estimated_duration
    text included_deliverables_json
    text exclusions_json
    text review_status
    text change_summary
    text content_hash
    text created_by_identity_id FK
    text approved_by_identity_id FK
    text published_by_identity_id FK
    text created_at
    text updated_at
  }

  cms_articles {
    text id PK
    text slug UK
    text status
    integer version
    text current_revision_id
    text published_revision_id
    text published_at
    text unpublished_at
    text archived_at
    text created_by_identity_id FK
    text updated_by_identity_id FK
    text created_at
    text updated_at
  }

  cms_article_revisions {
    text id PK
    text article_id FK
    integer revision_number
    text title
    text category
    text summary
    text read_time
    text author_attribution
    text sections_json
    text related_slugs_json
    text media_ref
    text media_asset_id FK
    text seo_title
    text seo_description
    text canonical_path
    integer noindex
    text review_status
    text change_summary
    text content_hash
    text created_at
    text updated_at
  }

  cms_case_studies {
    text id PK
    text slug UK
    text status
    text project_classification
    integer is_concept
    integer version
    text current_revision_id
    text published_revision_id
    text published_at
    text unpublished_at
    text archived_at
    text created_by_identity_id FK
    text updated_by_identity_id FK
    text created_at
    text updated_at
  }

  cms_case_study_revisions {
    text id PK
    text case_study_id FK
    integer revision_number
    text title
    text category
    text display_label
    text summary
    text challenge
    text approach
    text implementation_json
    text intended_outcomes_json
    text stack_json
    text media_ref
    text media_asset_id FK
    text client_authorization_id
    text seo_title
    text seo_description
    text canonical_path
    integer noindex
    text review_status
    text change_summary
    text content_hash
    text created_at
    text updated_at
  }

  client_authorizations {
    text id PK
    text case_study_id FK
    text client_reference
    text authorization_scope
    text verification_status
    text verified_by_identity_id FK
    text verified_at
    text expires_at
    text revoked_by_identity_id FK
    text revoked_at
    text revocation_reason
    text internal_evidence_ref
    text created_at
    text updated_at
  }

  assistant_config {
    text id PK
    integer enabled
    integer ai_backend_enabled
    integer max_input_chars
    integer max_output_tokens
    integer max_session_ai_requests
    integer daily_ai_budget_requests
    text welcome_message
    text fallback_message
    text updated_by_identity_id FK
    text updated_by_actor
    text updated_at
  }

  audit_logs {
    text id PK
    text request_id
    text event_category
    text event_type
    text actor_identity_id FK
    text actor_email_masked
    text actor_role
    text target_category
    text target_id
    text outcome
    text reason_code
    text ip_hash_prefix
    text metadata_json
    text created_at
  }

  enquiries {
    text id PK
    text reference_code UK
    text source_channel
    text full_name
    text email
    text phone
    text company_name
    text services_json
    text project_description
    text budget_range
    text timeline
    text lawful_basis
    integer enquiry_notice_acknowledged
    integer processing_consent
    integer marketing_consent
    text privacy_notice_version
    text consent_recorded_at
    text status
    text internal_notes
    text ip_hash
    text notification_status
    integer version
    text retention_until
    text deletion_requested_at
    integer legal_hold
    text created_at
    text updated_at
  }

  enquiry_notifications {
    text id PK
    text enquiry_id FK
    text channel
    text status
    integer attempt_count
    integer max_attempts
    text next_retry_at
    text provider_ref
    text last_error_code
    text dedupe_key UK
    text created_at
    text updated_at
  }

  idempotency_keys {
    text id PK
    text scoped_key UK
    text idempotency_key
    text operation
    text scope_hash
    text request_fingerprint
    text status
    text reservation_token
    integer response_status
    text response_content_type
    text response_ref
    text response_body_json
    text reserved_at
    text completed_at
    text expires_at
  }

  assistant_usage_logs {
    text day_bucket PK
    integer ai_request_count
    integer faq_intercept_count
    integer quota_rejected_count
    integer neurons_estimated
    text updated_at
  }

  media_assets {
    text id PK
    text bucket_scope
    text category
    text storage_tier
    text object_key UK
    text quarantine_key
    text sniffed_mime_type
    integer byte_size
    text sha256
    integer width
    integer height
    text lifecycle_status
    text validation_status
    text screening_status
    text client_authorization_id FK
    integer legal_hold
    integer version
  }

  media_upload_sessions {
    text id PK
    text media_asset_id FK
    text bucket_scope
    text category
    integer declared_max_bytes
    integer reserved_quota_bytes
    integer actual_byte_size
    text upload_status
    text token_nonce
    text expires_at
  }

  storage_usage_counters {
    text bucket_scope PK
    integer active_bytes
    integer reserved_bytes
    integer active_object_count
    integer pending_session_count
    text last_reconciled_at
    text updated_at
  }

  admin_identities ||--o{ pricing_configs : "updated_by_identity_id (SET NULL)"
  admin_identities ||--o{ pricing_revisions : "created/approved/published (SET NULL)"
  pricing_configs ||--o{ pricing_revisions : "service_id (CASCADE)"
  cms_articles ||--o{ cms_article_revisions : "article_id (CASCADE)"
  cms_case_studies ||--o{ cms_case_study_revisions : "case_study_id (CASCADE)"
  cms_case_studies ||--o{ client_authorizations : "case_study_id (CASCADE)"
  admin_identities ||--o{ assistant_config : "updated_by_identity_id (SET NULL)"
  admin_identities ||--o{ audit_logs : "actor_identity_id (SET NULL)"
  enquiries ||--o{ enquiry_notifications : "enquiry_id (CASCADE)"
  media_assets ||--o{ media_upload_sessions : "media_asset_id (CASCADE)"
  client_authorizations ||--o{ media_assets : "client_authorization_id (SET NULL)"
  media_assets ||--o{ cms_article_revisions : "media_asset_id (SET NULL)"
  media_assets ||--o{ cms_case_study_revisions : "media_asset_id (SET NULL)"
```

---

## 2. Table Specifications & Database Constraints

### 2.1 `enquiries` (`src/db/schema/enquiries.ts`)

Stores customer project enquiries with explicit privacy consent metadata, legal hold protection, and retention scheduling. Contains **High PII**; public methods project only `{ referenceCode, status, createdAt }`.

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`): UUIDv4 (`length BETWEEN 8 AND 64`).
  - `reference_code` (`TEXT NOT NULL`, `uidx_enquiries_reference_code`): Safe public lookup token (`SUV-YYYY-XXXXXX`, `length BETWEEN 8 AND 32`).
  - `source_channel` (`TEXT NOT NULL DEFAULT 'start_project'`): `'start_project' | 'contact_page' | 'contact_quick'`.
  - `full_name` (`TEXT NOT NULL`): `length BETWEEN 2 AND 120`.
  - `email` (`TEXT NOT NULL`): Lowercased email (`length BETWEEN 5 AND 160`).
  - `phone` (`TEXT`): Nullable (`length BETWEEN 7 AND 32` when non-null).
  - `company_name` (`TEXT`): Nullable (`length <= 160`).
  - `services_json` (`TEXT NOT NULL`): Valid JSON array (`json_valid = 1 AND json_type = 'array'`); requires `>= 1` entry for `'start_project'` and permits `>= 0` entries for `'contact_page' | 'contact_quick'`.
  - `project_description` (`TEXT`): Nullable (`length BETWEEN 15 AND 4000` when non-null).
  - `budget_range` (`TEXT NOT NULL`): INR range label (`length BETWEEN 2 AND 120`).
  - `timeline` (`TEXT NOT NULL`): `length BETWEEN 2 AND 80`.
  - `lawful_basis` (`TEXT NOT NULL`): Server-determined `'consent' | 'pre_contractual_request' | 'legitimate_interest'`.
  - `enquiry_notice_acknowledged` (`INTEGER NOT NULL`): Boolean `0 | 1`.
  - `processing_consent` (`INTEGER NOT NULL DEFAULT 0`): Boolean `0 | 1` (`chk_enquiries_processing_consent`).
  - `marketing_consent` (`INTEGER NOT NULL DEFAULT 0`): Boolean `0 | 1`.
  - `privacy_notice_version` (`TEXT NOT NULL`): Notice version snapshot (configured via `ALLOWED_PRIVACY_NOTICE_VERSIONS`).
  - `consent_recorded_at` (`TEXT`): Nullable ISO-8601 UTC (`GLOB '????-??-??T??:??:??*Z'`).
  - `status` (`TEXT NOT NULL DEFAULT 'new'`): `'new' | 'reviewing' | 'contacted' | 'archived' | 'spam'`.
  - `internal_notes` (`TEXT`): Admin triage notes (`length <= 4000`).
  - `ip_hash` (`TEXT`): Nullable 64-char salted SHA-256 hex digest (raw IP is never stored).
  - `notification_status` (`TEXT NOT NULL DEFAULT 'pending'`): `'pending' | 'sent' | 'failed' | 'skipped'`.
  - `version` (`INTEGER NOT NULL DEFAULT 1`): Optimistic concurrency control counter (`chk_enquiries_version_pos`: `>= 1`).
  - `retention_until` (`TEXT`): Nullable ISO-8601 UTC timestamp for retention expiry.
  - `deletion_requested_at` (`TEXT`): Nullable ISO-8601 UTC timestamp for user erasure workflow.
  - `legal_hold` (`INTEGER NOT NULL DEFAULT 0`): Boolean `0 | 1`; prevents automated retention purge while `1`.
  - `created_at`, `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC timestamps.
- **Indexes**:
  - `uidx_enquiries_reference_code` (`UNIQUE(reference_code)`)
  - `idx_enquiries_status_created` (`(status, created_at)`)
  - `idx_enquiries_email` (`(email)`)
  - `idx_enquiries_retention_hold` (`(legal_hold, retention_until)`)

---

### 2.2 `pricing_configs` (`src/db/schema/pricingConfigs.ts`)

Authoritative commercial pricing ledger for all `14` verified Suvra Technologies services. Enforces INR-only (`en-IN`) formatting and strict publication gates at the SQLite constraint level.

- **Columns**:
  - `service_id` (`TEXT PRIMARY KEY`): Enumerated across `VERIFIED_SERVICE_SLUGS` (all 14 service slugs).
  - `pricing_type` (`TEXT NOT NULL DEFAULT 'unpublished'`): `'starting_price' | 'fixed_project' | 'monthly_retainer' | 'annual_maintenance' | 'custom_quotation' | 'unpublished'`.
  - `starting_price` (`INTEGER`): Nullable whole-rupee positive INR integer (`>= 0` when non-null).
  - `currency` (`TEXT NOT NULL DEFAULT 'INR'`): Locked to `'INR'`.
  - `locale` (`TEXT NOT NULL DEFAULT 'en-IN'`): Locked to `'en-IN'`.
  - `billing_interval` (`TEXT NOT NULL DEFAULT 'custom'`): `'one_time' | 'monthly' | 'annual' | 'custom'`.
  - `pricing_status` (`TEXT NOT NULL DEFAULT 'unpublished'`): `'unpublished' | 'internal_draft' | 'approved'`.
  - `estimated_duration` (`TEXT`): Nullable (`length <= 120`).
  - `included_deliverables_json` (`TEXT NOT NULL DEFAULT '[]'`): Valid JSON array.
  - `exclusions_json` (`TEXT NOT NULL DEFAULT '[]'`): Valid JSON array.
  - `is_published` (`INTEGER NOT NULL DEFAULT 0`): Boolean `0 | 1`.
  - `version` (`INTEGER NOT NULL DEFAULT 1`): Optimistic concurrency guard (`chk_pricing_version_positive`: `>= 1`).
  - `current_draft_revision_id` (`TEXT`), `published_revision_id` (`TEXT`), `published_snapshot_json` (`TEXT`), `published_at` (`TEXT`), `published_by_identity_id` (`TEXT`), `unpublished_at` (`TEXT`): B05 live-snapshot & pointer isolation preventing unapproved draft mutations from leaking into live `GET /api/pricing` responses.
  - `updated_by_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `updated_by_actor` (`TEXT NOT NULL DEFAULT 'system_seed'`)
  - `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.
- **Critical Commercial Integrity CHECK (`chk_pricing_publication_consistency`)**:
  - `is_published = 0` OR (`pricing_status = 'approved'` AND `pricing_type != 'unpublished'` AND ((`pricing_type = 'custom_quotation'` AND `starting_price IS NULL`) OR (`starting_price IS NOT NULL AND starting_price > 0`))).
  - Internal drafts (`internal_draft`) or `'unpublished'` records are physically rejected if `is_published = 1` is attempted.
- **Indexes**:
  - `idx_pricing_public_lookup` (`(pricing_status, is_published)`)

---

### 2.2a `pricing_revisions` (`src/db/schema/pricingRevisions.ts`)

Immutable revision history for INR commercial pricing drafts, review submissions, Owner approvals/rejections, and historical restoration.

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`), `service_id` (`TEXT NOT NULL REFERENCES pricing_configs(service_id) ON DELETE CASCADE`), `revision_number` (`INTEGER NOT NULL`), `parent_revision_id` (`TEXT`).
  - Pricing payload: `pricing_type`, `starting_price` (`1..100000000` or `NULL`), `currency = 'INR'`, `locale = 'en-IN'`, `billing_interval` (`chk_pr_rev_billing_compat`), `estimated_duration`, `included_deliverables_json`, `exclusions_json`.
  - Workflow metadata: `review_status` (`'draft' | 'submitted_for_review' | 'approved' | 'rejected'`), `change_summary` (`3..300`), `content_hash` (64-char SHA-256), `created_by_*`, `submitted_by_*`, `approved_by_*` + `approval_note` (`chk_pr_rev_approval_evidence`), `rejected_by_identity_id` + `rejected_reason`, `published_by_identity_id` + `published_at`, `created_at`, `updated_at`.
- **Indexes**:
  - `uq_pricing_revisions_service_rev` (`UNIQUE(service_id, revision_number)`)
  - `idx_pricing_revisions_service_status` (`(service_id, review_status)`)
  - `idx_pricing_revisions_created` (`(service_id, created_at)`)

---

### 2.3 `admin_identities` (`src/db/schema/adminIdentities.ts`)

Persistent Cloudflare Access identity and role directory bound to cryptographic JWT `iss` + `sub` verification.

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`)
  - `provider` (`TEXT NOT NULL DEFAULT 'cloudflare_access'`): Locked to `'cloudflare_access'`.
  - `provider_subject` (`TEXT NOT NULL`): Token `sub` claim (`length BETWEEN 1 AND 255`).
  - `issuer` (`TEXT NOT NULL`): Enforced `LIKE 'https://%.cloudflareaccess.com'`.
  - `verified_email` (`TEXT NOT NULL`): Lowercased corporate identity (`length BETWEEN 5 AND 160`).
  - `role` (`TEXT NOT NULL`): `'owner' | 'editor'`.
  - `is_active` (`INTEGER NOT NULL DEFAULT 1`): Boolean `0 | 1`. Deactivated records are denied (`403 FORBIDDEN`) in `zeroTrustAuth.ts` even if a valid Access JWT is presented.
  - `created_at`, `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.
- **Indexes**:
  - `uidx_admin_identities_provider_issuer_sub` (`UNIQUE(provider, issuer, provider_subject)`)
  - `uidx_admin_identities_verified_email` (`UNIQUE(verified_email)`)
  - `idx_admin_identities_active_role` (`(is_active, role)`)

---

### 2.4 `idempotency_keys` (`src/db/schema/idempotencyKeys.ts`)

Atomic request deduplication and replay cache supporting concurrent reservation (`in_progress`), safe completion (`completed`), and failure release (`failed`).

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`)
  - `scoped_key` (`TEXT NOT NULL`): `${method}:${routeId}:${scopeHash}:${idempotencyKey}`.
  - `idempotency_key` (`TEXT NOT NULL`): `length BETWEEN 8 AND 64`.
  - `operation` (`TEXT NOT NULL`): `length BETWEEN 3 AND 120`.
  - `scope_hash` (`TEXT NOT NULL`): `actor:<id>` or `ip:<hash>` (`length BETWEEN 6 AND 128`).
  - `request_fingerprint` (`TEXT NOT NULL`): 64-char SHA-256 of canonical payload + method + operation (single-use Turnstile tokens stripped before hashing).
  - `status` (`TEXT NOT NULL`): `'in_progress' | 'completed' | 'failed'`.
  - `reservation_token` (`TEXT`): Nullable opaque fencing token (`length BETWEEN 16 AND 64` when non-null) preventing stale workers from overwriting/releasing a reclaimed reservation.
  - `response_status` (`INTEGER`): Nullable HTTP status (`200..599`).
  - `response_content_type` (`TEXT`)
  - `response_ref` (`TEXT`): Safe request reference (`req:<uuid>` or release reason).
  - `response_body_json` (`TEXT`): Replay response payload (`length <= 16384`).
  - `reserved_at` (`TEXT NOT NULL`), `completed_at` (`TEXT`), `expires_at` (`TEXT NOT NULL`).
- **Consistency Check (`chk_idempotency_completed_consistency`)**:
  - `status != 'completed'` OR (`response_status IS NOT NULL AND completed_at IS NOT NULL`).
- **Indexes**:
  - `uidx_idempotency_scoped_key` (`UNIQUE(scoped_key)`)
  - `uidx_idempotency_scope_tuple` (`UNIQUE(operation, scope_hash, idempotency_key)`)
  - `idx_idempotency_expires_at` (`(expires_at)`)

---

### 2.5 `audit_logs` (`src/db/schema/auditLogs.ts`)

Application-level append-only security and governance audit trail (`createAuditLogsRepository` intentionally omits historical `update` methods). PII is sanitized (`maskEmailForAudit`, 12-char `ip_hash_prefix`, `sanitizeLogMeta` redaction).

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`)
  - `request_id` (`TEXT NOT NULL`): Server-generated UUIDv4 (`length BETWEEN 8 AND 64`).
  - `event_category` (`TEXT NOT NULL`): `'security' | 'auth' | 'rbac' | 'data_access' | 'commercial' | 'cms' | 'media' | 'assistant' | 'system'`.
  - `event_type` (`TEXT NOT NULL`): All canonical audit events across B01–B07 (including B05 commercial/CMS events, B06 `MEDIA_*` events, and B07 `ASSISTANT_*` & `AI_KNOWLEDGE_*` events without storing chat prompts/transcripts).
  - `actor_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `actor_email_masked` (`TEXT`)
  - `actor_role` (`TEXT`): Nullable `'owner' | 'editor'`.
  - `target_category` (`TEXT NOT NULL`): `'route' | 'enquiry' | 'enquiry_notification' | 'pricing' | 'pricing_revision' | 'article' | 'article_revision' | 'case_study' | 'case_study_revision' | 'client_authorization' | 'admin_identity' | 'assistant_config' | 'assistant_usage' | 'assistant_session' | 'ai_knowledge' | 'ai_knowledge_revision' | 'idempotency' | 'database' | 'media_asset' | 'media_upload' | 'storage_quota' | 'system'`.
  - `target_id` (`TEXT NOT NULL`): Canonical route ID or entity ID (`length BETWEEN 1 AND 128`).
  - `outcome` (`TEXT NOT NULL`): `'allow' | 'deny' | 'error'`.
  - `reason_code` (`TEXT`)
  - `ip_hash_prefix` (`TEXT`): Nullable exact 12-char prefix.
  - `metadata_json` (`TEXT`): Nullable sanitized JSON (`json_valid = 1 AND length <= 2048`).
  - `created_at` (`TEXT NOT NULL`): ISO-8601 UTC.
- **Indexes**:
  - `idx_audit_logs_created` (`(created_at)`)
  - `idx_audit_logs_event_created` (`(event_type, created_at)`)
  - `idx_audit_logs_actor_created` (`(actor_identity_id, created_at)`)

---

### 2.6 `assistant_config` (`src/db/schema/assistantConfig.ts`)

Singleton configuration table (`id = 'default'`) enforcing strict token/Neuron budgets, approved Workers AI model catalog allowlist, and DB-backed kill switch `ai_backend_enabled` (seeded to `0` OFF by default).

- **Columns**:
  - `id` (`TEXT PRIMARY KEY DEFAULT 'default'`): Enforced by `CHECK (id = 'default')`.
  - `enabled` (`INTEGER NOT NULL DEFAULT 1`)
  - `ai_backend_enabled` (`INTEGER NOT NULL DEFAULT 0`): DB kill switch (`0` = deterministic FAQ fallback only; `1` = allow backend AI alongside `ENABLE_ASSISTANT_AI="true"`).
  - `active_model_id` (`TEXT NOT NULL DEFAULT '@cf/meta/llama-3.1-8b-instruct-fp8-fast'`): Restricted to `VERIFIED_WORKERS_AI_MODELS` (`llama-3.1-8b-instruct-fp8-fast`, `llama-3.2-3b-instruct`, `llama-3.2-1b-instruct`).
  - `max_input_chars` (`INTEGER NOT NULL DEFAULT 500`): `BETWEEN 100 AND 2000`.
  - `max_output_tokens` (`INTEGER NOT NULL DEFAULT 450`): `BETWEEN 64 AND 1000`.
  - `max_context_turns` (`INTEGER NOT NULL DEFAULT 4`): `BETWEEN 0 AND 8`.
  - `max_session_ai_requests` (`INTEGER NOT NULL DEFAULT 10`): `BETWEEN 1 AND 50`.
  - `session_window_seconds` (`INTEGER NOT NULL DEFAULT 600`): `BETWEEN 60 AND 3600`.
  - `daily_ai_budget_requests` (`INTEGER NOT NULL DEFAULT 500`): `BETWEEN 0 AND 10000`.
  - `daily_neuron_budget` (`INTEGER NOT NULL DEFAULT 8000`): `BETWEEN 0 AND 10000`.
  - `request_timeout_ms` (`INTEGER NOT NULL DEFAULT 12000`): `BETWEEN 1000 AND 15000`.
  - `welcome_message`, `fallback_message` (`TEXT NOT NULL`): `length BETWEEN 10 AND 1000`.
  - `version` (`INTEGER NOT NULL DEFAULT 1`): Optimistic locking counter (`>= 1`).
  - `updated_by_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `updated_by_actor` (`TEXT NOT NULL DEFAULT 'system_seed'`)
  - `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.

---

### 2.7 `assistant_usage_logs` (`src/db/schema/assistantUsageLogs.ts`)

Zero-PII daily aggregate usage counters keyed by `YYYY-MM-DD` UTC bucket. Stores zero chat prompts or user transcripts.

- **Columns**:
  - `day_bucket` (`TEXT PRIMARY KEY`): `GLOB '????-??-??' AND length = 10`.
  - `ai_request_count`, `faq_intercept_count`, `quota_rejected_count` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `neurons_estimated`, `neurons_reserved` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `ai_failure_count`, `ai_timeout_count`, `prompt_injection_blocked_count` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `tokens_input_estimated`, `tokens_output_estimated` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.

---

### 2.8 `enquiry_notifications` (`src/db/schema/enquiryNotifications.ts`)

Transactional notification outbox created atomically inside `D1EnquiryTransactionService` alongside `enquiries` rows, preventing lost or duplicate founder alerts while keeping public intake responses resilient to provider errors.

- **Columns**:
  - `id` (`TEXT PRIMARY KEY`): UUIDv4 (`length BETWEEN 8 AND 64`).
  - `enquiry_id` (`TEXT NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE`)
  - `channel` (`TEXT NOT NULL DEFAULT 'email_founder'`): `'email_founder' | 'whatsapp_alert' | 'webhook_internal'`.
  - `status` (`TEXT NOT NULL DEFAULT 'pending'`): `'pending' | 'sent' | 'failed' | 'skipped'`. (`NoopLocalTestNotificationAdapter` records `'skipped'`).
  - `attempt_count` (`INTEGER NOT NULL DEFAULT 0`): `BETWEEN 0 AND 10`.
  - `max_attempts` (`INTEGER NOT NULL DEFAULT 3`): `BETWEEN 1 AND 10`.
  - `next_retry_at` (`TEXT`): Nullable ISO-8601 UTC timestamp.
  - `provider_ref` (`TEXT`): Nullable non-PII provider reference (`length <= 128`).
  - `last_error_code` (`TEXT`): Nullable sanitized error code (`length <= 80`).
  - `dedupe_key` (`TEXT NOT NULL`): Unique idempotent notification key (`length BETWEEN 8 AND 128`).
  - `created_at`, `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.
- **Indexes**:
  - `uidx_enquiry_notifications_dedupe_key` (`UNIQUE(dedupe_key)`)
  - `idx_enquiry_notifications_status_retry` (`(status, next_retry_at)`)
  - `idx_enquiry_notifications_enquiry_id` (`(enquiry_id)`)

### 2.9 `cms_articles` (`src/db/schema/cmsArticles.ts`) & `cms_article_revisions` (`src/db/schema/cmsArticleRevisions.ts`)

Versioned technical blog & engineering notes ledger. Public `GET /api/articles` reads exclusively via `published_revision_id` while `status = 'published'`, guaranteeing draft edits never leak before approval + publish.

- **`cms_articles`**: `id` (`PK`), `slug` (`UNIQUE`, `uq_cms_articles_slug`, `3..120`), `status` (`'draft' | 'in_review' | 'approved' | 'published' | 'unpublished' | 'archived'`), `version` (`>= 1`), `current_revision_id`, `published_revision_id`, `published_at` (`chk_cms_articles_pub_consistency`), `unpublished_at`, `archived_at`, creator/updater actor references & UTC timestamps. Index: `idx_cms_articles_status_pub` (`(status, published_at)`).
- **`cms_article_revisions`**: `id` (`PK`), `article_id` (`FK -> cms_articles.id ON DELETE CASCADE`), `revision_number` (`UNIQUE(article_id, revision_number)` via `uq_cms_article_rev_num`), `parent_revision_id`, `title` (`5..180`), `category` (`'Architecture' | 'Cloud Strategy' | 'AI & Automation' | 'Product Engineering'`), `summary` (`20..500`), `read_time`, `author_attribution` (default `'Suvra Technologies Engineering'`), `sections_json` (JSON array), `related_slugs_json`, `media_ref`, `seo_title`, `seo_description`, `canonical_path` (`LIKE '/blog/%'`), `noindex` (`0 | 1`), `review_status` (`'draft' | 'submitted_for_review' | 'approved' | 'rejected'`), `change_summary`, `content_hash` (64-char SHA-256), workflow actor stamps (`chk_art_rev_approval_evidence`), `created_at`, `updated_at`. Index: `idx_cms_article_rev_status` (`(article_id, review_status)`).

---

### 2.10 `cms_case_studies` (`src/db/schema/cmsCaseStudies.ts`), `cms_case_study_revisions` (`src/db/schema/cmsCaseStudyRevisions.ts`) & `client_authorizations` (`src/db/schema/clientAuthorizations.ts`)

Honest showcase & authorized client case-study architecture enforcing strict non-fabrication (`chk_cms_cs_concept_consistency`).

- **`cms_case_studies`**: `id` (`PK`), `slug` (`UNIQUE`, `uq_cms_case_studies_slug`, `3..120`), `status` (`'draft' | 'in_review' | 'approved' | 'published' | 'unpublished' | 'archived'`), `project_classification` (`'concept_demonstration' | 'architecture_blueprint' | 'authorized_client_project'`), `is_concept` (`0 | 1`), `version` (`>= 1`), `current_revision_id`, `published_revision_id`, `published_at`, `unpublished_at`, `archived_at`, creator/updater actor columns, `created_at`, `updated_at`. Index: `idx_cms_case_studies_status_pub` (`(status, published_at)`).
- **`cms_case_study_revisions`**: `id` (`PK`), `case_study_id` (`FK -> cms_case_studies.id ON DELETE CASCADE`), `revision_number` (`UNIQUE(case_study_id, revision_number)` via `uq_cms_cs_rev_num`), `parent_revision_id`, `title`, `category` (`'Web Platforms' | 'AI & Automation' | 'Enterprise Systems' | 'Mobile & SaaS'`), `display_label` (`'Concept Demonstration' | 'Architecture Blueprint' | 'Authorized Client Project'`), `summary`, `challenge`, `approach`, `implementation_json`, `intended_outcomes_json`, `stack_json`, `media_ref`, `client_authorization_id`, `seo_title`, `seo_description`, `canonical_path` (`LIKE '/case-studies/%'`), `noindex` (`0 | 1`), `review_status`, `change_summary`, `content_hash`, approval/rejection stamps, `created_at`, `updated_at`. Index: `idx_cms_cs_rev_status` (`(case_study_id, review_status)`).
- **`client_authorizations`**: `id` (`PK`), `case_study_id` (`FK -> cms_case_studies.id ON DELETE CASCADE`), `client_reference` (`3..160`), `authorization_scope` (`5..500`), `verification_status` (`'pending' | 'verified' | 'expired' | 'revoked'`), `verified_by_identity_id`, `verified_by_actor`, `verified_at`, `expires_at`, `revoked_by_identity_id`, `revoked_by_actor`, `revoked_at`, `revocation_reason`, `internal_evidence_ref` (`4..240`, redacted to `'[OWNER_RESTRICTED]'` for `editor` responses in `adminCaseStudies.ts`), `created_at`, `updated_at`. Index: `idx_client_auth_cs_status` (`(case_study_id, verification_status)`).
  - **Publication Gate**: `authorized_client_project` publications verify inside `PublicationService` that the referenced `client_authorizations` record belongs to the target case study, has `verification_status = 'verified'`, and has not expired (`expires_at > now`). Revocation (`POST /api/admin/case-studies/:id/authorizations/:authId/revoke`) atomically unpublishes any live case study linked to that authorization inside a D1 batch transaction.

---

## 3. Repository Projections & Query Plan Verification

All repositories enforce explicit column projections (no unrestricted `SELECT *` exposure to public callers) and bounded limits (`clampPagination` caps list queries to `50` rows max; delete helpers cap `IN (...)` batches to `<= 50` IDs to stay well below Cloudflare D1's `100` bound-parameter SQLite limit).

Key hot-path queries verified via SQLite `EXPLAIN QUERY PLAN` in `tests/b03-database.test.ts`:
- `pricingRepository.listPublicPublished()`: uses `SEARCH pricing_configs USING INDEX idx_pricing_public_lookup (pricing_status=? AND is_published=?)`.
- `enquiriesRepository.listForAdmin({ status })`: uses `SEARCH enquiries USING INDEX idx_enquiries_status_created (status=?)`.
- `adminIdentitiesRepository.resolveActiveRoleBySubject(...)`: uses `SEARCH admin_identities USING INDEX uidx_admin_identities_provider_issuer_sub (...)`.
- `auditLogsRepository.listBounded({ eventType })`: uses `SEARCH audit_logs USING INDEX idx_audit_logs_event_created (event_type=?)`.
- `idempotencyRepository.getByScopedKey(...)`: uses `SEARCH idempotency_keys USING INDEX uidx_idempotency_scoped_key (scoped_key=?)`.
- `cmsArticlesRepository.getPublicBySlug(...)` / `listPublicPublished()`: uses `uq_cms_articles_slug` / `idx_cms_articles_status_pub` joined by PK to `cms_article_revisions`.
- `cmsCaseStudiesRepository.getPublicBySlug(...)` / `listPublicPublished()`: uses `uq_cms_case_studies_slug` / `idx_cms_case_studies_status_pub` joined by PK to `cms_case_study_revisions`.

---

### 2.11 Phase B06 Media Tables (`0003_funny_big_bertha.sql`)

Three normalized media tables + nullable indexed `media_asset_id` foreign-key links (`ON DELETE SET NULL`) on `cms_article_revisions` and `cms_case_study_revisions` coordinate Cloudflare R2 object state atomically with D1:

- **`media_assets`** (`src/db/schema/mediaAssets.ts`): Stores sanitized metadata, `bucket_scope` (`'public_cms' | 'private_attachments'`), `category`, `storage_tier = 'standard'`, unique `object_key`, `sniffed_mime_type`, `sha256`, bounded dimensions (`width`/`height` `1..4096`), `lifecycle_status` (`'quarantined' | 'validated' | 'in_review' | 'approved' | 'rejected' | 'withdrawn' | 'delete_pending' | 'deleted'`), `validation_status`, `screening_status`, `client_authorization_id`, `legal_hold`, optimistic `version`, and approval/withdrawal actor timestamps (`chk_media_assets_approved_integrity`).
- **`media_upload_sessions`** (`src/db/schema/mediaUploadSessions.ts`): Quarantine reservation tracking (`'initiated' | 'uploaded_quarantine' | 'completed' | 'expired' | 'failed' | 'cancelled'`), `declared_max_bytes` (`>= 1024`), `reserved_quota_bytes`, `actual_byte_size`, `token_nonce`, and UTC `expires_at`.
- **`storage_usage_counters`** (`src/db/schema/storageUsageCounters.ts`): Per-scope rows (`public_cms`, `private_attachments`) holding non-negative `active_bytes`, `reserved_bytes`, `active_object_count`, `pending_session_count`, and `last_reconciled_at`.
- **`audit_logs` (B06/B07 extensions)**: Includes `'media'` & `'assistant'` event categories and expanded target categories for media, AI knowledge revisions, assistant sessions, and daily usage telemetry.

---

### 2.12 Phase B07 AI Knowledge, Reservation, Session & Hardening Tables (`0004` + `0005`)

Five normalized B07 tables complete the `22`-table hardened relational schema without storing any raw chat transcripts:

- **`ai_knowledge_entries`** (`src/db/schema/aiKnowledgeEntries.ts`): Curated grounded knowledge headers (`id`, unique `slug`, `category` across corporate/founder/pricing/process/security/service, optional `service_slug`, source provenance `source_type`/`source_id`/`source_revision_id`/`client_authorization_id`, `status`, `is_published`, optimistic `version`, `current_revision_id`, `published_revision_id`, `priority`). Seeded with `20` published verified entries (`6` corporate/policy + `14` services).
- **`ai_knowledge_revisions`** (`src/db/schema/aiKnowledgeRevisions.ts`): Immutable revision ledger (`title`, `keywords_json`, `summary_en`, optional `summary_hi` & `summary_hinglish`, `internal_route`, source provenance columns, `review_status`, `content_hash`, approval/rejection stamps).
- **`assistant_config`** (`0005` extension): Adds `max_concurrent_ai` (`1..10`, default `3`), `failure_breaker_threshold` (`1..50`, default `5`), and `failure_breaker_cooldown_seconds` (`30..3600`, default `300`).
- **`assistant_budget_reservations`** (`src/db/schema/assistantBudgetReservations.ts`): Pre-invocation reservation & active concurrency lease ledger (`request_id`, `day_bucket`, `provider_mode`, `model_id`, `reserved_requests`, `reserved_neurons`, `status` `'reserved' | 'settled' | 'timed_out' | 'failed' | 'released'`, `lease_expires_at`, `settled_status`, `provider_confirmed_tokens`, `overshoot_neurons`, `actual_neurons`, `failure_code`, token estimates, settled timestamp).
- **`assistant_session_windows`** (`src/db/schema/assistantSessionWindows.ts`): Server-bound hashed sliding-window rate tracker (`session_key_hash` PK, `ai_request_count`, `window_started_at`, `window_expires_at`, `updated_at`), periodically cleaned by bounded retention jobs.
- **`assistant_circuit_breaker`** (`src/db/schema/assistantCircuitBreaker.ts`, added in `0005_fearless_tomas.sql`): Singleton (`id = 'default'`) persistent D1 circuit breaker tracking `state` (`'closed' | 'open'`), `consecutive_failures`, `consecutive_overshoots`, `total_overshoot_neurons`, `opened_at`, `open_until`, `last_reason_code`, and `updated_at`.


