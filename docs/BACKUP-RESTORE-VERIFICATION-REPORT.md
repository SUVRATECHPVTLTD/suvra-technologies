# Backup Restore Verification Report — Suvra Technologies

- **Verification Baseline**: Local Miniflare v3 (`--persist-to`) D1 (`22` tables, `6` migrations `0000`–`0005`) + isolated R2 scopes (`public_cms` & `private_attachments`) + Real Isolated `wrangler dev --local` Worker HTTP Rehydration + `B10-R2` Ed25519 Signing/Anti-Replay/Cost Controls
- **Latest Verified Run Date**: `2026-12-13` (`B09-R2` 34-scenario E2E + `31/31` backup automated tests across `9` files)
- **Engineering Note**: Measured local runs (`node:sqlite` + `node:crypto` + Wrangler Miniflare + loopback HTTP servers). Remote Cloudflare D1 async `/export` & OCI S3 uploads will experience higher network latency depending on region & media size (estimated `< 30–180s` for typical payloads inside the `<= 4 hour` RTO target).

---

## 1. Measured Local Backup, Deep Verify & Isolated Restore Benchmark

Executed against isolated migrated (`0000`–`0005`) & baseline-seeded Miniflare D1 databases (`22` verified tables):

| Phase | Observed Measurement | Notes |
|---|---|---|
| **Source D1 Size (`VACUUM INTO`)** | `557,056` bytes (`544 KiB`) | Consistent single-file SQLite snapshot covering all `22` tables |
| **Gzip + AES-256-GCM Ciphertext Size** | `41,230` bytes (`40.26 KiB`) | `~92.6%` compression reduction before vault write |
| **Full Backup Pipeline (`backupMs`)** | **`~195–240 ms`** | Renewable lease lock, signed usage evidence & execution cost preflight, `VACUUM INTO`, integrity/FK/digest checks, async gzip+encrypt, vault write, deep post-upload verify -> **`deep_verified`** |
| **Deep Integrity Verification (`verifyMs`)** | **`~83–110 ms`** | HMAC-SHA256 manifest verification, ciphertext/plaintext SHA-256 checks, AES-256-GCM decryption, `22`-table schema check |
| **12-Step Safe Isolated Restore (`restoreMs`)** | **`~69–85 ms`** | Direct `lstat` symlink & hard-link guards, decrypt, SQLite `PRAGMA integrity_check` & `foreign_key_check`, pre-reconcile canonical digest match, Ed25519 `verify-only` signed ledger + `SignedTrustedCurrentAdminRoster` verification, durable `reconciliation-anti-replay.json` commit before receipt write, op-owned staging zero-scrub -> **`restore_tested`** |
| **10-Check Isolated Worker Application Probe (`verify-app` & Scenario 30)** | **Verified End-to-End** | Rehydrated isolated D1 + R2 (`suvra-public-media-local`, `suvra-private-attachments-local`) mounted into `wrangler dev --local` HTTP listener (`127.0.0.1:8792`) -> Ed25519 `SignedApplicationRecoveryEvidence` promotes run to **`fully_recoverable`** |
| **Independent Reopening Gate (`authorize-reopening`)** | **Verified End-to-End** | Separate Owner-signed `SignedReopeningAuthorization` verified (`purpose: 'reopening_authorization'`) only after `applicationRecoveryVerified: true` |

---

## 2. Actual Automated & E2E Evidence (`2026-12-13` Verified)

- **Rehydrated R2 & Case Study Isolation (`Scenario 30` + `b10R2UsageCostAndAssurance.test.ts`)**:
  - Valid published concept case study returned HTTP `200` on `/api/case-studies`.
  - Revoked client case study automatically transitioned to `unpublished` during reconciliation and returned **HTTP `404`** publicly.
  - Approved linked public image streamed with **exact SHA-256 byte match**.
  - Withdrawn (`r2/withdrawn_isolated/`) and private attachments returned **HTTP `404`** on public `/api/media/*`.
  - Quarantined source media excluded cleanly from backup & restore (`excludedQuarantinedCount = 1`).
- **Temporal Authorization, Ed25519 Roster Binding & Replay Protection (`B10-R2.2`–`R2.4`, `Scenario 29`)**:
  - Missing `--reconciliation-ledger` or missing `--trusted-current-roster` locked down all admin accounts (`is_active = 0`, `productionActivationAllowed = false`).
  - Unsigned current roster arrays rejected fail-closed (`UNAUTHENTICATED_CURRENT_ROSTER_REJECTED`); revoked, inactive, demoted, wrong-email, wrong-environment, or unapproved owners blocked.
  - Ed25519 `verify-only` authorization keystores verified signatures without possessing private keys (`SIGNING_CAPABILITY_UNAVAILABLE`) and rejected raw/HKDF backup-key material reuse (`KEY_MATERIAL_REUSE_REJECTED`).
  - Pre-receipt crashes & `SIGKILL` subprocess kills persisted ledger consumption in `reconciliation-anti-replay.json` prior to receipt issuance (`LEDGER_REPLAY_DETECTED`); corrupt/reset/rolled-back anti-replay files halted restore fail-closed.
  - Reconciled isolated Worker rejected deactivated post-snapshot editor (`403`), authorized explicitly reauthorized active Owner (`200`, `aiBackendEnabled === false`), and streamed exact Owner-only private NDA PDF bytes (`200`, exact SHA-256 match).
- **Pre-Dispatch Accounting, Execution Budgets & 6-State Assurance (`B10-R2.5`–`R2.8`)**:
  - Mid-upload `SIGKILL` tests proved `cloudflare_d1`, `cloudflare_r2`, and `oci` pre-dispatch request counts survive process kill, track retries/pagination without double-counting, handle UTC month rollover, and block execution prior to exceeding budgets.
  - Forensic (`--no-reconcile`) restores remained capped at `forensic_restored_unreconciled` (non-upgradeable by later deep `verify`); `fully_recoverable` required verified 10-check application recovery evidence (`verify-app`) and separate `authorize-reopening`.
- **Populated Protected-State & Sentinel Preservation**:
  - Populated protected-state fixtures (`sqlite` + R2 sentinel blobs) stayed byte-identical (`SHA-256` invariant) across `b10R2ProtectedState.test.ts` and `Scenario 28`.
  - Default `workers/suvra-api/.wrangler/state` verified **ABSENT** (`0` files) across all suites on `2026-12-13`.
