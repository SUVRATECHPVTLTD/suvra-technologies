# Disaster Recovery Runbook — Suvra Technologies

- **Recovery Time Objective (RTO)**: `<= 4 hours`
- **Recovery Point Objective (RPO)**: `<= 24 hours`
- **Owner Authority (`B10-R2` Enforced)**: Promoting restored artifacts to production requires: (1) a fresh, non-expired, non-replayed Ed25519-signed **`SignedSecurityReconciliationLedger`**, (2) a fresh Ed25519-signed **`SignedTrustedCurrentAdminRoster`** verifying active, unrevoked, explicitly recovery-authorized Owner authority (`--production-reauth`), (3) isolated 10-check application recovery verification (**`verify-app`** -> `fully_recoverable`), and (4) an independent Owner-signed **`SignedReopeningAuthorization`** (**`authorize-reopening`**). Verification uses offline-issued `verify-only` public keystores (`--auth-key-file`) isolated from both vault storage and AES backup keys. Forensic (`--no-reconcile`) restores remain permanently capped at `forensic_restored_unreconciled`. See `docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md`.

---

## 1. Decision Matrix: Cloudflare D1 Time Travel vs. Full B09-R2 / B10-R2 Encrypted Restore

| Criteria | Cloudflare D1 Time Travel | B09-R2 / B10-R2 Encrypted Off-Site Restore (`tools/backup`) |
|---|---|---|
| **Lookback Window** | Point-in-time within Cloudflare retention (`<= 7` days Free tier) | Up to `14` daily / `4` weekly immutable recovery points (`~28` days) |
| **Failure Domains Handled** | Accidental SQL `DELETE`/`UPDATE` inside intact Cloudflare D1 DB | Cloudflare account compromise/lockout, deleted D1 DB, corrupted R2 bucket, bad multi-migration rollback, >7 day incident, cross-service D1+R2 point-in-time recovery |
| **Overwrite Behavior** | In-place restore to timestamp/bookmark on existing DB | Strictly isolated target directory + schema/digest validation + mandatory fail-closed Post-Restore Security Reconciliation & durable single-host anti-replay ledger commit (`reconciliation-anti-replay.json`) |
| **Authorization & Reopening Gate** | Manual review required afterward | Fail-closed admin quarantine (`is_active = 0`) unless signed ledger + signed current Owner roster + `--production-reauth`; AI kill-switch `0`; notifications `skipped`; DPDP erasures applied; `verify-app` (`10` checks) -> `fully_recoverable` -> independent `authorize-reopening` |

---

## 2. Standard 6-State Restore, Application Probe & Reopening Workflow (`B10-R2`)

> **Remote Operations Cost Evidence**: Whenever fetching or listing from remote OCI/Cloudflare during DR, pass signed `--provider-usage-evidence <usage.json> --usage-auth-key-file <usage-verifier.ks.json>` (`<= 6h` TTL).

1. **Deep Integrity Check (never `--shallow` for DR sign-off)**:
   - `bun run tools/backup/src/cli.ts verify --backup-id <id> --json` (confirms `deep_verified` or `fully_recoverable`; `--shallow` yields `manifest_verified_shallow` only and does not prove ciphertext integrity).
2. **Isolated Restore Execution (`restore_tested`)**:
   - **Forensic/inspection only** (blocked permanently from prod activation -> `forensic_restored_unreconciled`):
     `bun run tools/backup/src/cli.ts restore --backup-id <id> --target /tmp/suvra-dr-forensic --confirm-isolated-restore`
   - **Authorized security-reconciled restore** (commits ledger consumption into `reconciliation-anti-replay.json` + `backup-state.json` under lock **before** emitting `restore-verification.json` -> `restore_tested`):
     `bun run tools/backup/src/cli.ts restore --backup-id <id> --target /tmp/suvra-dr-auth --confirm-isolated-restore --reconciliation-ledger /secure/path/ledger.signed.json --trusted-current-roster /secure/path/roster.signed.json --auth-key-file /etc/suvra/auth-verifier.ks.json --production-reauth`
3. **10-Check Isolated Application Recovery Probe (`verify-app` -> `fully_recoverable`)**:
   - Rehydrate restored `d1.sqlite` + `r2/` into an isolated Wrangler Miniflare / staging environment, run `verify-app` against it verifying all 10 live HTTP/data checks (`apiHealth`, `databaseReadiness`, `publishedContentAvailable`, `withdrawnContentDenied`, `publicMediaIntegrity`, `privateMediaAuthorized`, `adminIdentityIsolation`, `deactivatedIdentityRejected`, `aiDisabledState`, `notificationReplaySuppressed`), and persist Ed25519-signed `SignedApplicationRecoveryEvidence` (`application_recovery_evidence` purpose).
4. **Independent Owner Production Reopening Approval (`authorize-reopening`)**:
   - Issue offline Owner-signed `SignedReopeningAuthorization` (`reopening_authorization` purpose) bound to `backupId`, `backupManifestSha256`, `restoreRunId`, `applicationRecoveryEvidenceId`, and `reconciliationLedgerId`, then execute `authorize-reopening` before routing live traffic.

---

## 3. Twelve Concrete Disaster Recovery Scenarios

