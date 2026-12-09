# Backup Restore Verification Report — Suvra Technologies

- **Verification Baseline**: Local Miniflare v3 (`--persist-to`) D1 (`22` tables, `6` migrations `0000`–`0005`) + isolated R2 scopes (`public_cms` & `private_attachments`)
- **Run Date**: `2026-12-08`
- **Engineering Note**: All timings below are **actual measured local timings** (`node:sqlite` + `node:crypto` + local vault). Remote Cloudflare D1 async `/export` & OCI S3 uploads will experience higher network latency depending on region & media size (estimated `< 30–180s` for typical payloads, bounded comfortably inside the `<= 4 hour` RTO target).

---

## 1. Measured Local Backup, Deep Verify & Isolated Restore Benchmark

Executed against an isolated migrated (`0000`–`0005`) & baseline-seeded Miniflare D1 database (`14` unpublished services + `assistant_config` + metadata):

| Phase | Observed Measurement | Notes |
|---|---|---|
| **Source D1 Size (`VACUUM INTO`)** | `557,056` bytes (`544 KiB`) | Consistent single-file SQLite snapshot covering all `22` tables |
| **Gzip + AES-256-GCM Ciphertext Size** | `41,230` bytes (`40.26 KiB`) | `~92.6%` compression reduction before vault write |
| **Full Backup Pipeline (`backupMs`)** | **`195 ms`** | Exclusive lock, cost preflight, `VACUUM INTO`, integrity/FK/digest checks, encrypt, vault write, post-upload verify |
| **Deep Integrity Verification (`verifyMs`)** | **`83 ms`** | HMAC-SHA256 manifest verification, ciphertext/plaintext SHA-256 checks, AES-256-GCM decryption, `22`-table schema check |
| **12-Step Safe Isolated Restore (`restoreMs`)** | **`69 ms`** (`73 ms` wall) | Path/symlink guards, decrypt, SQLite integrity & FK pragmas, pre-reconcile canonical digest match, Post-Restore Security Reconciliation, receipt write, staging zero-scrub |

---

## 2. Full-Featured Synthetic D1 + R2 Restore Drill (`scripts/verify-b09-e2e.mjs`)

- **R2 Scope Verification**:
  - Restored `public_cms` active assets (`articles/b09-hero.png`) matching original `SHA-256` bytes.
  - Restored `private_attachments` evidence (`evidence/b09-nda-proof.pdf`) matching original `SHA-256` bytes under `0o600`/`0o700` isolated directories.
  - Excluded `quarantine/b09-pending.png` cleanly (`excludedQuarantinedCount = 1`).
  - Isolated `withdrawn` asset (`articles/b09-withdrawn.png`) strictly into `r2/withdrawn_isolated/public_cms/` so revoked public assets cannot re-enter active public paths.
- **Post-Restore Security Reconciliation Verification**:
  - `admin_identities.is_active = 0` (`adm-b09-revoked`) preserved (`0`).
  - `cms_case_studies` referencing revoked `client_authorizations` (`cs-b09-revoked`) automatically transitioned to `unpublished`.
  - `assistant_config.ai_backend_enabled` forcibly reset from `1` -> `0` (fail-closed kill-switch).
  - Stale `pending` `enquiry_notifications` (`notif-b09-pending`) marked `skipped` (`post_restore_reconciled`) preventing duplicate email dispatches.
  - DPDP erasure target (`enq-b09-dpdp`) scrubbed to `email = 'redacted@erased.invalid'`.
- **Assurance Progression**: Upgraded cleanly from `integrity_verified` -> `fully_recoverable` after `verify` re-ran post-restore.
