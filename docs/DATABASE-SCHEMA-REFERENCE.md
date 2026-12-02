# Database Schema Reference — Suvra Technologies (`workers/suvra-api`)

**Engine**: Cloudflare D1 (Distributed SQLite)  
**ORM / Schema Layer**: Drizzle ORM (`drizzle-orm/sqlite-core` `0.45.4`)  
**Migration Baseline**: `workers/suvra-api/migrations/0000_friendly_excalibur.sql` + `workers/suvra-api/migrations/0001_true_kulan_gath.sql`  
**Phase Status**: **Phase B04 Verified Locally** (`8` tables in Local D1 + Miniflare D1 Test Suite; Remote Cloudflare D1 provisioning remains deferred until founder-authorized cloud cutover).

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
    text updated_by_identity_id FK
    text updated_by_actor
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

  admin_identities ||--o{ pricing_configs : "updated_by_identity_id (SET NULL)"
  admin_identities ||--o{ assistant_config : "updated_by_identity_id (SET NULL)"
  admin_identities ||--o{ audit_logs : "actor_identity_id (SET NULL)"
  enquiries ||--o{ enquiry_notifications : "enquiry_id (CASCADE)"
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
  - `updated_by_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `updated_by_actor` (`TEXT NOT NULL DEFAULT 'system_seed'`)
  - `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.
- **Critical Commercial Integrity CHECK (`chk_pricing_publication_consistency`)**:
  - `is_published = 0` OR (`pricing_status = 'approved'` AND `pricing_type != 'unpublished'` AND ((`pricing_type = 'custom_quotation'` AND `starting_price IS NULL`) OR (`starting_price IS NOT NULL AND starting_price > 0`))).
  - Internal drafts (`internal_draft`) or `'unpublished'` records are physically rejected if `is_published = 1` is attempted.
- **Indexes**:
  - `idx_pricing_public_lookup` (`(pricing_status, is_published)`)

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
  - `event_category` (`TEXT NOT NULL`): `'security' | 'auth' | 'rbac' | 'data_access' | 'commercial' | 'system'`.
  - `event_type` (`TEXT NOT NULL`): One of `20` canonical audit events (`AUTH_SUCCESS`, `AUTH_FAILURE`, `RBAC_DENIED`, `TURNSTILE_VERIFIED`, `TURNSTILE_REJECTED`, `RATE_LIMIT_EXCEEDED`, `IDEMPOTENCY_REPLAYED`, `IDEMPOTENCY_CONFLICT`, `CORS_REJECTED`, `JSON_REJECTED`, `SECURITY_STATUS_INSPECTED`, `REQUEST_INTEGRITY_VERIFIED`, `DB_READINESS_FAILED`, `RETENTION_CLEANUP_EXECUTED`, `ENQUIRY_CREATED`, `ENQUIRY_DUPLICATE_REPLAYED`, `ENQUIRY_ACCESSED`, `ENQUIRY_STATUS_UPDATED`, `ENQUIRY_NOTIFICATION_FAILED`, `ENQUIRY_RETENTION_CLEANUP`).
  - `actor_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `actor_email_masked` (`TEXT`)
  - `actor_role` (`TEXT`): Nullable `'owner' | 'editor'`.
  - `target_category` (`TEXT NOT NULL`): `'route' | 'enquiry' | 'enquiry_notification' | 'pricing' | 'admin_identity' | 'assistant_config' | 'idempotency' | 'database' | 'system'`.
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

Singleton configuration table (`id = 'default'`) enforcing strict token budgets and locking `ai_backend_enabled` to `0` (`false`) prior to Phase B05 Workers AI activation.

- **Columns**:
  - `id` (`TEXT PRIMARY KEY DEFAULT 'default'`): Enforced by `CHECK (id = 'default')`.
  - `enabled` (`INTEGER NOT NULL DEFAULT 1`)
  - `ai_backend_enabled` (`INTEGER NOT NULL DEFAULT 0`): Kill-switch OFF (`assistantConfigRepository.updateConfig` validates `aiBackendEnabled: z.literal(false)` and writes `0`).
  - `max_input_chars` (`INTEGER NOT NULL DEFAULT 500`): `BETWEEN 100 AND 2000`.
  - `max_output_tokens` (`INTEGER NOT NULL DEFAULT 450`): `BETWEEN 64 AND 1000`.
  - `max_session_ai_requests` (`INTEGER NOT NULL DEFAULT 10`): `BETWEEN 1 AND 50`.
  - `daily_ai_budget_requests` (`INTEGER NOT NULL DEFAULT 500`): `BETWEEN 0 AND 10000`.
  - `welcome_message`, `fallback_message` (`TEXT NOT NULL`): `length BETWEEN 10 AND 1000`.
  - `updated_by_identity_id` (`TEXT REFERENCES admin_identities(id) ON DELETE SET NULL`)
  - `updated_by_actor` (`TEXT NOT NULL DEFAULT 'system_seed'`)
  - `updated_at` (`TEXT NOT NULL`): ISO-8601 UTC.

---

### 2.7 `assistant_usage_logs` (`src/db/schema/assistantUsageLogs.ts`)

Zero-PII daily aggregate usage counters keyed by `YYYY-MM-DD` UTC bucket. Stores zero chat prompts or user transcripts.

- **Columns**:
  - `day_bucket` (`TEXT PRIMARY KEY`): `GLOB '????-??-??' AND length = 10`.
  - `ai_request_count` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `faq_intercept_count` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `quota_rejected_count` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
  - `neurons_estimated` (`INTEGER NOT NULL DEFAULT 0`): `>= 0`.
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

---

## 3. Repository Projections & Query Plan Verification

All repositories enforce explicit column projections (no unrestricted `SELECT *` exposure to public callers) and bounded limits (`clampPagination` caps list queries to `50` rows max; delete helpers cap `IN (...)` batches to `<= 50` IDs to stay well below Cloudflare D1's `100` bound-parameter SQLite limit).

Key hot-path queries verified via SQLite `EXPLAIN QUERY PLAN` in `tests/b03-database.test.ts` (`Test 7`):
- `pricingRepository.listPublicPublished()`: uses `SEARCH pricing_configs USING INDEX idx_pricing_public_lookup (pricing_status=? AND is_published=?)`.
- `enquiriesRepository.listForAdmin({ status })`: uses `SEARCH enquiries USING INDEX idx_enquiries_status_created (status=?)`.
- `adminIdentitiesRepository.resolveActiveRoleBySubject(...)`: uses `SEARCH admin_identities USING INDEX uidx_admin_identities_provider_issuer_sub (...)`.
- `auditLogsRepository.listBounded({ eventType })`: uses `SEARCH audit_logs USING INDEX idx_audit_logs_event_created (event_type=?)`.
- `idempotencyRepository.getByScopedKey(...)`: uses `SEARCH idempotency_keys USING INDEX uidx_idempotency_scoped_key (scoped_key=?)`.
