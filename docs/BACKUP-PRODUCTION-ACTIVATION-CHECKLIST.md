# Backup Production Activation Checklist — Suvra Technologies

- **Current Status**: **NOT ACTIVATED (LOCAL & SIMULATION VERIFIED ONLY)**
- **Approval Authority**: Written Owner sign-off by `Ravi Ranjan` (Founder & CEO, Suvra Technologies)

---

## Pre-Cutover Owner Verification Gates

Do **NOT** set `BACKUP_REMOTE_ENABLED="true"`, `BACKUP_SCHEDULE_ENABLED="true"`, or `BACKUP_RETENTION_ENABLED="true"` until every box below is checked and documented:

### 1. OCI Tenancy & Vault Setup
- [ ] Verify Oracle Cloud Infrastructure (OCI) home region matches the Always Free tenancy root region (required for `20 GB` Always Free Object Storage eligibility).
- [ ] Provision private OCI Object Storage bucket named **`suvra-encrypted-backups`** with public access disabled and `Object Versioning` evaluated cleanly against the `10 GB` (`10,000,000,000` bytes) budget ceiling.
- [ ] Confirm tenancy **Billing Budgets** configured with low-threshold alerts (`₹1` / `$1` email notification) to guard against accidental non-free resource creation.
- [ ] Create least-privilege OCI IAM group/user & Customer Secret Keys scoped strictly to `suvra-encrypted-backups` (separate write/backup credentials from read/restore credentials where practical).

### 2. Cloudflare Read-Only Backup Credentials & Runner Boundary
- [ ] Provision dedicated Cloudflare API token with minimal permissions (`D1:Read` / export only + scoped `R2 Object Read` on `suvra-public-media` and `suvra-private-attachments`). Never reuse Admin deploy/zone-edit tokens.
- [ ] Confirm backup runner operates from a **single dedicated scheduler host** (matching B09-R2 single-host advisory PID+lease lock boundaries) or upgrade `locking.ts` to shared distributed leases before running multi-host automation.
- [ ] Verify remote D1 database (`suvra-d1-prod`) contains all `6` migrations (`0000`–`0005`) and `22` verified tables.

### 3. Key Custody & Security Reconciliation Preparation (`B10-A Hardened`)
- [ ] Generate production `AES-256-GCM` master key outside repository and outside OCI vault storage (`0o600` offline/secret-manager custody).
- [ ] Provision **separate authorization signing authority** (`BACKUP_AUTH_SIGNING_KEYSTORE_PATH` / `BACKUP_AUTH_SIGNING_KEY`) distinct from both vault storage and AES encryption keys (`docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md`).
- [ ] Document offline Owner recovery copy of keystore so vault compromises alone cannot decrypt data, and OCI lockouts cannot lose the encryption key.
- [ ] Establish secure off-snapshot export/storage for the HMAC-signed **`SignedSecurityReconciliationLedger`** (bounded freshness TTL + anti-rollback seq + active Owner identity binding) needed for `--production-reauth` recovery gating.
- [ ] Verify Cloudflare Turnstile & Cloudflare Zero Trust Access (`admin.<domain>`, `/api/admin/*`) are active before production intake goes live.

### 4. First Staging Dry-Run & Isolated Restore Drill
- [ ] Execute first `simulation` + remote staging `backup` into a staging prefix, verifying `10 GB` ceiling (`BACKUP_MAX_STORAGE_BYTES=10000000000`), `25,000` request limit, `0` leaked PII/filenames, and `70%` / `90%` alert thresholds.
- [ ] Execute a complete real staging `verify` (deep mode — never `--shallow`) + isolated `restore --confirm-isolated-restore --reconciliation-ledger <ledger> --production-reauth` drill validating SQLite integrity (`PRAGMA integrity_check`), R2 SHA-256 checksums, live Worker rehydration, and Post-Restore Security Reconciliation (`is_active = 0` for non-reauthorized/revoked accounts, `ai_backend_enabled = 0`, notifications `skipped`).
- [ ] Verify SSD/CoW ephemeral staging directories remain isolated (`0o700` encrypted-first policy; remember physical block zeroing is best-effort on SSD/CoW).
- [ ] Only after passing staging drill cleanly, enable `BACKUP_REMOTE_ENABLED="true"` and scheduled `20:30 UTC` (`02:00 IST`) daily execution, keeping `BACKUP_RETENTION_ENABLED="false"` until initial `14`-day rolling history has been audited.
