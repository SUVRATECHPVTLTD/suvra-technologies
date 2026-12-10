# Disaster Recovery Runbook — Suvra Technologies

- **Recovery Time Objective (RTO)**: `<= 4 hours`
- **Recovery Point Objective (RPO)**: `<= 24 hours`
- **Owner Authority (`B10.1` Enforced)**: Reopening restored bindings to production traffic requires explicit **active Owner (`Ravi Ranjan`)** authorization via a fresh, non-expired, anti-rollback HMAC-signed `SignedSecurityReconciliationLedger` signed by a **separate authorization signing authority** (`--production-reauth`). Without it—or when `--no-reconcile` is used—`restore` stays strictly isolated or forensic-only (`productionActivationAllowed: false`, never upgradeable via later deep `verify`). See `docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md`.

---

## 1. Decision Matrix: Cloudflare D1 Time Travel vs. Full B09 Encrypted Restore

| Criteria | Cloudflare D1 Time Travel | B09 / B09-R2 Encrypted Off-Site Restore (`tools/backup`) |
|---|---|---|
| **Lookback Window** | Point-in-time within Cloudflare retention (`<= 7` days Free tier) | Up to `14` daily / `4` weekly immutable recovery points (`~28` days) |
| **Failure Domains Handled** | Accidental SQL `DELETE`/`UPDATE` inside intact Cloudflare D1 DB | Cloudflare account compromise/lockout, deleted D1 DB, corrupted R2 bucket, bad multi-migration rollback, >7 day incident, cross-service D1+R2 point-in-time recovery |
| **Overwrite Behavior** | In-place restore to timestamp/bookmark on existing DB | Strictly isolated target directory + schema/digest validation + mandatory fail-closed Post-Restore Security Reconciliation |
| **Authorization & Security Gate** | Manual review required afterward | Fail-closed admin quarantine (`is_active = 0` unless verified ledger + `--production-reauth` explicitly reauthorizes Owner), AI kill-switch `0`, stale notifications `skipped`, revoked authorizations unpublished, DPDP erasures re-applied |

---

## 2. Standard Isolated Restore & Production-Reauth Workflow

1. **Deep Integrity Check (never `--shallow` for DR sign-off)**:
   - `bun run tools/backup/src/cli.ts verify --backup-id <id> --json` (confirm `assuranceLevel` is `integrity_verified` or `fully_recoverable`; `--shallow` yields `shallow_checked` only and does not prove ciphertext integrity).
2. **Isolated Restore Execution**:
   - Forensic/inspection restore (blocked from prod activation): `bun run tools/backup/src/cli.ts restore --backup-id <id> --target /tmp/suvra-dr-isolated --confirm-isolated-restore`
   - Authorized recovery restore: `bun run tools/backup/src/cli.ts restore --backup-id <id> --target /tmp/suvra-dr-auth --confirm-isolated-restore --reconciliation-ledger /secure/path/ledger.signed.json --production-reauth`
3. **Inspect Receipt & Isolated App Boot**:
   - Confirm `restore-verification.json` reports `productionActivationAllowed: true`, `schemaFingerprintMatch: true`, `preReconcileDigestsMatch: true`, and `aiBackendForcedDisabled: true`.
   - Rehydrate into disposable Wrangler/Miniflare `--persist-to` (or new staging D1+R2 bindings), confirm HTTP `/api/health`, `/api/case-studies`, `/api/media/*`, revoked `403`, and Owner `/api/admin/overview` (`aiBackendEnabled === false`) before cutover.

---

## 3. Twelve Concrete Disaster Recovery Scenarios

