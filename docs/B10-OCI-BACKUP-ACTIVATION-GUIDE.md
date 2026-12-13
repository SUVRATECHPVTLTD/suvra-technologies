# Suvra Technologies — B10 OCI Backup & Disaster Recovery Activation Guide

**Covered Sections**: 13–17, 53–58  
**B10-A Status**: `BACKUP_MODE=local`, `BACKUP_REMOTE_ENABLED=false`, `BACKUP_SCHEDULE_ENABLED=false`, `BACKUP_RETENTION_ENABLED=false`

---

## 1. OCI Always Free Tenancy & Bucket Setup (`GATE-10`)

1. Confirm OCI home region permanently matches the region where Always Free `20 GB` Object Storage is provisioned (Object Storage Always Free is bound to tenancy home region).
2. Configure **OCI Billing Budgets & Notifications** (`₹1` / `$1` threshold alert to Owner email) BEFORE creating buckets or keys.
3. Provision private bucket **`suvra-encrypted-backups`** with Public Access disabled; configure separate prefixes/buckets cleanly for staging dry-runs vs production.
4. Create least-privilege IAM groups/users + S3-compatible Customer Secret Keys:
   - Separate Cloudflare read-only export token (`D1:Read`, scoped `R2 Object Read`) from Admin deploy tokens.
   - Separate OCI backup-writer keys vs isolated restore-reader keys where operationally practical.

## 2. Cryptographic & Authorization Signing Custody (Sections 15, 55)

- **Zero Co-Location & Custody Rules (`B10.1` + `B10-R2.2`–`R2.4`)**:
  1. AES-256-GCM **encryption keystore** (`BACKUP_KEYSTORE_PATH`) MUST live outside git, outside OCI storage, and outside backup staging paths (`0o600`).
  2. **Ed25519 verification-only authorization public keys** (`keyManager.ts` across 4 distinct purposes: `reconciliation_authorization`, `provider_usage_evidence`, `application_recovery_evidence`, `reopening_authorization`) MUST be stored cleanly outside backup vaults (`0o600`/`0o400`, no symlinks/hardlinks) and **never reuse** backup encryption or HKDF-derived keys.
  3. **Signed Reconciliation Ledger (`SignedSecurityReconciliationLedger`) + Signed Current Admin Roster (`SignedTrustedCurrentAdminRoster`)**: bounded TTL (`expiresAt`), non-future `issuedAt`, environment match, durable SHA-256-checksummed `reconciliation-anti-replay.json` rollback guard, and verified **active Owner identity** (`explicitRecoveryAuthorized: true`) before `--production-reauth`.

## 3. 16-Step Staging Acceptance Sequence (Section 56)

Do **not** classify local B09 simulation tests as live OCI acceptance. Execute in `B10-B`:
1. Verify account Always Free eligibility & compartment quota.
2. Verify signed account-wide provider usage evidence (`SignedRemoteProviderUsageEvidence` v2.0.0, `<= 6h` TTL, bound to Cloudflare account/D1/R2 & OCI region/namespace/bucket).
3. Verify source (`suvra-d1-staging`) and destination (`suvra-encrypted-backups/staging/...`) identities.
4. Verify narrowly scoped D1/R2/OCI credentials.
5. Verify AES + separate Ed25519 authorization key custody.
6. Verify fresh signed reconciliation ledger + signed current Owner roster generation.
7. Execute approved budget preflight (`10 GB` / `25,000` req/mo ceiling + `90%` halt + execution-time cost guards).
8. Export synthetic staging D1 database.
9. Inventory synthetic staging R2 media.
10. Encrypt all chunks locally before transfer (`AES-256-GCM`).
11. Upload encrypted chunks & authenticated manifest to private OCI staging prefix.
12. Verify all remote encrypted objects present.
13. Verify HMAC-SHA256 authenticated manifest (`deep verify`, never `--shallow`).
14. Execute isolated restoration (`--confirm-isolated-restore --reconciliation-ledger ... --trusted-current-roster ... --production-reauth`).
15. Rehydrate isolated test Worker against restored D1+R2, record 10-check signed application recovery evidence (`verify-app`), and obtain separate Owner-signed `authorize-reopening` before declaring `fully_recoverable`.
16. Record measured latency and storage/request consumption.

- Keep `BACKUP_SCHEDULE_ENABLED="false"` and `BACKUP_RETENTION_ENABLED="false"` until Owner verifies 14-day audit history (`GATE-11`) with explicit `--plan-digest <sha256>` approval for remote pruning.
