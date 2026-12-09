# Backup Restore Verification Report — Suvra Technologies

- **Verification Baseline**: Local Miniflare v3 (`--persist-to`) D1 (`22` tables, `6` migrations `0000`–`0005`) + isolated R2 scopes (`public_cms` & `private_attachments`) + Real Isolated `wrangler dev --local` Worker HTTP Rehydration
- **Run Date**: `2026-12-09` (`B09-R2`)
- **Engineering Note**: All timings below are actual measured local runs (`node:sqlite` + `node:crypto` + Wrangler Miniflare). Remote Cloudflare D1 async `/export` & OCI S3 uploads will experience higher network latency depending on region & media size (estimated `< 30–180s` for typical payloads, bounded cleanly inside the `<= 4 hour` RTO target).

---

## 1. Measured Local Backup, Deep Verify & Isolated Restore Benchmark

Executed against isolated migrated (`0000`–`0005`) & baseline-seeded Miniflare D1 databases (`22` verified tables):

| Phase | Observed Measurement | Notes |
|---|---|---|
| **Source D1 Size (`VACUUM INTO`)** | `557,056` bytes (`544 KiB`) | Consistent single-file SQLite snapshot covering all `22` tables |
| **Gzip + AES-256-GCM Ciphertext Size** | `41,230` bytes (`40.26 KiB`) | `~92.6%` compression reduction before vault write |
| **Full Backup Pipeline (`backupMs`)** | **`~195–240 ms`** | Renewable lease lock, pre-network budget & cost preflight, `VACUUM INTO`, integrity/FK/digest checks, async gzip+encrypt, vault write, deep post-upload verify |
| **Deep Integrity Verification (`verifyMs`)** | **`~83–110 ms`** | HMAC-SHA256 manifest verification, ciphertext/plaintext SHA-256 checks, AES-256-GCM decryption, `22`-table schema check |
| **12-Step Safe Isolated Restore (`restoreMs`)** | **`~69–85 ms`** | Direct `lstat` symlink & hard-link guards, decrypt, SQLite `PRAGMA integrity_check` & `foreign_key_check`, pre-reconcile canonical digest match, Post-Restore Security Reconciliation, receipt write, op-owned staging zero-scrub |
| **Isolated Wrangler Worker HTTP Recovery (`Scenario 30`)** | **Verified End-to-End** | Rehydrated isolated D1 + R2 (`suvra-public-media-local`, `suvra-private-attachments-local`) mounted into `wrangler dev --local` HTTP listener (`127.0.0.1:8792`) |

---

## 2. Actual Isolated Application Recovery Verification (`securityHardeningR2.test.ts` Test #26 & `verify-b09-e2e.mjs` Scenarios 25–31)

- **Rehydrated R2 & Case Study Isolation**:
  - Valid published concept case study (`b09-valid-concept-case` / `valid-case-study`) returned HTTP `200` on `/api/case-studies`.
  - Revoked client case study (`b09-revoked-client-case` / `post-revoked-client-case`) automatically transitioned to `unpublished` during reconciliation and returned **HTTP `404`** publicly.
  - Approved linked public image (`asset-b09-pub` / `ma-pub-001`) streamed with **exact SHA-256 byte match**.
  - Withdrawn (`asset-b09-wth` / `ma-wth-001`, segregated to `r2/withdrawn_isolated/`) and private attachment (`asset-b09-prv` / `ma-prv-001`) returned **HTTP `404`** on public `/api/media/*`.
  - Quarantined source media excluded cleanly from backup & restore (`excludedQuarantinedCount = 1`).
- **Temporal Authorization, RBAC & Private Download Verification**:
  - Unauthenticated `/api/admin/overview` & `/api/admin/media/:id/download-token` returned **HTTP `401`** under Zero Trust enforcement.
  - Restore without `--reconciliation-ledger` + `--production-reauth` locked down all admin accounts (`is_active = 0`, `productionActivationAllowed = false`, `activationBlockedReason = 'CURRENT_RECONCILIATION_LEDGER_UNAVAILABLE'`).
  - Restore with HMAC-signed `SignedSecurityReconciliationLedger` + `--production-reauth` rejected deactivated post-snapshot editor (`403 Forbidden`), authorized explicitly reauthorized active Owner (`200 OK`, confirming `assistant.aiBackendEnabled === false`), and streamed exact Owner-only private NDA PDF bytes (`200 OK`, exact SHA-256 match).
- **Populated Protected-State & Sentinel Preservation**:
  - Populated protected-state fixtures (`sqlite` + R2 sentinel blobs) stayed byte-identical (`SHA-256` invariant) across restore target rejections and `zeroAndRemoveDir` unauthorized-target rejections (`Scenario 28` & `Test #25`).
  - Default `workers/suvra-api/.wrangler/state` verified untouched (`exists=false, files=0`) across all E2E suites.