| # | Scenario | Action & Command | Verification & Reconciliation Gate | Est. RTO |
|---|---|---|---|---|
| **1** | **Recent accidental SQL delete in D1 (`< 24h`)** | Evaluate D1 Time Travel bookmark first; if R2 untouched, `wrangler d1 time-travel restore` to pre-incident bookmark. | Verify `22` tables + check `audit_logs` + run security posture check. | `15–30 min` |
| **2** | **Accidental `DROP TABLE` / destructive migration >7 days old** | `restore --backup-id <id> --target /tmp/suvra-dr-db --confirm-isolated-restore --reconciliation-ledger <ledger> --production-reauth` | Validate `restore-verification.json`, re-apply clean migrations `0000`–`0005`, verify `22` tables & canonical pre-reconcile digests. | `45–90 min` |
| **3** | **R2 `public_cms` asset corruption or accidental delete** | Restore isolated target (`--target /tmp/suvra-dr-r2 --confirm-isolated-restore`), verify `r2/public_cms/` SHA-256 against manifest, re-upload verified assets. | Confirm `withdrawn` objects in `r2/withdrawn_isolated/` and `quarantine/` exclusions are NOT restored to live `public_cms`. | `30–60 min` |
| **4** | **R2 `private_attachments` loss** | Restore isolated target with Owner-only keystore; verify `r2/private_attachments/` SHA-256 & re-seed private bucket (`standard_only`). | Confirm zero private objects appear in `public_cms` bucket or public logs. | `45–90 min` |
| **5** | **Cloudflare Account Compromise / Lockout** | Lock/rotate Zero Trust Access & API tokens; generate current `SignedSecurityReconciliationLedger` excluding compromised admins; restore from OCI `suvra-encrypted-backups` into clean isolation dir. | All non-reauthorized/revoked admins stay `is_active = 0`; AI kill-switch stays `0`; isolated app verification confirms `403` on revoked actors. | `2–4 hours` |
| **6** | **Bot / Bug Flooding D1 Enquiries & Outbox Emails** | Restore pre-flood D1 snapshot; `reconcile.ts` marks pre-crash `pending` `enquiry_notifications` as `skipped` (`post_restore_reconciled`). | Verify zero duplicate customer/founder notifications fire after recovery. | `45–90 min` |
| **7** | **DPDP Erasure Request Received Before Outage** | Include `erasedEnquiryIds` inside `SignedSecurityReconciliationLedger` (plus snapshot `deletion_requested_at`) during `restore`. | Confirm `email = 'redacted@erased.invalid'` and PII scrubbed on restored DB (`legal_hold = 0`), while `legal_hold = 1` disputes remain preserved. | `45–90 min` |
| **8** | **Client Authorization Revoked Post-Snapshot** | Include `revokedClientAuthorizationIds` inside `SignedSecurityReconciliationLedger` during `restore`. | Confirm revoked `authorized_client_project` case studies & linked `ai_knowledge_entries` transition to `unpublished` (`404` on `/api/case-studies/:slug`). | `30–60 min` |
| **9** | **Primary Encryption Key Retired / Multi-Key History** | Keep keystore containing `active` + `retired` keys (`0o600`, outside vault); run `verify` & `restore` normally. | Manifest `keyId` routes decryption automatically to matching retired key. | `30–60 min` |
| **10** | **Same-Size Corruption or Missing Blob Detected in Vault** | Run `verify --backup-id <id>` (never `--shallow`); corrupt run downgrades to `failed` (`assuranceLevel: 'none'`). Run `list` to pick verified fallback point; subsequent `backup` auto-repairs corrupt dedupe entries under fresh opaque IDs. | Confirm prior corrupted point cannot be restored blindly and new backup re-verifies cleanly. | `30–60 min` |
| **11** | **Interrupted Mid-Flight Backup Left Lease Lock** | Inspect `backup.lock`; if owner PID crashed/dead (`kill -0` false), next run recovers stale lock cleanly (`LOCK_RECOVERED`) without racing sibling processes, scrubs staging (`0o700`), and runs fresh snapshot. | Confirm prior verified recovery point still passes deep `verify`. | `15–30 min` |
| **12** | **Cost Ceiling `90%` Critical Alert or Prune Authorization** | Run `retention-plan --json`, review `planDigestSha256` + UTC/IST kept runs + holds (`legalHoldBackupIds` / `incidentHoldBackupIds`), then dry-run `prune` before explicit `--execute --plan-digest <sha256>`. | Confirm storage drops safely below `70%` (`< 7 GB`) while preserving authenticated retained manifests & shared dedupe blobs. | `30–45 min` |