| # | Scenario | Action & Command | Verification & Reconciliation Gate | Est. RTO |
|---|---|---|---|---|
| **1** | **Recent accidental SQL delete in D1 (`< 24h`)** | Evaluate D1 Time Travel bookmark first; if R2 untouched, `wrangler d1 time-travel restore` to pre-incident bookmark. | Verify `22` tables + check `audit_logs` + run security posture check. | `15–30 min` |
| **2** | **Accidental `DROP TABLE` / destructive migration >7 days old** | `restore --backup-id <id> --target /tmp/suvra-dr-db --confirm-isolated-restore --reconciliation-ledger <ledger> --trusted-current-roster <roster> --auth-key-file <verifier.json> --production-reauth` | Validate `restore-verification.json`, re-apply clean migrations `0000`–`0005`, execute `verify-app` + `authorize-reopening`. | `45–90 min` |
| **3** | **R2 `public_cms` asset corruption or accidental delete** | Restore isolated target (`--target /tmp/suvra-dr-r2 --confirm-isolated-restore`), verify `r2/public_cms/` SHA-256 against manifest, re-upload verified assets. | Confirm `withdrawn` objects in `r2/withdrawn_isolated/` and `quarantine/` exclusions are NOT restored to live `public_cms`. | `30–60 min` |
| **4** | **R2 `private_attachments` loss** | Restore isolated target with Owner-only AES keystore; verify `r2/private_attachments/` SHA-256 & re-seed private bucket (`standard_only`). | Confirm zero private objects appear in `public_cms` bucket or public logs. | `45–90 min` |
| **5** | **Cloudflare Account Compromise / Lockout** | Lock/rotate Zero Trust Access & API tokens; issue fresh Ed25519 `SignedSecurityReconciliationLedger` + `SignedTrustedCurrentAdminRoster` excluding compromised admins; restore from OCI `suvra-encrypted-backups`. | All non-reauthorized/revoked admins stay `is_active = 0`; AI kill-switch `0`; `verify-app` confirms `403` on revoked actors prior to `authorize-reopening`. | `2–4 hours` |
| **6** | **Bot / Bug Flooding D1 Enquiries & Outbox Emails** | Restore pre-flood D1 snapshot; `reconcile.ts` marks pre-crash `pending` `enquiry_notifications` as `skipped` (`post_restore_reconciled`). | Confirm `verify-app` (`notificationReplaySuppressed`) passes with zero duplicate outbox emails. | `45–90 min` |
| **7** | **DPDP Erasure Request Received Before Outage** | Include `erasedEnquiryIds` inside `SignedSecurityReconciliationLedger` (plus snapshot `deletion_requested_at`) during `restore`. | Confirm `email = 'redacted@erased.invalid'` and PII scrubbed on restored DB (`legal_hold = 0`), while `legal_hold = 1` disputes remain preserved. | `45–90 min` |
| **8** | **Client Authorization Revoked Post-Snapshot** | Include `revokedClientAuthorizationIds` inside `SignedSecurityReconciliationLedger` during `restore`. | Confirm revoked `authorized_client_project` case studies & linked `ai_knowledge_entries` transition to `unpublished` (`404` in `verify-app`). | `30–60 min` |
| **9** | **Primary Encryption Key or Authorization Signing Key Rotated/Revoked** | Keep AES keystore containing `active` + `retired` keys (`0o600`, outside vault); issue rotated Ed25519 verifier keystore updating active/revoked public keys offline. | Manifest `keyId` routes decryption automatically to retired AES key; revoked auth keys fail closed (`AUTH_KEY_REVOKED`). | `30–60 min` |
| **10** | **Same-Size Corruption or Missing Blob Detected in Vault** | Run `verify --backup-id <id>` (never `--shallow`); corrupt run downgrades to `failed` (`unverified`). Pick fallback verified point; subsequent `backup` auto-repairs corrupt dedupe entries under runtime storage ceiling guards. | Confirm prior corrupted point cannot promote past `unverified` and new backup reaches `deep_verified`. | `30–60 min` |
| **11** | **Interrupted Mid-Flight Backup/Restore Left Lock or Partial State** | Inspect `backup.lock`; if owner PID crashed (`SIGKILL`), next run recovers stale lock (`LOCK_RECOVERED`), retains exact pre-dispatch request counts & prior anti-replay commits in `reconciliation-anti-replay.json`, scrubs staging, and blocks any replay of partially executed ledgers (`LEDGER_REPLAY_DETECTED`). | Issue fresh `ledgerRevision` if prior restore aborted post-ledger-commit; remember single-host & whole-host rollback boundaries. | `15–30 min` |
| **12** | **Cost Ceiling `90%` Critical Alert or Prune Authorization** | Supply fresh signed `SignedRemoteProviderUsageEvidence`, run `retention-plan --json`, review `planDigestSha256` + UTC/IST kept runs + holds (`legalHoldBackupIds` / `incidentHoldBackupIds`), then dry-run `prune` before explicit `--execute --plan-digest <sha256>`. | Confirm storage drops safely below `70%` (`< 7 GB`) while preserving HMAC-verified retained manifests & shared dedupe blobs. | `30–45 min` |
