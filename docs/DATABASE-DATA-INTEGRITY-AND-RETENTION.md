# Database Data Integrity, Privacy & Retention Governance — Suvra Technologies

**Applies To**: `workers/suvra-api/src/db/` (Cloudflare D1 + Drizzle ORM)  
**Compliance Alignment**: IT Act Sec. 43A/72A & SPDI Rules (active), DPDP Act 2023 & Rules 2025 (phased commencement), Suvra Privacy Policy (`v0.2.0-draft`), and `BACKEND-COMPLIANCE-GATES.md`.

---

## 1. Provisional Retention Defaults vs. Sign-Off Boundary

`src/db/repositories/retention.ts` defines `PROPOSED_RETENTION_DEFAULTS`:

| Record Class | Provisional Engineering Default | Governance Status | Cleanup Rule |
|---|---|---|---|
| `idempotency_keys` | `600` seconds (`10` minutes) | Operational deduplication TTL | Deleted when `expires_at <= cutoffIso` |
| `enquiries` | `365` days (`enquiryDefaultRetentionDays`) | **`proposed_engineering_default_pending_signoff`** | Deleted **only** when `legal_hold = 0 AND retention_until <= cutoffIso` (rows with `retention_until IS NULL` or `legal_hold = 1` are never auto-deleted) |
| `audit_logs` | `365` days (`auditLogRetentionDays`) | **`proposed_engineering_default_pending_signoff`** | Deleted when `created_at <= cutoffIso`; retention cleanup itself writes a `RETENTION_CLEANUP_EXECUTED` audit record |
| `assistant_usage_logs` | Daily aggregate (`YYYY-MM-DD`) | Zero PII | Contains only integer counters (`ai_request_count`, `neurons_reserved`, `neurons_estimated`, etc.); no prompts or transcripts |
| `assistant_session_windows` | Sliding window expiry (`window_expires_at`) | Zero raw IDs / prompts | Stores salted `SHA-256` `session_key_hash` only; purged cleanly once `window_expires_at <= nowIso` |
| `assistant_budget_reservations` | `14` days (`created_at`) | Zero prompts / PII | Operational settlement rows (`reserved`, `settled`, `timed_out`, `failed`, `released`) eligible for bounded purge after `14` days |

> **Critical Governance Disclosure**: `PROPOSED_RETENTION_DEFAULTS` are provisional engineering defaults only. Final production retention windows require explicit **Founder & Legal Counsel sign-off** and synchronization with `/privacy-policy` prior to activating automated scheduled purge crons.

---

## 2. PII Minimization & Database Controls

1. **Zero Raw IP Storage**:
   - Requests hash client IPs via HMAC-SHA256 / salted SHA-256 (`deriveClientIpHash`).
   - `enquiries.ip_hash` stores at most a 64-char hex digest (nullable).
   - `audit_logs.ip_hash_prefix` stores only a 12-char prefix (`chk_audit_logs_ip_prefix_len`).
2. **Audit Log Redaction & Masking**:
   - `D1SecurityAuditSink` masks actor emails (`maskEmailForAudit`, e.g., `fo***@domain.tld`) and sanitizes metadata via `sanitizeLogMeta()` before writing `metadata_json`, preventing raw tokens, authorization headers, or personal enquiry text from entering `audit_logs`.
3. **Zero Chat Transcripts**:
   - `assistant_usage_logs` records strictly aggregate counters (`ai_request_count`, `faq_intercept_count`, `quota_rejected_count`, `neurons_estimated`) per UTC date bucket. User prompts and conversation histories are never persisted in D1.
4. **Consent & Erasure Support**:
   - `enquiries` captures `lawful_basis`, `enquiry_notice_acknowledged`, `marketing_consent`, `privacy_notice_version`, `consent_recorded_at`, `deletion_requested_at`, and `legal_hold`.
   - `enquiriesRepository.markDeletionRequested()` records erasure requests idempotently (`isNull(deletionRequestedAt)`).

---

## 3. Application-Level Append-Only Audit Scope vs. Future WORM Archive

- `auditLogsRepository` intentionally omits `update` methods so application code only appends events or performs explicit bounded retention purges.
- **Honest Integrity Boundary**: Within Cloudflare D1 SQLite, an administrator with direct database credentials or future maintenance access could still modify rows at the SQLite layer; therefore, D1 provides **application-level append-only discipline**, NOT cryptographic Write-Once-Read-Many (WORM) immutability.
- **Phase B07+ Roadmap**: Genuine tamper-evident immutability will ship archived encrypted audit batches and D1 snapshots to **OCI Object Storage / Cloudflare R2 Object Lock** retention vaults.

---

## 4. Commercial Pricing Confidentiality & Atomic Consistency Guarantees

- **Strict Public Pricing Query Gate**: `pricingRepository.listPublicPublished()` filters at SQL query level using `pricing_status = 'approved' AND is_published = 1 AND currency = 'INR'` and returns only public-safe fields (`serviceId`, `pricingType`, `startingPrice`, `currency`, `locale`, `billingInterval`, `estimatedDuration`, `includedDeliverables`, `exclusions`, `updatedAt`). Internal drafts and `updatedByActor` identities never cross the public repository boundary.
- **Database-Level Publication Constraint**: SQLite `CHECK` constraint `chk_pricing_publication_consistency` makes it impossible for an `'unpublished'` or `'internal_draft'` row to be stored with `is_published = 1`.
- **Atomic Concurrency Patterns**:
  - **Idempotency (`D1IdempotencyAdapter`)**: Uses `db.batch([INSERT ... ON CONFLICT DO UPDATE ... WHERE (expires_at <= now OR status = 'failed'), SELECT ...])` so concurrent identical keys compete atomically inside one D1 round-trip without race conditions or TOCTOU gaps.
  - **AI Usage & Neuron Reservations (`D1AssistantBudgetService` + `assistantUsageRepository`)**: Uses conditional SQLite `UPDATE ... WHERE (ai_request_count + 1) <= cap AND (neurons_reserved + reserved) <= maxNeurons` inside `reserveBudgetAndSession()`, eliminating concurrent overshoots under parallel Workers AI traffic.
- **Bounded Execution Safety**:
  - `runBoundedRetentionCleanup()` supports `dryRun: true` reporting and enforces `maxBatchPerTable <= 200` (repository deletes clamped to `<= 50` per statement) so cleanups never exceed D1 query/variable limits.
