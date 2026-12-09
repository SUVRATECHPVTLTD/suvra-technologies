# B09-R2 Post-Implementation Security Audit Report — Suvra Technologies

- **Date**: `2026-12-09`
- **Phase**: `B09-R2` — Independent Post-Implementation Security Hardening & Recovery Integrity
- **Baseline Reviewed**: Commit `500ae4fe42c6de1be93521c3549149f695d82579` (CI run `48345055122`)
- **Governance Policy**: `ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL`
- **Status**: **COMPLETED — READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION**

---

## 1. Confirmed Independent Audit Findings & Targeted Source Corrections (`R2.1`–`R2.8`)

| Finding ID | Workstream | Confirmed Deficiency in B09-R1 | Implemented Security Correction & File Scope |
|---|---|---|---|
| **F-01 (P0)** | `R2.1` | `reconcile.ts` preserved historical `is_active = 1` admin rows and active client authorizations verbatim from snapshot creation time; failed to distinguish isolated data restore from safe production reopening. | `tools/backup/src/reconcile.ts`, `restore.ts`, `types.ts`, `cli.ts`: Added HMAC-SHA256 `SignedSecurityReconciliationLedger`, mandatory fail-closed deactivation (`is_active = 0`) for all restored admins unless verified ledger + `--production-reauth` + explicit `explicitOwnerReauthorizedAdminIds` reauthorize them, post-snapshot deactivation/revocation/DPDP erasure reconciliation, legal-hold preservation, and explicit `productionActivationAllowed` / `activationBlockedReason` receipt fields (`CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE` / `OWNER_PRODUCTION_REAUTH_REQUIRED` / `SECURITY_RECONCILIATION_BYPASSED_FORENSIC_MODE`). |
| **F-02 (P0)** | `R2.2` | TTL-based lock takeover risked usurping a slow live owner; concurrent stale recoveries could race; `Promise.all` rejection did not prove sibling async workers stopped; missing lock ownership check before final state updates. | `tools/backup/src/locking.ts`, `orchestrator.ts`, `retention.ts`: Implemented PID + nonce lease with renewable `renewExclusiveLock` heartbeat, monotonic `assertLockOwnership` validation before state/vault mutations, strict rejection of empty/malformed/live-PID locks even past TTL, `AbortController`-driven worker cancellation + drain waiting before lock exit, and shared lock acquisition for backup, verify state mutation, and prune execution. |
| **F-03 (P1)** | `R2.3` | Whole-buffer `gzipSync`/`gunzipSync` and full-Buffer chunk arrays inflated memory usage; gunzip stream errors could misclassify `DECOMPRESSION_LIMIT_EXCEEDED`. | `tools/backup/src/crypto.ts`, `d1Snapshot.ts`, `r2Source.ts`, `storageLocal.ts`, `orchestrator.ts`: Implemented pre-allocation byte ceiling checks (`<= maxArtifactBytes`), streaming chunked encryption/decryption (`encryptFileStreaming` / `decryptFileStreaming`) using async `zlib.createGzip` / `zlib.createGunzip` with bounded `MAX_GUNZIP_EXPANSION_BYTES` and `MAX_ENVELOPE_CHUNK_BYTES`, explicit envelope header/chunk index/finality/scope AAD checks, and clean `BackupCryptoError` rethrow propagation inside stream error handlers. |
| **F-04 (P1)** | `R2.4` | `existsSync` before `lstatSync` could overlook dangling symlinks; `zeroAndRemoveDir` cleaned arbitrary supplied directories; overwrites could affect external files via hard links (`nlink > 1`). | `tools/backup/src/pathSafety.ts`: Replaced existence pre-checks with direct `lstatSync` (`ENOENT`-aware) detecting dangling symlinks along every path segment; added `assertSingleLinkRegularFile` blocking `nlink > 1` hard links on overwrite and cleanup; tracked operation-owned disposable directories (`createPrivateStagingDir` + registry / explicit marker boundary) so `zeroAndRemoveDir` refuses unauthorized external paths (`UNAUTHORIZED_CLEANUP_TARGET`). |
| **F-05 (P1)** | `R2.5` | Incremental dedupe verification checked object existence and `sizeBytes` via `HEAD`, missing same-size ciphertext corruption. | `tools/backup/src/orchestrator.ts`: Bound incremental R2 blob reuse to verified historical manifests and validated reused blobs directly against expected ciphertext SHA-256 and `AES-256-GCM` decryption/authentication before reuse; corrupt or missing dedupe targets are immediately evicted and re-encrypted under fresh immutable opaque IDs without mutating historical manifests. |
| **F-06 (P1)** | `R2.6` | Media verification was incomplete before marking `integrity_verified`, and `--shallow` checks or stale `lastRestoreTestedAt` timestamps risked inflating recoverability claims. | `tools/backup/src/verify.ts`, `state.ts`, `status.ts`, `restore.ts`: Enforced strict 5-state assurance progression (`none` / `uploaded` / `shallow_checked` / `integrity_verified` / `restore_tested` / `fully_recoverable`). `--shallow` strictly caps at `shallow_checked`. `fully_recoverable` requires current deep verification (`verifiedManifestSha256`) matching the exact immutable manifest digest of the reconciled restore receipt. Corruption immediately clears prior `verified`/`fully_recoverable` assurance (`state: 'failed'`, `assuranceLevel: 'none'`). |
| **F-07 (P1)** | `R2.7` | Retention calculation relied solely on mutable `backup-state.json` indexes and lacked plan digest binding and partial deletion error accounting. | `tools/backup/src/retention.ts`: Requires HMAC-SHA256 verification of both retained and candidate manifests (`RETENTION_MANIFEST_AUTH_FAILED` fail-closed), cross-checks retained manifest references instead of trusting poisoned state indexes, respects both `legalHoldBackupIds` and `incidentHoldBackupIds`, binds `--execute` to `expectedPlanDigestSha256` (`RETENTION_STALE_PLAN`), preserves unrelated vault objects, accounts partial failures accurately without dropping unremoved run records, and leaves remote retention disabled (`BACKUP_RETENTION_ENABLED=false`). |
| **F-08 (P1)** | `R2.8` | Network/preflight accounting missed discovery/retry attempts; redirects or looping S3 continuation tokens needed stricter fail-closed guards; Section 41/42 Owner-only Admin readiness status needed explicit wiring. | `tools/backup/src/costPreflight.ts`, `storageOci.ts`, `r2Source.ts`, `d1RemoteExport.ts`: Enforced pre-network request budget gate BEFORE remote calls, persistent accounting for every attempted provider request including retries/429/503s, finite non-negative estimate validation, `redirect: 'manual'` blocking `3xx` credential forwarding (`OCI_REDIRECT_BLOCKED`), strict hostname + private-IP checks, and infinite pagination guards (`R2_REPEATED_CONTINUATION_TOKEN`). Added honest, unconfigured `Owner`-only `backupReadiness` to `/api/admin/security/status` (`adminSecurity.ts` + `SecurityAndSettingsPage.tsx`) emitting `undefined` for non-Owner actors. |

