# Phase B09 Implementation Requirements & Specification — Suvra Technologies

## ENTERPRISE ENCRYPTED BACKUP, DISASTER RECOVERY, OFF-SITE STORAGE & BUSINESS CONTINUITY SYSTEM

**Requirements revision:** B09-R1 Consolidated Edition  
**Date:** 8 December 2026  
**Total specification sections:** 75  
**Engineering policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL  
**Execution scope:** Actual local implementation, synthetic integration testing and future production deployment preparation.  
**Governing baseline commit:** `eb4e758aabf8a3106409bf2eed4a76914d1b184f` (CI run `48024021231`, B08-R3 closed and accepted for local engineering progression)

---

## 1. PRIMARY OBJECTIVE

Implement Phase B09 of the Suvra Technologies engineering roadmap.

Build a secure, maintainable, independently testable and cost-controlled backup and disaster recovery system for the existing Cloudflare D1 database, Cloudflare R2 storage, backend configuration and business-critical records.

The system must support:

- Consistent database snapshots.
- Encrypted database backups.
- Public CMS media backups.
- Private attachment backups.
- Object inventory and integrity manifests.
- Independent off-site storage integration prepared for Oracle Cloud Infrastructure (OCI).
- Automated scheduling preparation.
- Retention lifecycle planning and cost protection.
- Cryptographic and structural backup verification.
- Safe isolated disaster recovery restore workflows.
- Post-restore security reconciliation.
- Owner-authorized disaster recovery execution.
- Auditable backup operations.

This phase implements real backup tooling locally with clean provider interfaces, realistic synthetic integration testing, and disabled production remote adapters prepared for explicit owner activation. Never fabricate remote provisioning or expose backup data publicly.

---

## 2. VERIFIED BASELINE CONTEXT

- **Official company**: `Suvra Technologies` (`Technology & Innovation Company` · Established `2026` · Founder & CEO: `Ravi Ranjan`).
- **Tagline**: `Engineering Tomorrow. Empowering Today.`
- **SUVRIXA distinction**: Separate student-focused local second-hand book initiative; never treated as a subsidiary or commercial product of Suvra Technologies.
- **Currency**: Strictly `INR` (`₹`, `en-IN`); zero USD public commercial pricing.
- **Official repository**: `https://github.com/SUVRATECHPVTLTD/suvra-technologies`
- **Inspected accepted B08-R3 commit**: `eb4e758aabf8a3106409bf2eed4a76914d1b184f`
- **Verified CI run**: `https://github.com/SUVRATECHPVTLTD/suvra-technologies/actions/runs/48024021231`
- **Public website Worker**: `wrangler.jsonc` (`name: "www"`, `https://www.suvratech.workers.dev`, native `"not_found_handling": "single-page-application"`, zero `_redirects`).
- **Backend API Worker**: `workers/suvra-api` (local Miniflare D1 `DB` across migrations `0000`–`0005`, `22` SQLite tables, local R2 `PUBLIC_MEDIA_BUCKET` & `PRIVATE_ATTACHMENTS_BUCKET`, staging/production empty bindings and disabled activation flags).
- **Admin Console**: Isolated `/apps/admin/` compiling to `/dist-admin/` with Zero Trust RBAC (`owner` / `editor`), fail-closed prod local-dev-auth build guard, and no admin leaks in `/dist`.

---

## 3. BASELINE VERIFICATION COUNTS & REGRESSION POLICY

All historical counts (`18` Worker test files / `93` tests, Admin `19/19` tests, Root `23/23` tests, `verify-b04..b08-e2e.mjs`, `verify-browser.mjs` 58 routes, 4 Wrangler dry-runs, dependency audits) are historical B08-R3 acceptance references only. After implementing B09, re-run and independently verify every B09 and prior regression command against actual outputs in the final report.

---

## 4. MANDATORY SOURCE CODE & INFRASTRUCTURE INSPECTION

Before designing or writing backup code, inspect the live codebase:
- Root `package.json`, `wrangler.jsonc`, `.gitignore`, `.env.example`, `.github/workflows/ci.yml`, `scripts/lib/e2ePersistence.mjs`.
- Backend `workers/suvra-api/wrangler.jsonc`, `package.json`, `src/config/env.ts`, `src/db/schema/*`, `migrations/0000`–`0005`, `scripts/seed-local.ts`, R2 storage/media services, security/audit sinks, and admin endpoints.
- Admin `apps/admin/` structure, RBAC, and API client.
- Local runtime binaries (`node`, `bun`, SQLite capabilities such as `node:sqlite` / `bun:sqlite`).

---

## 5. EXISTING DOCUMENTATION REVIEW & RECONCILIATION

Inspect existing infrastructure and governance docs before coding:
- `docs/CLOUDFLARE-INFRASTRUCTURE-PLAN.md`
- `docs/FREE-TIER-COST-CONTROL.md`
- `docs/BACKEND-IMPLEMENTATION-ROADMAP.md`
- `docs/BACKEND-COMPLIANCE-GATES.md`
- `docs/DATABASE-SCHEMA-REFERENCE.md`
- `docs/DATABASE-DATA-INTEGRITY-AND-RETENTION.md`
- `docs/DATABASE-MIGRATION-GUIDE.md`
- `docs/MEDIA-STORAGE-ARCHITECTURE.md`
- `docs/MEDIA-LIFECYCLE-AND-RECONCILIATION.md`
- `docs/R2-STORAGE-COST-CONTROL.md`
- `docs/PRIVACY-AND-DATA-GOVERNANCE-PLAN.md`
- `docs/SECURITY-AND-ACCESS-CONTROL-PLAN.md`
- `docs/B08-BACKEND-IMPLEMENTATION-CHECKPOINT.md`
- `docs/B08-POST-IMPLEMENTATION-SECURITY-AUDIT-REPORT.md`

Reconcile any outdated assumptions cleanly (for example, distinguishing Suvra's internal `10 GB` safety ceiling from OCI's documented `20 GB` Always Free Standard Object Storage allowance, and reconciling B09 backup runner location vs earlier Worker Cron mentions).

---

## 6. QUOTA-RESILIENT CHECKPOINT & DOCUMENTATION DISCIPLINE

Persist progress continuously into `docs/B09-IMPLEMENTATION-REQUIREMENTS.md` and `docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md` across ten structured stages (`B09.1` through `B09.10`):
- Stage statuses: `COMPLETED`, `PARTIALLY COMPLETED`, `NOT STARTED`, `REQUIRES VERIFICATION`, `BLOCKED`.
- Update the checkpoint after every meaningful milestone and test execution.
- Keep internal docs strictly outside `public/`, `dist/`, and `dist-admin/`.

---

## 7. PROVIDER CAPABILITIES & LIMITS VERIFICATION

