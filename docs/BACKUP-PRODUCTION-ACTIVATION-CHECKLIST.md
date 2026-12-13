# Backup Production Activation Checklist — Suvra Technologies

- **Current Status**: **NOT ACTIVATED (LOCAL & SIMULATION VERIFIED ONLY)**
- **Approval Authority**: Written Owner sign-off by `Ravi Ranjan` (Founder & CEO, Suvra Technologies)

---

## Pre-Cutover Owner Verification Gates

Do **NOT** set `BACKUP_REMOTE_ENABLED="true"`, `BACKUP_SCHEDULE_ENABLED="true"`, or `BACKUP_RETENTION_ENABLED="true"` until every box below is checked and documented:

### 1. OCI Tenancy, Account Eligibility & Vault Setup
- [ ] Verify Oracle Cloud Infrastructure (OCI) home region matches the Always Free tenancy root region and confirm real account-wide Always Free eligibility (`20 GB` Object Storage combined, `50,000` req/mo; **never** assumed from local code tests).
- [ ] Provision private OCI Object Storage bucket named **`suvra-encrypted-backups`** with public access disabled and `Object Versioning` evaluated cleanly against the conservative `10 GB` (`10,000,000,000` bytes) budget ceiling.
- [ ] Confirm tenancy **Billing Budgets** configured with low-threshold alerts (`₹1` / `$1` email notification) to guard against accidental non-free resource creation.
- [ ] Create least-privilege OCI IAM group/user & Customer Secret Keys scoped strictly to `suvra-encrypted-backups` (separate write/backup credentials from read/restore credentials where practical).

### 2. Cloudflare Read-Only Backup Credentials & Single-Host Runner Boundary
- [ ] Provision dedicated Cloudflare API token with minimal permissions (`D1:Read` / export only + scoped `R2 Object Read` on `suvra-public-media` and `suvra-private-attachments`). Never reuse Admin deploy/zone-edit tokens.
- [ ] Confirm backup runner operates from a **single dedicated scheduler host** (matching `SINGLE_HOST_ANTI_REPLAY_LIMITATION` in `locking.ts` and `reconciliation-anti-replay.json`) or upgrade both lock & anti-replay state to shared atomic remote storage before multi-host execution.
- [ ] Verify remote D1 database (`suvra-d1-prod`) contains all `6` migrations (`0000`–`0005`) and `22` verified tables.

### 3. Ed25519 Authorization Custody & Cost Evidence Preparation (`B10-R2 Hardened`)
- [ ] Generate production `AES-256-GCM` master key outside repository and outside OCI vault storage (`0o600` offline/secret-manager custody). Never auto-generate keys in production.
- [ ] Provision **offline Ed25519 signing authority keystores** outside backup runners across all 4 isolated purposes (`reconciliation_authorization`, `provider_usage_evidence`, `application_recovery_evidence`, `reopening_authorization`) and export **public-key-only** `verify-only` keystores (`writeVerifierOnlyAuthorizationKeystore`, omitting `privateKeyPem`) for runner hosts. Confirm zero raw or HKDF key material reuse against AES backup keystores (`assertAuthorizationKeyMaterialIsolated`).
- [ ] Configure off-snapshot Owner tooling to emit signed **`SignedSecurityReconciliationLedger`** (`<= 24h` TTL), **`SignedTrustedCurrentAdminRoster`** (`SignedTrustedCurrentAdminRoster` with explicit Owner `isActive && !revoked && explicitRecoveryAuthorized`), and fresh **`SignedRemoteProviderUsageEvidence`** (`<= 6h` TTL bound to OCI + Cloudflare account telemetry) per remote operation.
- [ ] Verify Cloudflare Turnstile & Cloudflare Zero Trust Access (`admin.<domain>`, `/api/admin/*`) are active before production intake goes live.

### 4. First Staging Dry-Run, Isolated Restore Drill & 6-State Promotion (`B10-R2.6`–`R2.8`)
- [ ] Execute first `simulation` + remote staging `preflight` & `backup` supplying `--provider-usage-evidence` + `--usage-auth-key-file`, verifying `10 GB` ceiling (`BACKUP_MAX_STORAGE_BYTES=10000000000`), `25,000` monthly request ceiling, pre-dispatch request accounting, `0` leaked PII/filenames, and `70%` / `90%` alert thresholds (`deep_verified` reached).
- [ ] Execute a complete real staging `verify` (deep mode — never `--shallow`) + isolated `restore --confirm-isolated-restore --reconciliation-ledger <ledger> --trusted-current-roster <roster> --auth-key-file <verifier.json> --production-reauth` validating SQLite integrity, R2 SHA-256 checksums, durable commit to `reconciliation-anti-replay.json`, and security lockdown (`restore_tested` reached).
- [ ] Execute `verify-app` (all `10` isolated Worker behavioral checks producing signed `SignedApplicationRecoveryEvidence` -> **`fully_recoverable`**) followed by explicit separate Owner-signed `authorize-reopening` (`--reopening-auth`) before promoting restored bindings.
- [ ] Verify SSD/CoW ephemeral staging directories remain isolated (`0o700` encrypted-first policy; remember physical block zeroing is best-effort on SSD/CoW and OS disk snapshots do not negate whole-host rollback boundaries).
- [ ] Only after passing the full staging drill cleanly, enable `BACKUP_REMOTE_ENABLED="true"` and scheduled `20:30 UTC` (`02:00 IST`) daily execution, keeping `BACKUP_RETENTION_ENABLED="false"` until initial `14`-day rolling history has been audited.