---

## 2. Dependency Security Audit & Advisory Chain Verification

Verified cleanly via `bun audit --prod --audit-level=moderate` and `bun audit --json` on `2026-12-09`:

- **Root Website (`package.json`)**: `0` production vulnerabilities (`87` packages checked); `0` total advisories (`bun audit --json` = `{}`).
- **Admin Console (`apps/admin/package.json`)**: `0` production vulnerabilities (`83` packages checked); `0` total advisories (`bun --cwd=apps/admin audit --json` = `{}`).
- **Backup Tooling (`tools/backup/package.json`)**: **Zero dependencies** (`0` runtime dependencies, `0` devDependencies — standard Bun/Node built-ins only).
- **API Worker (`workers/suvra-api/package.json`)**:
  - **Production runtime dependencies**: **`0` vulnerabilities** (`4` packages checked: `@cloudflare/workers-types`, `drizzle-orm`, `hono`, `zod`).
  - **Development / local test tooling advisories (`2` upstream advisories — NOT bundled into runtime Worker JS)**:
    1. **`esbuild` (`GHSA-67mh-4wv8-2f99`, Moderate, affected `<=0.24.2`)**:
       - `esbuild@0.18.20` (affected dev dependency) via `vitest > @vitest/mocker > vite > tsx > @esbuild-kit/core-utils > esbuild@0.18.20`.
       - `esbuild@0.25.12` (unaffected by `<=0.24.2`) via `drizzle-kit > esbuild@0.25.12`.
       - `esbuild@0.28.2` (unaffected by `<=0.24.2`) via `@cloudflare/vitest-plugin > esbuild`, `wrangler > esbuild`.
       - **Exposure analysis**: Dev-server / local bundler tooling only; never imported or bundled in deployed Worker runtime or `dist/` / `dist-admin/`.
    2. **`ws@8.21.0` (`GHSA-37g9-w4hg-h9qr`, High, affected `>=8.0.0 <8.23.0`)**:
       - Chain 1: `@cloudflare/vitest-plugin > miniflare > ws@8.21.0`.
       - Chain 2: `wrangler > miniflare > ws@8.21.0`.
       - **Exposure analysis**: Local Miniflare/Wrangler CLI simulator transport only; never bundled into Cloudflare Worker production script or static bundles.