Verify and apply exact Cloudflare & OCI constraints without inventing live internet queries when offline (clearly separate offline documentation baseline from live online checks):
- **Cloudflare D1**: `5,000,000` rows read/day, `100,000` rows written/day, `5 GB` total storage (`500 MB`/DB, `10` DBs). D1 Time Travel (7 days on Free) restores **in-place** (overwriting database state), cannot extract isolated partial tables or off-site encrypted archives, and remote D1 `/export` uses SQL serialization/bookmarking that can block concurrent traffic temporarily.
- **Cloudflare R2**: `10 GB-month` Standard storage, `1,000,000` Class A ops/mo, `10,000,000` Class B ops/mo, **0 egress fees** (no charge to back up R2 objects off-site). Infrequent Access is not free; `MEDIA_STORAGE_TIER_POLICY="standard_only"`.
- **OCI Always Free**: Home region Object Storage Standard Tier (`20 GB` OCI Always Free allowance across Object Storage + `50,000` API requests/month). Note trial credits vs Always Free permanence: free trial expiry can suspend/delete non-Always-Free resources—Suvra must never depend on temporary trial credits or paid resources.

---

## 8. FREE-TIER LIMITS & TRIAL EXPIRY SAFETY

Explicitly guard against:
- Cloud trial expiration deleting backup vaults.
- R2 Class A/Class B overages caused by scanning/rewriting all objects unnecessarily every run.
- OCI Object Storage request exhaustion (`> 50,000` ops/mo) or paid tier/archival retrieval fees.
- Accidental remote activation in CI or local tests.

---

## 9. ZERO-COST-FIRST OWNER BUDGET POLICY & HARD CEILINGS

