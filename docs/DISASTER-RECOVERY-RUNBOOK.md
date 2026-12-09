# Disaster Recovery Runbook — Suvra Technologies

- **Recovery Time Objective (RTO)**: `<= 4 hours`
- **Recovery Point Objective (RPO)**: `<= 24 hours`
- **Owner Authority**: Infrastructure restores impacting staging/production bindings require Owner (`Ravi Ranjan`) confirmation.

---

## 1. Decision Matrix: Cloudflare D1 Time Travel vs. Full B09 Encrypted Restore

| Criteria | Cloudflare D1 Time Travel | B09 Encrypted Off-Site Restore (`tools/backup`) |
|---|---|---|
| **Lookback Window** | Point-in-time within Cloudflare retention (`<= 7` days Free tier) | Up to `14` daily / `4` weekly immutable recovery points (`~28` days) |
| **Failure Domains Handled** | Accidental SQL `DELETE`/`UPDATE` inside intact Cloudflare D1 DB | Cloudflare account compromise/lockout, deleted D1 DB, corrupted R2 bucket, bad multi-migration rollback, >7 day incident, cross-service D1+R2 point-in-time recovery |
| **Overwrite Behavior** | In-place restore to timestamp/bookmark on existing DB | Safe isolated recovery target + schema/digest validation + mandatory Post-Restore Security Reconciliation |
| **Security Reconciliation** | Manual review required afterward | Automated (`is_active = 0` preserved, AI kill-switch `0`, stale notifications `skipped`, revoked authorizations unpublished, DPDP erasures re-applied) |

---

## 2. Twelve Concrete Disaster Recovery Scenarios

| # | Scenario | Action & Command | Verification & Reconciliation Gate | Est. RTO |
|---|---|---|---|---|
| **1** | **Recent accidental SQL delete in D1 (`< 24h`)** | Evaluate D1 Time Travel bookmark first; if R2 untouched, `wrangler d1 time-travel restore` to pre-incident bookmark. | Verify `22` tables + check `audit_logs` + run security posture check. | `15–30 min` |
| **2** | **Accidental `DROP TABLE` / destructive migration >7 days old** | `bun run tools/backup/src/cli.ts restore --backup-id <id> --target /tmp/suvra-dr-db --confirm-isolated-restore` | Validate `restore-verification.json`, re-apply clean migrations `0000`–`0005`, inspect pre-reconcile row counts. | `45–90 min` |
| **3** | **R2 `public_cms` asset corruption or accidental delete** | Restore isolated target (`--target /tmp/suvra-dr-r2`), verify `r2/public_cms/` SHA-256 against manifest, re-upload verified assets. | Confirm `withdrawn` objects in `r2/withdrawn_isolated/` are NOT restored to live `public_cms`. | `30–60 min` |
| **4** | **R2 `private_attachments` loss** | Restore isolated target with Owner-only keystore; verify `r2/private_attachments/` SHA-256 & re-seed private bucket (`standard_only`). | Confirm zero private objects appear in `public_cms` bucket or public logs. | `45–90 min` |
| **5** | **Cloudflare Account Compromise / Lockout** | Lock/rotate Zero Trust Access & API tokens; fetch verified archive from OCI `suvra-encrypted-backups` into clean isolation dir. | Mandatory full reconciliation ensures compromised admins (`is_active = 0`) stay revoked and AI kill-switch stays `0`. | `2–4 hours` |
| **6** | **Bot / Bug Flooding D1 Enquiries & Outbox Emails** | Restore pre-flood D1 snapshot; `reconcile.ts` marks pre-crash `pending` `enquiry_notifications` as `skipped`. | Verify zero duplicate customer/founder notifications fire after recovery. | `45–90 min` |
| **7** | **DPDP Erasure Request Received Before Outage** | Pass erased enquiry IDs (`erasedEnquiryIds` or `deletion_requested_at`) during `restore`. | Confirm `email = 'redacted@erased.invalid'` and PII scrubbed on restored DB (`legal_hold = 0`). | `45–90 min` |
| **8** | **Client Authorization Revoked Shortly Before Snapshot Corruption** | Restore verified snapshot; `reconcile.ts` checks `client_authorizations.verification_status` vs `cms_case_studies.status`. | Confirm revoked `authorized_client_project` case studies transition to `unpublished`. | `30–60 min` |
| **9** | **Primary Encryption Key Retired / Multi-Key History** | Keep keystore containing `active` + `retired` keys; run `verify` & `restore` normally. | Manifest `keyId` routes decryption automatically to matching retired key. | `30–60 min` |
| **10** | **Corrupted Latest Backup Detected (`TAMPER` / `incomplete`)** | Run `list` to pick newest earlier `integrity_verified` / `fully_recoverable` recovery point; `verify --backup-id <prev>` before `restore`. | Alert triage root cause before running fresh backup. | `30–60 min` |
| **11** | **Interrupted Mid-Flight Backup Left Staging Lock** | Next backup automatically detects expired `backup.lock`, emits `LOCK_RECOVERED`, cleans staging, and creates fresh snapshot. | Confirm prior verified recovery point passes `verify --deep`. | `15–30 min` |
| **12** | **Cost Ceiling `90%` Critical Alert Triggered** | Run `retention-plan` & audit unused `retired` blobs; inspect R2 growth before manually authorizing `prune --execute`. | Confirm storage drops safely below `70%` (`< 7 GB`) while protecting last verified backup. | `30–45 min` |
