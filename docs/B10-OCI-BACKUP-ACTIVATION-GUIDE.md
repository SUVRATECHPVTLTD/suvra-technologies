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

- **Zero Co-Location Rule (B10.1 Enforced)**:
  1. AES-256-GCM **encryption keystore** (`BACKUP_KEYSTORE_PATH`) MUST live outside git, outside OCI storage, and outside backup staging paths (`0o600`).
  2. **Separate authorization signing keystore** (`BACKUP_AUTH_SIGNING_KEYSTORE_PATH` / `BACKUP_AUTH_SIGNING_KEY`) MUST be stored separately from both vault artifacts AND AES encryption keys; key reuse triggers hard validation failure.
  3. **Signed Reconciliation Ledger (`SignedSecurityReconciliationLedger`)** expires after bounded TTL (`expiresAt`), rejects future `issuedAt`, rejects environment mismatches, binds `ledgerId`/sequence anti-rollback, and verifies an **active Owner identity** before allowing `--production-reauth`.

## 3. 16-Step Staging Acceptance Sequence (Section 56)

Do **not** classify local B09 simulation tests as live OCI acceptance. Execute in `B10-B`:
1. Verify account Always Free eligibility & compartment quota.
2. Verify account-wide usage across tenancy.
3. Verify source (`suvra-d1-staging`) and destination (`suvra-encrypted-backups/staging/...`) identities.
4. Verify narrowly scoped D1/R2/OCI credentials.
5. Verify AES + separate signing key custody.
6. Verify fresh signed reconciliation ledger generation.
7. Execute approved budget preflight (`10 GB` / `25,000` req/mo ceiling + dedupe headroom).
8. Export synthetic staging D1 database.
9. Inventory synthetic staging R2 media.
10. Encrypt all chunks locally before transfer (`AES-256-GCM`).
11. Upload encrypted chunks & authenticated manifest to private OCI staging prefix.
12. Verify all remote encrypted objects present.
13. Verify HMAC-SHA256 authenticated manifest (`deep verify`, never `--shallow`).
14. Execute isolated restoration (`--confirm-isolated-restore --reconciliation-ledger ... --production-reauth`).
15. Rehydrate isolated test Worker against restored D1+R2 and verify HTTP routes + reconciled AI `0` + disabled stale admins.
16. Record measured latency and storage/request consumption.

- Keep `BACKUP_SCHEDULE_ENABLED="false"` and `BACKUP_RETENTION_ENABLED="false"` until Owner verifies 14-day audit history (`GATE-11`) with explicit `--plan-digest <sha256>` approval for remote pruning.