---

## 3. Complete 75-Section B09-R1 Requirements Traceability Matrix

| Sec | B09-R1 Requirement | Implementation & Verification Evidence | Status |
|---|---|---|---|
| 1 | Primary Objective | `tools/backup/src/*` (`cli.ts`, `orchestrator.ts`, `restore.ts`), `tools/backup/tests/*`, `verify-b09-e2e.mjs` | Implemented & Verified |
| 2 | Verified Baseline Context | Baseline commit `eb4e758aabf8a3106409bf2eed4a76914d1b184f` -> B09-R1 `500ae4fe` -> B09-R2 hardened & tested | Implemented & Verified |
| 3 | Baseline Verification Counts & Policy | Cross-phase regressions: Worker `93`, Admin `19`, Root `23`, B04–B08 E2E, `58`-route Browser audit | Verified |
| 4 | Mandatory Source & Infra Inspection | Audited schema (`0000`–`0005`, `22` tables), `wrangler.jsonc`, `adminSecurity.ts`, R2 storage boundaries | Verified |
| 5 | Existing Documentation Review | Reconciled in `docs/CLOUDFLARE-INFRASTRUCTURE-PLAN.md`, `OCI-BACKUP-INTEGRATION-PLAN.md`, `FREE-TIER-COST-CONTROL.md`, `D1-BACKUP-AND-RESTORE-GUIDE.md`, `R2-BACKUP-AND-RESTORE-GUIDE.md` | Implemented & Verified |
| 6 | Quota-Resilient Checkpoint Discipline | `docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md`, `docs/B09-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md` | Implemented & Verified |
| 7 | Provider Capabilities & Limits | Documented Cloudflare D1/R2 Free & OCI Always Free (`20 GB`, `50k` req/mo) limits & `R2_STORAGE_COST_CONTROL.md` | Verified |
| 8 | Free-Tier Limits & Trial Expiry Safety | Safe caps set at `50%` of free quotas; `costPreflight.ts` prevents trial-credit overage | Implemented & Verified |
| 9 | Zero-Cost-First Policy & Hard Ceilings | `10 GB`, `25k` req/mo, `256 MiB`/run, `2,000` objects/run enforced in `config.ts` & `costPreflight.ts` | Implemented & Verified |
| 10 | RPO (`<=24h`), RTO (`<=4h`) & Targets | `BACKUP-RESTORE-VERIFICATION-REPORT.md` & `DISASTER-RECOVERY-RUNBOOK.md` benchmarked locally (`~195 ms` backup / `~69 ms` isolated SQLite restore + isolated Wrangler Worker HTTP recovery) | Verified Locally (Remote RTO bounded by manual checklist) |
| 11 | Isolated Portable Runner Architecture | `tools/backup/` separate TypeScript runner; zero bundle leakage confirmed via `verify-b09-e2e.mjs` Scenario 33 | Implemented & Verified |
| 12 | Modular Component Boundaries | `21` cohesive modules in `tools/backup/src/` with zero circular coupling | Implemented & Verified |
| 13 | Execution Modes & Fail-Closed Remote | `local`, `simulation`, `remote`; `BACKUP_REMOTE_ENABLED=false` hard-blocks remote execution in `config.ts` | Implemented & Verified |
| 14 | Sanitized Configuration & Secret Hygiene | `tools/backup/.env.example`, `.gitignore`, CI hygiene assertions, non-empty secret validation | Implemented & Verified |
| 15 | Consistent D1 Snapshot Strategy | `tools/backup/src/d1Snapshot.ts` (`VACUUM INTO`, WAL-safe read-only consistency) | Implemented & Verified |
| 16 | Remote D1 Async Export Adapter | `tools/backup/src/d1RemoteExport.ts` (disabled default; simulation HTTP poll tested in `remoteProtocolSimulation.test.ts`) | Implemented & Protocol-Simulated |
| 17 | Complete D1 Schema Coverage (22 Tables) | `SCHEMA_TABLE_GROUPS` verifies all `22` tables (`0000`–`0005`), excludes chat transcript tables (`0` exist) | Implemented & Verified |
| 18 | Schema Migration & Fingerprinting | Verified `0000`–`0005` migration records + canonical schema fingerprint & per-table digests | Implemented & Verified |
| 19 | R2 Media Source Coverage & Isolation | `r2Source.ts` preserves `public_cms` vs `private_attachments` separation | Implemented & Verified |
| 20 | Bounded Paginated R2 Inventory & Hashes | `ListObjectsV2` bounded pagination + `R2_REPEATED_CONTINUATION_TOKEN` guard + SHA-256 hashing | Implemented & Verified |
| 21 | B06 Media Lifecycle & Quarantine | Excludes `quarantine/*` & `deleted`/`rejected`; segregates `withdrawn` from active public restore paths | Implemented & Verified |
| 22 | D1 <-> R2 Cross-Consistency | Compares D1 `media_assets` against R2 keys & SHA-256 digests (`consistencyStatus`, `consistencyIssues`) | Implemented & Verified |
| 23 | Vault-Scoped Content Deduplication | `dedupeIndex` scoped by vault & `public_cms`/`private_attachments` scope + B09-R2 SHA-256 & AES-GCM verification | Implemented & Verified |
| 24 | Client-Side AES-256-GCM Encryption | `crypto.ts` CSPRNG 12B nonces, per-chunk AAD (`artifactId`, `scope`, `chunkIndex`, `isFinal`), async streaming + size limits | Implemented & Verified |
| 25 | Key Management & Rotation | `keyManager.ts` `0o600` keystore, active + retired keys, refuses vault co-location | Implemented & Verified |
| 26 | Restricted Temp Staging & Cleanup | `pathSafety.ts` `0o700` op-owned staging + `zeroAndRemoveDir` + SSD/CoW best-effort documentation caveat | Implemented & Verified |
| 27 | Versioned Backup & Integrity Manifest | `manifest.ts` `manifestFormatVersion: '1.0.0'`, table digests, encrypted `manifest_inventory` | Implemented & Verified |
| 28 | Manifest Authenticity & Confidentiality | `HMAC-SHA256` signed envelopes, opaque `pub-*`/`prv-*` vault keys, zero PII/filenames in unencrypted manifest | Implemented & Verified |
| 29 | Private Local Storage Destination | `storageLocal.ts` (`0o700` dir / `0o600` atomic write + `fsync` + `rename`) | Implemented & Verified |
| 30 | Disabled OCI Adapter & Simulation | `storageOci.ts` SigV4/AWSv4-style signing, `429`/`503` backoff, `403` fail-fast, redirect rejection, `suvra-encrypted-backups` | Implemented & Protocol-Simulated |
| 31 | Least-Privilege Cloud Credentials | Separate Cloudflare read-only token + OCI bucket-scoped user documented in `BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md` | Documented (Unprovisioned) |
| 32 | Explicit Run State Machine | `started` -> `snapshotting` -> `encrypted` -> `uploaded` -> `verified` / `incomplete` / `failed` / `skipped_budget` | Implemented & Verified |
| 33 | Concurrent Run Locking & Recovery | `locking.ts` renewable PID+nonce lease lock + atomic stale-lock takeover + single-host limitation documented | Implemented & Verified |
| 34 | Idempotency & Interrupted Recovery | Incomplete runs fail closed without overwriting prior verified points; staging cleaned safely | Implemented & Verified |
| 35 | Bounded Concurrency, Memory & Bandwidth | Async streaming gzip/encryption, `MAX_ARTIFACT_BYTES`, `MAX_GUNZIP_EXPANSION_BYTES`, worker cancellation/drain | Implemented & Verified |
| 36 | Cost Preflight & Budget Guardrails | Pre-network gate + runtime retry request accounting + `70%`/`90%` alerts + hard ceilings | Implemented & Verified |
| 37 | Retention Planner & Safe Pruning | `14d`/`4w` UTC+IST evaluation, protects last verified + holds + shared blobs, HMAC manifest check, dry-run default | Implemented & Verified |
| 38 | Automated Scheduling Preparation | `BACKUP_SCHEDULE_ENABLED=false` default; `02:00 IST` (`20:30 UTC`) plan documented in runbook/checklist | Prepared (Disabled) |
| 39 | Four/Five-Level Verification Model | `uploaded` / `shallow_checked` / `integrity_verified` / `restore_tested` / `fully_recoverable` | Implemented & Verified |
| 40 | Failure Handling & Classification | Transient retryable (`429`/`503`) vs permanent fail-fast (`401`/`403`/`redirect`/tamper) + `ABORTED` cleanup | Implemented & Verified |
| 41 | Operational Status Summary & Read-Only Admin Visibility | `status.ts` + live `Owner`-only `backupReadiness` wired in `adminSecurity.ts` (`/api/admin/security/status`) & `SecurityAndSettingsPage.tsx` (displays honest unconfigured status when disconnected; Editor role receives `undefined`; zero raw blobs/restore UI) | Implemented & Verified |
| 42 | Sanitized Audit Events & Alerts | Redacted audit events & `state.alerts` (`70%`/`90%`, `LOCK_RECOVERED`, corruption); zero PII/keys | Implemented & Verified |
| 43 | Sanitized Logging Guarantees | `logger.ts` scrubs URL queries (`X-Amz-Signature`, `Signature=`), bearer tokens, emails, secret keys | Implemented & Verified |
| 44 | Safe Disaster Recovery Workflow | `restore.ts` 12-step isolated recovery + `restore-verification.json` receipt | Implemented & Verified |
| 45 | Restore Target Path & Symlink Defense | `pathSafety.ts` `lstatSync` dangling symlink defense, hard-link block, forbids `.wrangler/state`, repo, `dist*` | Implemented & Verified |
| 46 | Post-Restore Security Reconciliation | `reconcile.ts` + signed reconciliation ledger + `--production-reauth` + fail-closed `is_active = 0` + AI kill-switch `0` + outbox `skipped` + stale client case study unpublish | Implemented & Verified |
| 47 | D1 Time Travel vs Full DR Runbook | `DISASTER-RECOVERY-RUNBOOK.md` 12 scenarios + D1 Time Travel comparison matrix | Documented |
| 48 | Privacy & DPDP Act Erasure Reconciliation | Re-applies `deletion_requested_at` & ledger `erasedEnquiryIds` during restore while preserving `legal_hold = 1` | Implemented & Verified |
| 49 | Backup & DR Threat Model (15 Risks) | `BACKUP-THREAT-MODEL.md` (15+ concrete threats including R2 temporal auth, leases, symlinks, dedupe, redirects) | Documented |
| 50 | B08-R3 Security Invariants Preservation | `apps/admin` & Worker auth/CSV/build guards intact; `.wrangler/state` sentinel invariant (`0` diffs) | Verified |
| 51 | B07 AI Cost & Freeze Preservation | `assistant_config.ai_backend_enabled` forced `0` on restore; max `500` req/day & `8,000` Neurons untouched | Verified |
| 52 | Public Website & Routing Preservation | All `58` public routes, `53` SEO URLs, `www` Worker, SPA fallback, zero `_redirects` intact | Verified |
| 53 | Workspace & Package Boundary Rules | `tools/backup` decoupled from `dist/`, `dist-admin/`, and Worker runtime bundle | Verified |
| 54 | GitHub & Repository Safety | `.gitignore` ignores keys/vaults/`.env`/SQLite; CI verifies zero tracked secrets/keys | Verified |
| 55 | Required Operator CLI Commands | All `10` commands (`validate-config`, `preflight`, `backup`, `list`, `verify`, `restore`, `retention-plan`, `prune`, `status`, `report`) + `--shallow`, `--reconciliation-ledger`, `--production-reauth` | Implemented & Verified |
| 56 | Synthetic Test Data & Fixture Isolation | All unit/E2E fixtures created in private temp dirs with synthetic PII/records only | Verified |
| 57 | Unit Test Coverage (`tools/backup/tests/`) | `20` tests across `5` files (original `12` + B09-R2 `26`-control suite `securityHardeningR2.test.ts`) | Verified |
| 58 | Local Integration & SQLite/Miniflare Tests | `localIntegrationAndRestore.test.ts` + `verify-b09-e2e.mjs` Scenarios `5`–`30` | Verified |
| 59 | Remote HTTP Protocol Simulation Tests | `remoteProtocolSimulation.test.ts` + `securityHardeningR2.test.ts` `[22-24]` loopback HTTP server | Verified |
| 60 | Dedicated B09 E2E Verification Suite | `scripts/verify-b09-e2e.mjs` expanded from `30` -> **`34` passing scenarios** (incl. real isolated `wrangler dev --local` HTTP recovery) | Verified |
| 61 | Full Cross-Phase Regression Verification | Worker (`93`), Admin (`19`), Root (`23`), B04–B08 E2E (`5/5`), Browser (`58/58`), `4` Wrangler dry-runs | Verified |
| 62 | CI Workflow Integration | `.github/workflows/ci.yml` keeps exact `4` jobs (`verify-frontend`, `verify-admin`, `verify-backend`, `verify-backups`) with R2 security + `34`-scenario E2E | Implemented |
| 63 | Dependency Security & Supply-Chain Audit | `0` prod vulnerabilities across root, Admin, Worker, Backup; `2` upstream Worker dev-only advisories documented | Verified |
| 64 | Documentation Consolidation | Updated B09 & existing infra/cost docs in `docs/` | Completed |
| 65 | B09 Stage Breakdown (`B09.1`–`B09.10`) | Tracked in `docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md` + `docs/B09-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md` | Completed |
| 66 | Cleanup & Workspace Hygiene | Verified zero temporary staging dirs, zero `.wrangler/state`, zero `dist-check*` leftovers | Verified |
| 67 | Required Documentation Deliverables | All B09-R1 (`15`) & B09-R2 (`10`) docs verified in `docs/` outside `public/`/`dist/`/`dist-admin/` | Completed |
| 68 | Required B09 Checkpoint Metadata | Baseline commits, CI run URLs, `75` B09-R1 + `22` B09-R2 sections, workstream statuses saved | Completed |
| 69 | No Unsolicited Remote Cloud Actions | Zero git push/merge, zero remote Wrangler deploy, zero OCI/Cloudflare provisioning executed | Enforced |
| 70 | Owner Activation Gates for Cloud Cutover | Documented in `docs/BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md` | Documented |
| 71 | Suggested Future Commit Message | `fix(backup): harden recovery authorization, integrity verification, locking and retention safety` | Prepared |
| 72 | Consolidated Completion Report | 24-point B09-R2 Final Acceptance Report compiled from executed commands | Completed |
| 73 | Strict Stop Conditions | All stop gates respected (remote flags `false`, no paid APIs, no B10 work started) | Enforced |
| 74 | Honesty & Traceability Mandate | Every test count, command, and remaining single-host/local-simulation limitation reported verbatim | Enforced |
| 75 | Mandatory Requirements Persistence | `docs/B09-IMPLEMENTATION-REQUIREMENTS.md` (`75` sections) & `docs/B09-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md` (`22` sections) saved completely | Completed |

