# Enquiry Privacy, Consent Evidence & Retention Guide — Suvra Technologies

**Phase**: `B04 — Local Testing & Pre-Launch Privacy Engineering`  
**Important Notice**: Retention durations and production Privacy Policy wording below are **engineering safeguards and proposed templates pending formal Founder & Legal Counsel sign-off**. No production customer intake is active in B04.

---

## 1. Consent vs. Privacy Notice Separation

The B04 schema and validation separate transparency evidence from legal consent (`src/db/schema/enquiries.ts`, `src/lib/enquiries/validation.ts`):
- **`enquiry_notice_acknowledged` (`0 | 1`)**: Confirms the user was presented with and acknowledged the inline Enquiry Privacy Notice (`privacy_notice_version`) prior to submission.
- **`processing_consent` (`0 | 1`)**: Explicitly tracks affirmative consent to process submitted enquiry details when `ENQUIRY_PROCESSING_BASIS="consent"` (the default under India's DPDP Act, 2023 framework).
- **`marketing_consent` (`0 | 1`, default `0`)**: Kept strictly separate and unchecked by default.
- **`lawful_basis`**: Determined exclusively server-side from `ENQUIRY_PROCESSING_BASIS` (`'consent' | 'pre_contractual_request'`). Caller-supplied `lawfulBasis` values are rejected (`400 VALIDATION_ERROR`). Note: `'legitimate_interest'` is never assumed as a general substitute for consent under India's DPDP framework and remains subject to counsel applicability review per jurisdiction.
- **`consent_recorded_at` & `privacy_notice_version`**: Recorded server-side in UTC ISO-8601 format; outside `APP_ENV="local"`, draft or `local-test` notice versions are rejected at startup (`500 CONFIG_ERROR`).

---

## 2. Data Minimization & Log Hygiene

- **Public Confirmation Envelope**: Returns only `{ mode, referenceCode, status, timestampIso, notice }`.
- **Browser Storage**: `MultiStepEnquiryForm` keeps form fields strictly in React component memory. `localStorage` stores only `suvra-theme`; `sessionStorage` remains empty.
- **Operational Logs & Audit Trail**:
  - `ip_hash` stores a salted SHA-256 hash (`ip_hash_salt`); `audit_logs` stores only `ip_hash_prefix` (12 chars) and `maskEmailForAudit(email)`.
  - `ENQUIRY_CREATED`, `ENQUIRY_DUPLICATE_REPLAYED`, `ENQUIRY_ACCESSED`, `ENQUIRY_STATUS_UPDATED`, `ENQUIRY_NOTIFICATION_FAILED`, and `ENQUIRY_RETENTION_CLEANUP` record allowlisted metadata only—never raw names, phone numbers, descriptions, `internalNotes`, JWTs, or Turnstile tokens.

---

## 3. Bounded Retention, Legal Hold & Deletion Cascade (`retention.ts`)

`runBoundedRetentionCleanup(db, options)` executes bounded (`<= 50` rows/batch) cleanup using explicit cutoff timestamps:
1. **`idempotency_keys`**: Purges expired keys (`expires_at <= cutoffIso`).
2. **`enquiry_notifications`**: Purges obsolete (`sent | skipped | failed`) jobs whose `updated_at <= cutoffIso` **and** whose parent enquiry is either deleted or expired without `legal_hold = 1`.
3. **`enquiries`**: Purges only rows where `legal_hold = 0 AND retention_until <= cutoffIso` (when `enquiryCutoffIso` is supplied). Because `enquiry_notifications.enquiry_id` uses `ON DELETE CASCADE`, deleting an expired enquiry automatically deletes dependent notification jobs.
4. **`audit_logs`**: Optional bounded purge for historical telemetry past `auditCutoffIso`.
5. **Audit Record**: Non-dry-run runs write an `ENQUIRY_RETENTION_CLEANUP` event to `audit_logs`.

### Deletion & Backup Limitations
- Automated production deletion schedules are **NOT** activated in B04.
- `ENQUIRY_RETENTION_DAYS` (`365` in local synthetic testing) is a **provisional engineering configuration**, not an owner-approved production policy.
- When future OCI/R2 encrypted database backups are enabled (Milestone 4 / Gate 5), erasure workflows must account for backup snapshot expiration windows and document backup purge SLAs before production launch.

---

## 4. Proposed Production Privacy Policy Updates (Before Gate 1 Sign-Off)

`src/data/legalPolicies.ts` (`privacy-policy` `v0.2.0-draft`) remains accurate while production intake is disabled (`VITE_ENABLE_ENQUIRY_API="false"`). Prior to enabling live customer intake in production, legal counsel and the Founder must review and publish updated wording in Sections 02, 04, 08, 10, and 13 disclosing:
1. Server-side persistence of submitted enquiry records in **Cloudflare D1** and notification outbox handling.
2. Bot/abuse verification via **Cloudflare Turnstile** (`challenges.cloudflare.com`).
3. The final counsel-approved retention period (`ENQUIRY_RETENTION_DAYS`) and formal effective date.
