# Backup & Disaster Recovery Threat Model — Suvra Technologies

- **Scope**: `tools/backup/`, local/OCI encrypted vaults, key custody, D1/R2 backup pipelines, and isolated DR restore workflows
- **Governance Alignment**: India Digital Personal Data Protection (DPDP) Act & B08-R3 Security Hardening

---

## 1. Fifteen Concrete Threats & Implemented Technical Controls

| # | Threat | Impact | Implemented B09 Control |
|---|---|---|---|
| **1** | **Storage / Vault Credential Compromise** | Unauthorized read/exfiltration of backup vault blobs | Zero-trust split custody: vault contains ciphertext only; `FileKeyManager` refuses co-locating `keystore.json` inside `BACKUP_LOCAL_VAULT_DIR`; keys stay strictly out of git and vault. |
| **2** | **Ciphertext Tampering / Bit-Flip Corruption** | Corrupted SQLite DB or backdoored media restored silently | Envelope `AES-256-GCM` `16`-byte authentication tags per chunk + SHA-256 ciphertext/plaintext verification in `orchestrator.ts`, `verify.ts`, and `restore.ts`. |
| **3** | **Chunk Truncation or Reordering** | Partial DB tail drop or swapped file blocks during decryption | `crypto.ts` tracks explicit `chunkCount` and binds `chunkIndex` + `isFinal` into per-chunk AAD (`AES-256-GCM`), failing immediately on truncation or swapped chunks. |
| **4** | **Nonce / IV Reuse Under Key** | Cryptographic confidentiality break in GCM | Fresh `crypto.randomBytes(12)` CSPRNG nonce generated for every encrypted chunk; AAD binds unique `artifactId` (`UUIDv4`), `scope`, and `chunkIndex`. |
| **5** | **Key Loss or Unverified Rotation Breaking Old Backups** | Permanent inability to decrypt recovery points | Multi-key `FileKeyManager` retains retired keys (`status: 'retired'`) inside `0o600` keystore; manifests store `keyId` explicitly so historical recovery points remain decryptable across rotations. |
| **6** | **Backup Bucket Accidental Public Exposure** | Internet read access to vault manifests/blobs | Plaintext manifests use opaque IDs only (`pub-<uuid>`, `prv-<uuid>`); private filenames/PII live inside encrypted `manifest_inventory`; OCI plan mandates private bucket + public block + customer keys. |
| **7** | **PII or Signed URL Leak in Manifests / Logs / Alerts** | Exposure of client emails, private docs, or Cloudflare pre-signed URLs | `logger.ts` redacts `X-Amz-Signature`, `Signature=`, bearer tokens, emails, and secrets; manifests omit enquiry PII and private R2 keys; Scenario 10 verifies zero PII across logs, state, alerts, manifests, and paths. |
| **8** | **SSRF via Malicious Endpoint Override** | Cloud metadata (`169.254.169.254`) or internal network probing | `config.ts` rejects non-HTTPS, credentials/queries, IP literals, loopback, and internal hosts outside simulation mode; pins OCI to `*.oraclecloud.com` and R2 to `*.r2.cloudflarestorage.com`. |
| **9** | **Path Traversal / Zip-Slip During Restore** | Overwriting arbitrary host or repo files from crafted R2 keys | `r2Source.ts` and `pathSafety.ts` reject leading `/`, `\0`, `..` path segments, and symlinks (`resolveStrictlyInsideBase`), ensuring containment inside `--target`. |
| **10** | **Symlink Attack on Staging or Restore Target** | Redirecting restore writes into `.wrangler/state` or repo files | `assertNoSymlinksAlongPath` and `assertSafeIsolatedRestoreTarget` inspect every path component (`lstatSync().isSymbolicLink()`) and explicitly block `.wrangler/state`, repo root, `dist/`, `dist-admin/`, and non-empty dirs. |
| **11** | **Stale Restore Resurrecting Revoked Admins / Client Case Studies / Pending Outbox Emails** | Old snapshot re-enables terminated access, exposes revoked client references, or double-emails leads | Mandatory `reconcile.ts` preserves `is_active = 0`, unpublishes case studies lacking active `client_authorizations`, forces `assistant_config.ai_backend_enabled = 0`, expires in-flight sessions/idempotency keys, and marks `pending` `enquiry_notifications` as `skipped`. |
| **12** | **Runaway Cloud Storage or API Request Billing** | Exceeding Cloudflare Free or OCI Always Free limits | `costPreflight.ts` fails closed on `10 GB` (`50%` of OCI `20 GB`), `25,000` req/month, `256 MiB`/run, and `2,000` objects/run; `storageOci.ts` fails fast on `401`/`403` without retry storms. |
| **13** | **Trial Expiry / Automated Prune Deleting Last Recovery Point** | Total loss of backups during OCI free-trial transition or bug | `retention.ts` always protects `protectedLastVerifiedBackupId`, keeps shared dedupe blobs referenced by any kept point, and defaults `prune` to `dry-run` (`BACKUP_RETENTION_ENABLED=false`). |
| **14** | **Concurrent Backup Lock Race Corrupting State** | Parallel cron/manual runs corrupting `backup-state.json` or dedupe index | Atomic `O_CREAT | O_EXCL` `backup.lock` (`locking.ts`) blocks concurrent runs (`LOCK_HELD`), recovers expired locks cleanly with audit alert, and writes state via atomic `fsync` + `rename`. |
| **15** | **Silent Backup Corruption / Incomplete Write** | Unnoticed unreadable snapshot discovered only during outage | Immediate post-upload authenticity & D1 decryption check in `orchestrator.ts`, interrupted runs marked `incomplete` with `0o700` staging scrub, and 4-level assurance progression up to `fully_recoverable`. |

---

## 2. DPDP Act Erasure Reconciliation

Under India's Digital Personal Data Protection (DPDP) Act, visitors or leads may request data erasure (`enquiries.deletion_requested_at` set, with `legal_hold = 0`). Because encrypted backup archives are **immutable for up to `14`–`28` days**:
1. Historical immutable backups are **not decrypted and rewritten in place**, preserving cryptographic integrity and auditability.
2. During any disaster recovery restore, `runPostRestoreSecurityReconciliation` (`reconcile.ts`) inspects `enquiries.deletion_requested_at` AND accepts an external suppression ledger (`erasedEnquiryIds`), immediately overwriting PII columns (`full_name = 'REDACTED'`, `email = 'redacted@erased.invalid'`, clearing `phone`, `company_name`, `project_description`, `internal_notes`, `ip_hash`, setting `status = 'archived'`) before restored data can serve traffic—unless `legal_hold = 1`.
3. Meanwhile, older backups holding un-erased snapshots naturally age out and are deleted within the bounded `<= 28` day (`4` weekly) retention window.