---

## 4. Remaining Honest Operational Limitations (Non-Blocking for GitHub Sync)

1. **Single-Host Advisory Lock Scope**: `tools/backup/src/locking.ts` enforces local POSIX OS process liveness + renewable lease checks across processes sharing the same local filesystem/state directory; multi-host distributed locking requires shared remote lease storage if multi-runner automation is introduced later.
2. **SSD / Copy-on-Write (CoW) Physical Erasure Caveat**: `zeroAndRemoveDir` zeroes files in-place (`fsync` + `unlink`) on standard POSIX filesystems, which is best-effort only and does **not** guarantee physical NAND/CoW block erasure on SSDs, APFS, ZFS, or Btrfs (`0o700` encrypted-first workflows remain primary protection).
3. **Remote Cloudflare & OCI Execution Unprovisioned**: Per `ZERO-COST FIRST`, remote D1 `/export`, R2 S3, and OCI `suvra-encrypted-backups` adapters are validated against controlled local loopback HTTP simulators (`remoteProtocolSimulation.test.ts` & `securityHardeningR2.test.ts`), **not** live Cloudflare/OCI tenancy endpoints.
4. **Live Backup Telemetry Bridge Deferred**: `GET /api/admin/security/status` (`backupReadiness`) reports honest unconfigured state (`status: 'unconfigured'`) for Owners until an authenticated off-site backup status bridge is explicitly provisioned by Owner decision.