- Policy: `ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL`.
- Internal Suvra OCI Storage hard ceiling: `10,000,000,000` bytes (`10 GB` conservative buffer inside OCI's Always Free allowance).
  - Soft warning threshold: `7,000,000,000` bytes (`70%`).
  - Critical warning threshold: `9,000,000,000` bytes (`90%`).
- Monthly API operations internal ceiling: `25,000` operations/month (`50%` safety margin below OCI's `50,000` Always Free request/month limit).
- Storage tier: OCI Standard tier only (`no` Archive / Infrequent Access tiering overhead).
- Schedule cadence: `1` scheduled daily run + `14` daily + `4` weekly recovery points + `1` monthly restore verification drill.

---

## 10. RPO, RTO & VERIFIABLE TARGETS

- **Target RPO**: `<= 24 hours` (daily automated encrypted snapshot once remote scheduling is enabled by Owner).
- **Target RTO**: `<= 4 hours` (isolated restoration, schema check, integrity verification, security reconciliation, controlled switchover).
- Measure and report actual local elapsed snapshot, encryption, upload, verification, and isolated restore durations transparently, clearly distinguishing local benchmarks from future remote cloud network transfer times.

---

## 11. ISOLATED PORTABLE RUNNER ARCHITECTURE

- Build `tools/backup/` as an isolated, standalone TypeScript package/workspace cleanly separated from:
  - Public website (`src/`, `dist/`)
  - Public static Worker (`wrangler.jsonc`)
  - Isolated Admin Console (`apps/admin/`, `dist-admin/`)
  - Hono API request path (`workers/suvra-api/src/`)
- Never embed backup SDKs, credentials, restore routines, or backup manifests inside `dist/` or `dist-admin/`.
- Do NOT provision any OCI VM or external compute server in B09. Design `tools/backup/` to run portably via Node.js/Bun CLI locally, in CI, or on future Owner-approved scheduled automation (GitHub Actions / private OCI host behind Cloudflare Tunnel / local operator machine).

---

## 12. MODULAR COMPONENT BOUNDARIES (`tools/backup/src/`)

Separate concerns into clean, testable TypeScript modules:
1. Configuration & validation (`config.ts`)
2. Encryption & key management (`crypto.ts`, `keyManager.ts`)
3. Exclusive lock & run state persistence (`locking.ts`, `state.ts`)
4. Database snapshot & export adapters (`d1Snapshot.ts`, `d1RemoteExport.ts`)
5. R2 media source & inventory adapters (`r2Source.ts`)
6. Versioned authenticated manifests & integrity verification (`manifest.ts`, `verify.ts`)
7. Cost preflight & free-tier tracker (`costPreflight.ts`)
8. Retention planning & safe bounded pruning (`retention.ts`)
9. Storage destination adapters (`storageLocal.ts`, `storageOci.ts`)
10. Backup & safe restore orchestrators + security reconciliation (`orchestrator.ts`, `restore.ts`, `reconcile.ts`)
11. Operational status, sanitized logging, alerting interface & report generation (`status.ts`, `logger.ts`, `alerting.ts`, `report.ts`)
12. Operator CLI entrypoint (`cli.ts`)

---

## 13. EXECUTION MODES & FAIL-CLOSED REMOTE SAFEGUARDS

Support three explicit execution modes (`BACKUP_MODE`):
- `local`: Uses real local SQLite/D1 persistence (`--persist-to` or local fixture), local R2/fixture objects, and private local vault filesystem. Zero external network calls.
- `simulation`: Exercises full HTTP protocol state machines (D1 async export polling, R2 S3 ListObjectsV2 pagination, OCI PUT/GET/HEAD/DELETE with 429/5xx retries and errors) against controlled in-memory/loopback mock HTTP handlers only.
- `remote`: Disabled by default (`BACKUP_REMOTE_ENABLED=false`). Fails closed with non-zero error unless explicitly opted in AND valid non-empty endpoint/namespace/region/bucket/credentials are verified without secret leakage.

---

## 14. SANITIZED CONFIGURATION & SECRET HYGIENE

Provide sanitized configuration templates in `tools/backup/.env.example` (never containing real keys or credentials, never prefixed with `VITE_`):
- `BACKUP_MODE=local`
- `BACKUP_REMOTE_ENABLED=false`
- `BACKUP_SCHEDULE_ENABLED=false`
- `BACKUP_RETENTION_ENABLED=false`
- `BACKUP_STORAGE_PROVIDER=local`
- `BACKUP_ENCRYPTION_KEY_ID=suvra-backup-key-v1`
- `BACKUP_MAX_STORAGE_BYTES=10000000000`
- `BACKUP_MAX_MONTHLY_REQUESTS=25000`
- `BACKUP_MAX_RUN_BYTES=268435456`
- `BACKUP_MAX_OBJECTS_PER_RUN=2000`
- `BACKUP_MAX_CONCURRENT_TRANSFERS=3`
- `BACKUP_MAX_RETRIES=3`

Enforce strict `.gitignore` rules so `tools/backup/.env*`, local vaults, temporary snapshots, `.sqlite`, `.bak`, `.key`, and keystores are never tracked in Git.

---

## 15. CONSISTENT D1 SNAPSHOT STRATEGY (LOCAL SQLITE)

Implement transactional, WAL-safe local D1 SQLite snapshot capture:
- Locate local Wrangler/Miniflare D1 SQLite file inside an explicit isolated `--persist-to` / `--d1-sqlite` path (refusing unsafe workspace `.wrangler/state` modifications during verification/tests unless explicitly read-only inspected, never writing into default `.wrangler/state`).
- Produce a point-in-time consistent binary SQLite snapshot (`VACUUM INTO` into restricted `0o700` staging directory) plus deterministic canonical SQL/table metadata summary & SHA-256 hashes, handling WAL journal cleanly without partial torn reads.

---

## 16. REMOTE CLOUDFLARE D1 ASYNC EXPORT ADAPTER (DISABLED DEFAULT)

Provide a protocol-accurate disabled remote Cloudflare D1 Export API adapter (`d1RemoteExport.ts`):
- Follows Cloudflare's `/accounts/{accountId}/d1/database/{databaseId}/export` async start -> poll bookmark/status -> signed download URL flow.
- Enforces bounded poll attempts, total timeout ceiling, bounded retries on transient `429`/`5xx`, response size guardrails, and **never logs signed R2/export download URLs** in stdout, stderr, manifests, or logs.
- Clearly documents the remote D1 export write/request blocking window in the D1 Backup Guide so operators schedule runs during off-peak UTC (`20:30 UTC` / `02:00 IST`).
- Refuses execution unless `BACKUP_MODE=remote` AND `BACKUP_REMOTE_ENABLED=true`.

---

## 17. COMPLETE D1 SCHEMA COVERAGE (22 TABLES) & TRANSIENT CLASSIFICATION

Inspect and account for all `22` normalized tables across migrations `0000`–`0005`:
- **Business-Critical Core**: `enquiries`, `enquiry_notifications`, `pricing_configs`, `pricing_revisions`, `cms_articles`, `cms_article_revisions`, `cms_case_studies`, `cms_case_study_revisions`, `client_authorizations`, `media_assets`, `ai_knowledge_entries`, `ai_knowledge_revisions`, `assistant_config`, `admin_identities`, `audit_logs`, `storage_usage_counters`.
- **Transient / Operational State** (backed up in consistent snapshot for point-in-time state, flagged transparently for restore reconciliation): `idempotency_keys`, `media_upload_sessions`, `assistant_budget_reservations`, `assistant_session_windows`, `assistant_usage_logs`, `assistant_circuit_breaker`.
- Verify zero raw chat user prompt/transcript tables exist (consistent with B07 Zero-PII rule).

---

## 18. SCHEMA MIGRATION PRESERVATION & FINGERPRINTING

Every backup snapshot and manifest must record:
- Applied `d1_migrations` rows and ordered SHA-256 checksums of `workers/suvra-api/migrations/*.sql`.
- `sqlite_master` schema DDL fingerprint and exact `22`-table verification.
- Per-table row counts and deterministic canonical table content digests (computed without leaking raw PII into unencrypted manifests).
- Backup format version (`formatVersion`) and source git commit metadata (when explicitly provided or safely read).
- Note metadata storage: Operational backup metadata and state live **outside** application D1 inside the isolated backup state store so backups never bloat D1 row quotas or depend on D1 availability during disaster recovery.

---

## 19. R2 MEDIA SOURCE COVERAGE & SCOPE ISOLATION

Back up both R2 storage scopes independently with strict separation:
1. `public_cms`: Approved public article/case-study/portfolio visuals (`cms_article_cover`, `cms_case_study_visual`, `cms_portfolio_asset`).
2. `private_attachments`: Confidential client authorization evidence and attachments (`client_authorization_evidence`, `private_client_attachment`, `private_admin_document`).

Source adapters support local Miniflare R2 (`--persist-to/v3/r2` + object store mapping) / structured local fixture R2 trees, and a disabled simulated/remote S3-compatible R2 client requiring read-only least-privilege credentials in production.

---

## 20. BOUNDED PAGINATED R2 INVENTORY & HASH VERIFICATION

- Paginate R2 object listings using `continuationToken` and bounded page sizes (`maxKeys <= 250`) without loading entire bucket object payloads into memory at once.
- Never rely on S3 `ETag` as equivalent to SHA-256 (multipart or provider ETags can differ); stream object bytes and verify actual cryptographic SHA-256 digests against D1 `media_assets.sha256` where available.

---

## 21. B06 MEDIA LIFECYCLE & QUARANTINE INTEGRITY IN BACKUPS

Never weaken B06 security controls:
- Exclude `quarantined` (`lifecycle_status = 'quarantined'`), `rejected`, unverified quarantine keys (`quarantine/...`), expired upload sessions, and `deleted` objects from routine public restore sets by default (record inventory counts cleanly while respecting quarantine boundaries).
- Preserve `withdrawn` and `private_attachments` classification metadata so a restored asset NEVER silently promotes a `withdrawn`, `quarantined`, or `private_attachments` object into public serving.

---

## 22. D1 ↔ R2 CROSS-CONSISTENCY VERIFICATION

Compute backup window UTC start/end timestamps (`startedAt`, `completedAt`) and cross-check D1 `media_assets` (`approved` / `in_review` / `validated` / `withdrawn`) against R2 inventory:
- Detect missing R2 blobs referenced by active D1 rows.
- Flag unexpected orphan blobs or size/SHA-256 mismatches.
- Explicitly mark runs as `incomplete` if an unrecoverable consistency anomaly occurs (unless configured audit-only flags record explicit discrepancies safely).

---

## 23. VAULT-SCOPED CONTENT-ADDRESSED INCREMENTAL DEDUPLICATION

Implement bandwidth- and storage-saving deduplication for unchanged media objects without weakening security or privacy:
- Scope deduplication cleanly **within each destination vault and bucket scope** (`public_cms` separate from `private_attachments` — never share object references across scopes).
- Reuse previously uploaded & verified encrypted chunk/object artifacts in the destination vault when source object SHA-256 + byte size + scope + keyId match an existing verified recovery point, referencing only opaque encrypted vault object IDs (`enc/<scope>/<opaqueId>.bin`) in versioned manifests — never leaking original filenames or plaintext hashes in public/unencrypted paths.
- Track reference counts across retained recovery points so pruning NEVER deletes a deduplicated encrypted blob still referenced by another active snapshot.

---

## 24. CLIENT-SIDE AUTHENTICATED ENCRYPTION (AES-256-GCM)

Use Node's native FIPS-aligned `node:crypto` (`aes-256-gcm`) without heavy external crypto bloat:
- **CSPRNG**: Generate unique 96-bit (12-byte) IV/nonces per encryption operation via `crypto.randomBytes(12)` (and `32`-byte master keys validated strictly as 256-bit).
- **Compression before encryption**: Apply `zlib` (`gzip` / `deflate`) compression prior to AES-256-GCM encryption for compressible SQL/JSON artifacts (record `compression: 'gzip' | 'none'` cleanly inside authenticated AAD/header).
- **Versioned envelope & Chunked streaming**:
  - Single-envelope format (`v1`) and chunked streaming format (`v1-chunked`) for large database/media payloads so memory stays bounded.
  - Bind **AAD** (Additional Authenticated Data) per chunk/artifact (`suvra-b09|v1|<artifactId>|<keyId>|<scope>|<chunkIndex>|<isFinal>`), ensuring authentication tag verification immediately rejects bit flips, ciphertext tampering, wrong keys, truncation (missing trailing final chunk), chunk reordering, or cross-artifact substitution.

---

## 25. KEY MANAGEMENT, ROTATION & CUSTODY SEPARATION

- Explicit `keyId` tagged in every encrypted envelope and manifest (`BACKUP_ENCRYPTION_KEY_ID`).
- Support multi-key keystores (in-memory or external restricted file `0o600` outside repository/backups) allowing decryption of historical recovery points encrypted under older `keyId`s during key rotation while encrypting new backups with the active `keyId`.
- Fail cleanly with an explicit actionable error if a requested `keyId` is missing or malformed.
- Enforce **separate custody**: Never store encryption keys or keystores inside the backup destination vault, `.wrangler/`, `dist/`, `dist-admin/`, Git, logs, or unencrypted manifests.

---

## 26. RESTRICTED TEMPORARY PLAINTEXT STAGING & CLEANUP

- Stage temporary plaintext snapshots/decrypted restore buffers exclusively inside dedicated private temp directories created with `0o700` permissions (and files `0o600`), verifying the directory is not a symlink and not world-writable.
- Zero/unlink staging files deterministically in `try / finally` blocks even on aborted, cancelled, or failing runs.

---

## 27. VERSIONED BACKUP & INTEGRITY MANIFEST FORMAT

Every recovery point generates a structured versioned manifest (`manifestFormatVersion: '1.0.0'`):
- `backupId`, `runId`, `mode`, `createdAt`, `completedAt`, `rpoWindowUtc`, `sourceGitCommit`.
- D1 section: migration list + checksums, schema fingerprint hash, encrypted D1 snapshot opaque object ID + SHA-256 of ciphertext + plaintext digest + byte counts + `keyId` + chunk metadata, sanitized table counts/classification summary.
- R2 section: `public_cms` & `private_attachments` object inventories referencing encrypted opaque object IDs, scopes, byte sizes, verification flags, dedupe reuse counts, and D1↔R2 consistency status.
- Cost & runtime telemetry: total encrypted bytes, reused bytes, estimated storage & request usage.

---

## 28. MANIFEST AUTHENTICITY & CONFIDENTIALITY PROTECTION

- Protect sensitive inventory details (such as original customer enquiry emails/notes or private attachment filenames) from plaintext exposure: sensitive inventory details are encrypted inside the payload / authenticated envelope, never exposed unencrypted in filenames, object keys, or public summaries.
- Sign/authenticate the versioned manifest with HMAC-SHA256 / AES-GCM authentication bound to the key custody scheme so manifest tampering, rollback/substitution of object entries, or checksum edits are deterministically detected and rejected during verification and restore.

---

## 29. PRIVATE LOCAL STORAGE DESTINATION ADAPTER

Implement a real filesystem destination adapter (`storageLocal.ts`) storing encrypted artifacts in a private local vault directory:
- Uses opaque encrypted artifact paths (`vault/objects/<opaqueId>.enc`, `vault/manifests/<backupId>.manifest.json`).
- Strict path confinement (`path.resolve` + trailing separator check) and symlink rejection on every read/write/delete.
- Atomic writes (stage `.tmp` -> fsync/close -> atomic rename) so partial crashes never corrupt verified artifacts.

---

## 30. DISABLED OCI OBJECT STORAGE ADAPTER & PROTOCOL SIMULATION

Implement a clean OCI Object Storage destination adapter (`storageOci.ts`) targeting proposed private Standard-tier bucket `suvra-encrypted-backups`:
- Strictly disabled by default (`BACKUP_REMOTE_ENABLED=false`).
- Validates OCI region (`ap-mumbai-1`, `ap-hyderabad-1`, etc. allowlisted format), tenancy namespace format, bucket name (`suvra-encrypted-backups` or validated identifier), and HTTPS OCI Object Storage S3-compatible / native REST endpoints — **explicitly rejecting arbitrary/non-OCI URLs, plain HTTP, loopback/private SSRF targets**.
- Protocol-verified in `simulation` mode against realistic mock HTTP endpoints supporting `PUT`, `GET`, `HEAD`, `DELETE`, rate-limit (`429`), transient `503` retries, and `401`/`403` fail-fast errors.
- Routine backup runner uses least-privilege write/read-verify credentials without routine public ACLs or unrestricted delete permissions (pruning remains separately gated).

---

## 31. LEAST-PRIVILEGE CLOUD CREDENTIAL & ROLE SEPARATION

Document and model strict separation across:
1. Routine backup producer role (`ObjectWriter` / read-only D1 & R2 + write-only encrypted backup prefix; cannot delete verified recovery points).
2. Maintenance retention pruner role (explicitly gated by `BACKUP_RETENTION_ENABLED=true`).
3. Emergency Owner restore operator (interactive CLI + explicit confirmation, separate key custody from cloud storage credentials).

---

## 32. EXPLICIT RUN STATE MACHINE

Persist deterministic backup run lifecycle states in the isolated operational state store:
- `planned` -> `preflight_passed` -> `running` -> `snapshot_created` -> `encrypted` -> `uploaded` -> `verification_pending` -> `verified`
- Terminal non-success states: `failed`, `incomplete`, `skipped_budget`, `cancelled`.
- Enforce valid transition checks and atomic file replacement on every state update.

---

## 33. CONCURRENT RUN LOCKING & STALE LOCK RECOVERY

Implement exclusive file-based locking (`locking.ts`):
- Atomic exclusive lock creation (`wx` flag) recording `lockId`, `runId`, `pid`, `hostname`, `acquiredAt`, `ttlMs`.
- Active non-expired lock blocks concurrent `backup` or `prune` execution cleanly.
- Expired stale locks (beyond configurable `staleTtlMs` when owner process is dead/stale) recover safely with explicit audit telemetry rather than hanging forever.

---

## 34. IDEMPOTENCY & INTERRUPTED UPLOAD RECOVERY

- Never overwrite an already `verified` `backupId` recovery point.
- Generate deterministic/unique run keys cleanly; if an upload outcome is uncertain or interrupted mid-run, treat the artifact as unverified, run an idempotent existence/checksum `HEAD` check where supported, or clean/re-stage safely without corrupting prior verified backups.

---

## 35. BOUNDED CONCURRENCY, MEMORY & BANDWIDTH LIMITS

Enforce hard configurable ceilings from Section 14 (`BACKUP_MAX_RUN_BYTES`, `BACKUP_MAX_OBJECTS_PER_RUN`, `BACKUP_MAX_CONCURRENT_TRANSFERS`, chunk sizes, request timeouts) so backup execution cannot exhaust memory, trigger unbounded class A/B billing spikes, or spin indefinitely.

---

## 36. COST PREFLIGHT & ZERO-SURPRISE BUDGET GUARDRAILS

Before starting any backup or upload:
- Query current vault byte utilization + monthly operation counter + conservative upload projection (accounting for `1` retry margin and overlapping daily retention).
- **Fail closed** (`skipped_budget`) if:
  - Vault storage + projected bytes exceed `BACKUP_MAX_STORAGE_BYTES` (`10,000,000,000` B).
  - Monthly API requests + projected requests exceed `BACKUP_MAX_MONTHLY_REQUESTS` (`25,000`).
  - Run payload exceeds `BACKUP_MAX_RUN_BYTES` (`268,435,456` B / `256 MiB`) or object count exceeds `BACKUP_MAX_OBJECTS_PER_RUN` (`2,000`).
  - Budget/usage tracking state is corrupt or unavailable in strict preflight.
- Emit explicit warning banners at `70%` (`7 GB`) and critical alerts at `90%` (`9 GB`).

---

## 37. RETENTION PLANNER (14 DAILY / 4 WEEKLY) & SAFE BOUNDED PRUNING

- Retention schedule: keep the latest **`14` daily** recovery points and **`4` weekly** recovery points evaluated deterministically in UTC while formatting operator schedules cleanly with IST (`Asia/Kolkata`, `UTC+05:30`) context.
- **Safety invariants**:
  - **NEVER** delete the last remaining `verified` recovery point regardless of age.
  - **NEVER** delete an encrypted blob/chunk still referenced by any retained recovery point (reference-counted dedupe safety).
  - Default `prune` to **`dry-run`**; actual deletion requires explicit `--execute` AND `BACKUP_RETENTION_ENABLED=true` (when remote/retention pruning is intentionally authorized), and executes in bounded batches.
  - Do NOT configure OCI Object Lock / WORM immutability in B09 (document future Owner decision cleanly without creating paid/irreversible cloud locks).

---

## 38. AUTOMATED SCHEDULING PREPARATION (DISABLED DEFAULT)

- Target daily schedule: **`02:00 IST` (`20:30 UTC` previous day)** to minimize load during Indian business hours and respect D1 export maintenance window.
- Provide disabled-by-default workflow/cron template examples (`BACKUP_SCHEDULE_ENABLED=false`) in documentation/config without enabling live automated cloud cron triggers in `.github/workflows/ci.yml`.

---

## 39. FOUR-LEVEL VERIFICATION MODEL

Explicitly distinguish and track four separate assurance levels across manifests, state, status, and CLI output:
1. `uploaded` (`Upload confirmed` — ciphertext blobs written and byte-size checked).
2. `integrity_verified` (`Integrity verified` — manifest authenticity/HMAC, ciphertext SHA-256, AES-256-GCM decryption test, and D1/R2 checksum verification passed **without modifying target production state**).
3. `restore_tested` (`Restore tested` — isolated non-production restore completed, SQLite `PRAGMA integrity_check` + migration verification + table/row counts + decrypted R2 SHA-256 checks passed).
4. `fully_recoverable` (`Fully recoverable` — both integrity verification AND isolated restore drill + post-restore security reconciliation succeeded within RPO/RTO window).

---

## 40. FAILURE HANDLING, BACKOFF & PERMANENT VS TRANSIENT CLASSIFICATION

- Bounded exponential backoff with jitter capped at `BACKUP_MAX_RETRIES` (`default 3`) for transient errors (`429`, `502`, `503`, `504`, `ETIMEDOUT`, `ECONNRESET`).
- Fail fast without wasted retries on permanent errors (`400`, `401`, `403`, wrong key ID, ciphertext auth failure, path traversal violation, budget overflow, schema mismatch).

---

## 41. OPERATIONAL STATUS SUMMARY & READ-ONLY ADMIN INTEGRATION ANALYSIS

Evaluate whether exposing a read-only non-sensitive backup readiness summary inside the Admin Console (`apps/admin`) is cleanly justified:
- **Requirement**: Zero fake data, zero raw backup downloads, zero 1-click production DB overwrite buttons, strict Owner-only RBAC (Editors denied `403`), and clean separation from `/dist`.
- In `tools/backup`, always expose deterministic sanitized `status` and `report` outputs derived strictly from the real local backup operational state store. Any Admin Console indicator, if added, must read strictly from a genuine sanitized Owner-only API / local status contract with no fabricated metrics; otherwise document clearly why backup execution stays isolated to operator CLI (`tools/backup/`) rather than Worker runtime.

---

## 42. SANITIZED AUDIT EVENTS & LOCAL ALERT INTERFACE

Emit structured, secret-free JSON/CLI audit events and alerting hooks (`alerting.ts`):
- Local/JSONL alert sink supporting `BACKUP_STARTED`, `BACKUP_COMPLETED`, `BACKUP_FAILED`, `BACKUP_SKIPPED_BUDGET`, `BACKUP_VERIFY_PASSED`, `BACKUP_VERIFY_FAILED`, `BACKUP_RESTORE_DRILL_PASSED`, `BACKUP_RETENTION_PLANNED`, `BACKUP_PRUNED`, `STORAGE_WARNING_70`, `STORAGE_CRITICAL_90`.
- Strictly **no** external email SMTP calls, WhatsApp dispatches, or live notification webhooks executed in B09. Zero secrets, tokens, signed URLs, or customer PII in logs/alerts.

---

## 43. SANITIZED LOGGING GUARANTEES

`logger.ts` automatically scrubs known sensitive patterns (`token`, `secret`, `key`, `authorization`, `x-amz-`, signed URL query parameters `X-Amz-Signature`, `Signature=`, private emails/notes) before emitting logs.

---

## 44. SAFE DISASTER RECOVERY RESTORE WORKFLOW (ISOLATED TARGETS ONLY)

Implement a 12-step safe restore orchestrator (`restore.ts`) targeting **strictly isolated non-production directories**:
1. Validate restore target directory safety (path normalization, ancestry, symlink, permission checks).
2. Enforce explicit restore confirmation flag (`--confirm-isolated-restore`) and lock check.
3. Verify backup manifest authenticity & key availability before extracting.
4. Create restricted `0o700` staging dir.
5. Fetch & decrypt manifest payload and verify expected formatVersion & schema version.
6. Verify D1 ciphertext integrity & AES-256-GCM decrypt + decompress DB snapshot into staging.
7. Run SQLite `PRAGMA integrity_check` and `PRAGMA foreign_key_check` on restored SQLite snapshot.
8. Verify `d1_migrations` (`0000`–`0005` + checksums) and all `22` required tables exist; compute post-restore table fingerprint matching manifest.
9. Restore eligible R2 objects per scope (`public_cms`, `private_attachments`) verifying decrypted SHA-256 against manifest and B06 lifecycle rules (excluding quarantined/rejected by default unless explicitly audited; preserving `withdrawn` / `private` flags).
10. Execute mandatory **Post-Restore Security Reconciliation** (`reconcile.ts`).
11. Write clean restore verification receipt/report updating backup verification level (`restore_tested` / `fully_recoverable` when complete).
12. Clean up staging temp buffers deterministically in `finally`.

---

## 45. RESTORE TARGET PATH SAFETY & SYMLINK DEFENSE (B08-R3 ALIGNED)

Restore target validation MUST fail closed if target path:
- Resolves to or inside `.wrangler`, `.wrangler/state`, `workers/suvra-api/.wrangler`, repo root `.`, `src/`, `apps/`, `workers/`, `public/`, `dist/`, `dist-admin/`, `tools/`, or any filesystem root (`/`, `os.homedir()`).
- Equals an existing non-empty directory unless explicitly created/marked as an isolated restore target (`--allow-empty-target` or fresh directory).
- Contains any symlink along the target directory or staging path (`lstatSync().isSymbolicLink()`).
- Escapes root containment via `..` traversal in restored object keys.

---

## 46. POST-RESTORE SECURITY RECONCILIATION

After restoring D1/R2 into a staging/recovery database (`reconcile.ts`):
- Preserve deactivated `admin_identities` (`is_active = 0` stays `0`; never re-activate revoked admins).
- Preserve revoked/expired `client_authorizations` and ensure any case studies lacking active authorization are unpublished if inconsistent.
- Ensure `assistant_config.ai_backend_enabled = 0` (fail-closed AI kill-switch default on recovery unless explicitly preserved under documented override flag, safe default forces kill-switch `0` and marks transient `assistant_budget_reservations` / `assistant_session_windows` expired/settled cleanly).
- Expire or fence stale in-flight `idempotency_keys` (`status = 'in_progress'`) and stale `media_upload_sessions` (`upload_status = 'initiated'`) and neutralize/suppress replay of stale `pending` `enquiry_notifications` outbox entries (`skipped` with reconciliation note `post_restore_reconciled`) so restoring an old snapshot NEVER double-emails customers or founders!
- Emit an explicit reconciliation summary ledger.

---

## 47. D1 TIME TRAVEL RUNBOOK VS FULL DR RUNBOOK

Document in `docs/DISASTER-RECOVERY-RUNBOOK.md`:
- When Cloudflare D1 Time Travel (`<= 7` days, in-place overwrite) is appropriate vs when off-site encrypted B09 restore is mandatory (accidental drop + >7 days, R2 corruption, compromised Cloudflare account, multi-service rollback, migration error).
- 12 concrete DR scenarios with exact commands, verification gates, and expected RTO steps.

---

## 48. PRIVACY & DPDP ACT ERASURE RECONCILIATION

Document in `docs/BACKUP-THREAT-MODEL.md` and `docs/PRIVACY-AND-DATA-GOVERNANCE-PLAN.md` how India's DPDP Act erasure requests (`enquiries.deletion_requested_at` / retention expiry) interact with immutable 14-day/4-week encrypted backups:
- Maintain a secure deletion/suppression ledger (or re-apply recorded erasures during Post-Restore Security Reconciliation) so previously erased enquiries are NOT silently resurrected after a disaster recovery restore, while backups expire naturally within the bounded `<= 28–31` day retention window.

---

## 49. BACKUP & DR THREAT MODEL (15 CONCRETE RISKS)

Document at least 15 explicit backup/DR threats & technical mitigations in `docs/BACKUP-THREAT-MODEL.md` (credential compromise, ciphertext tampering, chunk truncation/reordering, nonce reuse, key loss, backup bucket public exposure, PII leak in manifests/logs, SSRF via custom endpoint URLs, path traversal/Zip-Slip on restore, symlink attacks, stale restore resurrecting revoked admins/erased PII/queued alerts, runaway R2/OCI billing, trial-expiry wipeout, concurrent lock race, silent backup corruption).

---

## 50. B08-R3 SECURITY INVARIANTS PRESERVATION

Preserve all B08-R3 security fixes:
- Isolated E2E persistence (`scripts/lib/e2ePersistence.mjs` — never mutating `.wrangler/state`).
- Fail-closed production Admin build guard (`VITE_ENABLE_LOCAL_DEV_AUTH=true` blocked in prod).
- Output directory containment, symlink checks, session abort hygiene, CSV formula neutralization.

---

## 51. B07 AI COST & FREEZE PRESERVATION

Preserve `assistant_config.ai_backend_enabled = 0`, `ENABLE_ASSISTANT_AI = "false"`, `VITE_ENABLE_ASSISTANT_AI = "false"`, `500` req/day & `8,000` Neurons/day caps, and zero transcript storage.

---

## 52. PUBLIC WEBSITE & ROUTING PRESERVATION

Preserve root `wrangler.jsonc` (`name: "www"`, `https://www.suvratech.workers.dev`, `"not_found_handling": "single-page-application"`, zero `_redirects`), `58` verified public routes, `53` SEO URLs, and zero bundle leakage into `dist/` or `dist-admin/`.

---

## 53. WORKSPACE & PACKAGE BOUNDARY RULES

Keep `tools/backup/` self-contained with its own `package.json`, `tsconfig.json`, tests, and `.env.example`. Do not add backup runtime dependencies to root `/package.json`, `/apps/admin/package.json`, or `/workers/suvra-api/package.json`.

---

## 54. GITHUB & REPOSITORY SAFETY

- Never commit `.sqlite`, `.db`, `.bak`, `.age`, `.pem`, `.key`, local backup vaults, or filled `.env` secrets.
- Never push, force-push, merge branches, or open PRs automatically.

---

## 55. REQUIRED OPERATOR CLI COMMANDS (`tools/backup`)

Expose clean, scriptable CLI subcommands supporting `--json` structured output and exit codes:
1. `validate-config`
2. `preflight`
3. `backup` (`--mode local|simulation`, `--persist-to`, `--vault`, `--key-file`, `--json`)
4. `list`
5. `verify` (`--backup-id`, `--vault`, `--key-file`, `--deep`)
6. `restore` (`--backup-id`, `--target`, `--confirm-isolated-restore`, `--reconcile`)
7. `retention-plan` (`--now`, `--json`)
8. `prune` (`--dry-run` default / `--execute` gated by `BACKUP_RETENTION_ENABLED=true`)
9. `status`
10. `report`

---

## 56. SYNTHETIC TEST DATA & FIXTURE ISOLATION

Tests and E2E scripts must generate clean synthetic data inside `os.tmpdir()` disposable directories with explicit cleanup, never touching `.wrangler/state`, `public/`, `dist/`, or real user files.

---

## 57. UNIT TEST COVERAGE (`tools/backup/tests/`)

Cover all core invariants thoroughly:
- Config validation (bad URLs, SSRF host blocking, remote disabled fail-closed, secret hygiene).
- AES-256-GCM encryption/decryption (tampered ciphertext, wrong key, wrong AAD, chunk truncation, chunk reordering, compression round-trip, multi-key rotation, missing key error).
- Manifest authenticity verification (HMAC/tamper rejection, object substitution detection, no PII plaintext leak).
- Exclusive locking & stale lock recovery.
- Cost preflight fail-closed checks (storage ceiling, request ceiling, run size limit, 70%/90% alerts).
- Retention planner (14 daily / 4 weekly boundary cases, UTC/IST boundary, preserving last verified backup, shared content-addressed dedupe reference protection, dry-run default).
- Path traversal & symlink rejection on local vault & restore targets (`.wrangler/state`, repo dirs, symlinks).
- Post-restore security reconciliation (disabled admin stays 0, revoked auth unpublished, AI kill-switch 0, pending outbox notifications suppressed).

---

## 58. LOCAL INTEGRATION & ISOLATED MINIFLARE/SQLITE TESTS

Verify full end-to-end backup -> tamper test -> incremental dedupe run -> restore -> schema/row/SHA-256/fingerprint comparison against real local migrated + seeded D1 SQLite databases (all `6` migrations `0000`–`0005`, `22` tables) and real local R2 scopes (`public_cms` & `private_attachments`).

---

## 59. REMOTE HTTP PROTOCOL SIMULATION TESTS

Verify disabled `remote` adapters (`d1RemoteExport.ts`, `r2Source.ts`, `storageOci.ts`) against local HTTP mock servers / fetch interceptors covering:
- D1 async export polling (`active` -> `complete` -> signed URL download) + signed URL redaction from logs.
- R2 paginated `ListObjectsV2` continuation tokens across multiple pages.
- OCI Object Storage multipart/single `PUT`, `GET`, `HEAD`, `DELETE`, `429` Retry-After backoff, `503` transient retries, and `401`/`403` fail-fast handling.

---

## 60. B09 DEDICATED E2E VERIFICATION SUITE (`scripts/verify-b09-e2e.mjs` — 30 SCENARIOS)

Create and execute `scripts/verify-b09-e2e.mjs` validating all **30 end-to-end scenarios**:
1. Default `.wrangler/state` SHA-256 fingerprint captured before run (sentinel check).
2. `validate-config` passes on sanitized local config & rejects malformed/remote-enabled misconfigs.
3. Preflight fails closed when simulated storage/request budget exceeded (`skipped_budget`).
4. Preflight emits 70% warning / 90% critical alerts accurately.
5. Isolated disposable `--persist-to` D1 migrated (`0000`–`0005`) & seeded (`22` tables) + synthetic enquiries/media/CMS/revocations inserted.
6. Local R2 synthetic fixture populated (`public_cms` approved, `quarantined`, `withdrawn`, and `private_attachments` docs).
7. Concurrent lock test blocks second overlapping `backup` run while lock is active.
8. Stale expired lock recovers safely and audits event.
9. First full backup creates encrypted D1 snapshot, encrypted manifests, and opaque vault blobs (`verified`).
10. Secret/PII leak scan on backup logs, alerts, unencrypted manifests, and vault paths returns zero leaks.
11. Decryption with wrong key ID / wrong key fails cleanly.
12. Ciphertext bit-flip tamper check rejected by `verify`.
13. Chunk truncation / reordering tamper test rejected.
14. Manifest JSON tamper test rejected by manifest authentication.
15. Second incremental backup reuses verified encrypted unchanged R2 blobs (vault-scoped dedupe verified, `public_cms` & `private_attachments` isolated).
16. Simulated interrupted run marks `incomplete` cleanly and cleans staging `0o700` temp directory without corrupting first verified backup.
17. Simulation mode HTTP protocol test succeeds (D1 export poll + R2 paginated list + OCI retries).
18. `list` & `status` commands report accurate recovery points and 4-level assurance states (`uploaded`, `integrity_verified`, `restore_tested`, `fully_recoverable`).
19. `retention-plan` accurately calculates 14 daily / 4 weekly UTC retention sets.
20. `prune` defaults strictly to `dry-run` and never deletes last verified backup or shared referenced deduplicated blobs.
21. Restore rejects `.wrangler/state`, repo root, `dist/`, `dist-admin/`, non-empty protected dirs, and symlinks.
22. Safe isolated restore succeeds into fresh clean target directory.
23. Restored SQLite passes `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `0000`–`0005` migrations, and `22` table checks.
24. Restored D1 data matches source table counts and deterministic row/content fingerprints.
25. Restored R2 `public_cms` & `private_attachments` match original SHA-256 digests while preserving quarantine/withdrawn/private exclusions.
26. Post-restore security reconciliation verifies deactivated admin remains `is_active = 0`, revoked authorization case study stays unpublished, AI kill-switch `ai_backend_enabled = 0`, and stale `pending` notifications are marked `skipped` (`post_restore_reconciled`).
27. `verify` after restore drill upgrades/confirms `restore_tested` / `fully_recoverable` assurance status.
28. Staging temp directories verified empty/cleaned after success and failure runs.
29. `dist/` and `dist-admin/` production build isolation check confirms zero backup code, keys, manifests, or docs leaked.
30. Final default `.wrangler/state` SHA-256 sentinel check confirms zero mutation; all disposable temp artifacts cleaned.

---

## 61. FULL CROSS-PHASE REGRESSION VERIFICATION

Re-run and verify all prior project suites pass alongside B09:
- `bun run --cwd workers/suvra-api cf-typegen && bun run --cwd workers/suvra-api typecheck && bun run --cwd workers/suvra-api test`
- `bun run --cwd apps/admin lint && bun run --cwd apps/admin test && bun run --cwd apps/admin build`
- Negative admin prod auth guard check (`VITE_ENABLE_LOCAL_DEV_AUTH=true NODE_ENV=production bun run --cwd apps/admin build`)
- Root `bun run lint && bun test src/__tests__ && bun run build`
- `node scripts/verify-b04-e2e.mjs` through `node scripts/verify-b09-e2e.mjs`
- `node scripts/verify-browser.mjs` (`58` routes)
- All 4 Wrangler `--dry-run` checks (no remote deploys)
- `bun audit` checks across root, admin, worker, and `tools/backup`.

---

## 62. CI WORKFLOW INTEGRATION (`.github/workflows/ci.yml`)

Add an isolated `verify-backups` job to `.github/workflows/ci.yml` running B09 typecheck, unit/integration/simulation tests, confidential bundle isolation checks, and dependency checks without deploying remotely or using real cloud secrets.

---

## 63. DEPENDENCY SECURITY & SUPPLY-CHAIN AUDIT

Prefer zero/minimal third-party dependencies in `tools/backup/` (relying on built-in `node:crypto`, `node:zlib`, `node:fs`, `node:sqlite`). Run `bun audit` across root, `apps/admin`, `workers/suvra-api`, and `tools/backup`, accurately documenting exact advisories (`esbuild@0.18.20` and `ws@8.21.0` dev-only advisories in `workers/suvra-api` if unchanged).

---

## 64. DOCUMENTATION CONSOLIDATION & EXISTING DOC UPDATES

Update `docs/CLOUDFLARE-INFRASTRUCTURE-PLAN.md`, `docs/FREE-TIER-COST-CONTROL.md`, and `docs/BACKEND-IMPLEMENTATION-ROADMAP.md` cleanly to distinguish Suvra's internal `10 GB` conservative backup vault limit from OCI's documented `20 GB` Always Free Object Storage allowance, and reflect local B09 runner implementation accurately.

---

## 65. B09 STAGE BREAKDOWN (`B09.1` – `B09.10`)

1. `B09.1`: Save B09 requirements & checkpoint, inspect source/schema/migrations/docs, finalize architecture & runtime design.
2. `B09.2`: Create isolated `tools/backup/` workspace, sanitized `.env.example`, config validator, and `.gitignore` protections.
3. `B09.3`: Implement AES-256-GCM streaming/chunked encryption, compression, multi-key manager, and `0o700` staging safety.
4. `B09.4`: Implement local D1 SQLite WAL-safe snapshot, schema/migration fingerprinting, and disabled D1 async remote export adapter.
5. `B09.5`: Implement R2 paginated inventory, consistency checker, vault-scoped deduplication, and authenticated manifests.
6. `B09.6`: Implement private local storage destination, disabled OCI adapter + simulation, run state machine, locking, cost preflight, and retention/pruning.
7. `B09.7`: Implement 12-step safe isolated restore, path/symlink defense, post-restore security reconciliation, alerting, status, and CLI.
8. `B09.8`: Write unit, integration, and HTTP remote simulation tests in `tools/backup/tests/`.
9. `B09.9`: Implement & execute `scripts/verify-b09-e2e.mjs` (30 scenarios), extend CI, and run full B04–B09 regressions & audits.
10. `B09.10`: Complete all 15 B09 docs, update existing docs & walkthrough, run final build/lint/hygiene verification, and deliver the 45-point report.

---

## 66. REQUIRED CLEANUP & WORKSPACE HYGIENE

Remove any temporary Wrangler dry-run output directories, test temp folders, or stray staging files before finishing, verifying `git status` contains zero `.sqlite`, `.db`, `.key`, `.bak`, or real `.env` files.

---

## 67. REQUIRED 15 B09 DOCUMENTATION DELIVERABLES (`docs/`)

Create and verify all `15` B09 documentation files outside `public/`, `dist/`, and `dist-admin/`:
1. `docs/B09-IMPLEMENTATION-REQUIREMENTS.md`
2. `docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md`
3. `docs/B09-BACKUP-IMPLEMENTATION-REPORT.md`
4. `docs/BACKUP-AND-DISASTER-RECOVERY-ARCHITECTURE.md`
5. `docs/BACKUP-CONFIGURATION-REFERENCE.md`
6. `docs/D1-BACKUP-AND-RESTORE-GUIDE.md`
7. `docs/R2-BACKUP-AND-RESTORE-GUIDE.md`
8. `docs/OCI-BACKUP-INTEGRATION-PLAN.md`
9. `docs/BACKUP-ENCRYPTION-AND-KEY-MANAGEMENT.md`
10. `docs/BACKUP-RETENTION-AND-COST-CONTROL.md`
11. `docs/BACKUP-THREAT-MODEL.md`
12. `docs/DISASTER-RECOVERY-RUNBOOK.md`
13. `docs/BACKUP-RESTORE-VERIFICATION-REPORT.md`
14. `docs/B09-TEST-EXECUTION-REPORT.md`
15. `docs/BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md`

---

## 68. REQUIRED B09 CHECKPOINT METADATA

`docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md` must record:
- Requirements version (`B09-R1 Consolidated Edition`).
- Total requirements sections (`75`).
- Starting baseline commit (`eb4e758aabf8a3106409bf2eed4a76914d1b184f`).
- Previous phase status (`B08-R3: Accepted for local engineering progression`).
- Current active phase (`B09`) and current stage (`B09.1`–`B09.10`).
- Next executable task and actual verified command evidence.

---

## 69. NO UNSOLICITED REMOTE CLOUD ACTIONS

Zero Cloudflare or OCI API mutations, bucket creation, D1 database provisioning, VM creation, Cloudflare Tunnel setup, scheduled workflow triggers, or Wrangler remote deploys may occur in B09.

---

## 70. OWNER ACTIVATION GATES FOR FUTURE CLOUD CUTOVER

Document clear pre-cutover checklist (`docs/BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md`) covering home region tenancy verification, bucket creation (`suvra-encrypted-backups`), least-privilege IAM/Customer Secret Keys, key custody split, billing budget alerts, Turnstile/Zero Trust alignment, and first real staging restore drill before enabling `BACKUP_REMOTE_ENABLED=true`.

---

## 71. SUGGESTED FUTURE COMMIT MESSAGE (DO NOT COMMIT/PUSH WITHOUT OWNER REVIEW)

Suggested conventional commit once Owner reviews and accepts B09 locally:  
`feat(backup): implement encrypted off-site backups, integrity verification and safe disaster recovery`

---

## 72. 45-POINT CONSOLIDATED FINAL COMPLETION REPORT FORMAT

The final B09 delivery summary must faithfully verify and report across all 45 required audit items (executive verdict `READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION` or `NOT READY — REMAINING BLOCKERS`, baseline integrity, architecture boundaries, encryption & key custody, D1 snapshot & 22-table coverage, R2 scopes & dedupe, OCI disabled adapter & simulation, state machine & locking, cost preflight & retention, 4-level verification, safe restore & reconciliation, CLI commands, unit/integration/simulation/30-scenario E2E/regression/CI/audits, 15 docs, stop-condition verification, and exact observed command counts).

---

## 73. STRICT STOP CONDITIONS

- Do NOT restart B01–B08.
- Do NOT recreate `public/_redirects` or `dist/_redirects`.
- Do NOT create remote Cloudflare/OCI accounts, buckets, VMs, or real credentials.
- Do NOT enable production flags, scheduling, live AI, or search indexing.
- Do NOT destructively modify default `.wrangler/state`.
- Do NOT push or merge branches to GitHub.
- Do NOT begin Phase B10.

---

## 74. HONESTY & TRACEABILITY MANDATE

Never fabricate command runs, test counts, external live web checks, or missing checks. Every reported count, path, checksum, and exit status must derive directly from observed workspace files and executed verification commands.

---

## 75. MANDATORY REQUIREMENTS PERSISTENCE BEFORE IMPLEMENTATION

Before performing any B09 implementation, immediately save the complete B09-R1 Master Implementation Prompt, including Sections 1–75, into:

`docs/B09-IMPLEMENTATION-REQUIREMENTS.md`

Create:

`docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md`

Verify that both files have actually been written to the workspace, validate headings `## 1.` through `## 75.` are present, keep both files strictly outside `public/`, `dist/`, and `dist-admin/`, and update the checkpoint immediately after every meaningful source change and test execution so any future session can resume cleanly without relying on conversation history.
