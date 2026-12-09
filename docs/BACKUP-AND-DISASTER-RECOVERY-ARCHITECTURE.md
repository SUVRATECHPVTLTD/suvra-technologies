# Backup and Disaster Recovery Architecture — Suvra Technologies

- **Company**: `Suvra Technologies` (`Engineering Tomorrow. Empowering Today.`)
- **RPO Target**: `<= 24 hours` (daily automated run target `02:00 IST` / `20:30 UTC` previous day once Owner-activated)
- **RTO Target**: `<= 4 hours` (isolated D1 + R2 restore, integrity check, security reconciliation, and service re-binding)
- **Execution Runner**: Portable standalone CLI/runner under `tools/backup/` (zero Worker CPU-limit risk)

---

## 1. System Topology & Isolation Boundaries

Suvra Technologies intentionally decouples backup execution from Cloudflare edge request handlers:

```text
  [ Source Boundary ]                  [ Backup Engine (tools/backup) ]              [ Encrypted Off-Site Vault ]
  +-------------------------+          +-------------------------------+             +----------------------------+
  | Local: Miniflare        |  SQLite  | 1. Exclusive File Lock        |  AES-256    | Local Vault (Phase B09):   |
  |   --persist-to v3 D1/R2 | -------> | 2. Cost Preflight (10GB/25k)  | --GCM-----> |   vault/objects/{d1,pub,   |
  |                         |  + Blobs | 3. VACUUM INTO Snapshot (22)  |  + HMAC     |   prv,manifests}           |
  | Remote (Future Gate):   |          | 4. R2 Inventory & Quarantine  |             |                            |
  |   CF D1 Export API      |          | 5. Vault-Scoped HMAC Dedupe   |  Signed     | Remote OCI (Disabled Now): |
  |   CF R2 S3 List/Get     |          | 6. gzip + AES-256-GCM Chunked |  Manifests  |   suvra-encrypted-backups  |
  +-------------------------+          +-------------------------------+             +----------------------------+
                                                        |
                                                        v (Isolated Recovery Drill / DR)
                                       +-------------------------------+
                                       | 12-Step Safe Isolated Restore |
                                       | - Target path & symlink guard |
                                       | - integrity + FK + schema check
                                       | - Post-Restore Reconciliation |
                                       +-------------------------------+
```

### Why an Isolated Runner Instead of Worker Cron
- **Cloudflare Workers Free Tier (`10 ms` CPU limit)**: Streaming large R2 media sets, compressing SQLite dumps, and performing authenticated AES-256-GCM chunk encryption cannot safely complete within a `10 ms` Free Worker CPU budget.
- **Zero Edge Bundle Footprint**: Isolating `tools/backup/` keeps encryption keys, OCI endpoints, and manifest parsing out of edge Workers and completely unreachable from `www` (`dist/`) and `apps/admin` (`dist-admin/`).
- **CI/Operator Portability**: The exact same CLI commands run locally against Miniflare `--persist-to`, against GitHub Actions ephemeral runners, or in future Owner-authorized remote execution (`OCI` Standard Object Storage or GitHub OIDC runner).

---

## 2. State Machine & 4-Level Verification Assurance

### Run Lifecycle States (`state.ts`)
- `planned` -> `preflight_passed` -> `running` -> `snapshot_created` -> `encrypted` -> `uploaded` -> `verification_pending` -> `verified`
- Controlled failure/terminal states: `skipped_budget`, `incomplete` (interrupted mid-flight; existing verified backups untouched), `failed`, `cancelled`.

### Four-Level Assurance Model
1. `uploaded`: Manifest + D1 + inventory + R2 blobs uploaded to vault with HTTP/FS acknowledgment.
2. `integrity_verified`: Manifest HMAC-SHA256, ciphertext SHA-256, chunked AES-256-GCM tags, plaintext SHA-256, and SQLite 22-table fingerprint verified immediately post-upload or via `verify`.
3. `restore_tested`: Isolated target restore succeeded with schema/row-digest checks and Post-Restore Security Reconciliation (`restore`).
4. `fully_recoverable`: Both independent integrity verification and an isolated restore drill passed (`verify` after `restore`, or `restore` after `integrity_verified`).

---

## 3. Data Coverage Matrix

| Dataset | Scope / Criticality | Included | Encryption | Special Handling |
|---|---|---|---|---|
| **Core Business Tables (`17` tables)** | `business_critical` | Yes | Gzip + AES-256-GCM | Full D1 `VACUUM INTO` snapshot + canonical digests |
| **Operational / Replay Guards (`5` tables)** | `transient_operational` | Yes | Gzip + AES-256-GCM | Expired/reclaimed safely during Post-Restore Reconciliation |
| **Chat Transcript Tables** | **Prohibited** | **Never** | N/A | Snapshotter fails closed if any transcript table appears |
| **Public CMS Media (`public_cms`)** | R2 Active Assets | Yes | Chunked AES-256-GCM | `approved`/`withdrawn` backed up; `withdrawn` isolated on restore |
| **Private Attachments (`private_attachments`)** | R2 Client Evidence | Yes | Chunked AES-256-GCM | Object keys & original filenames encrypted inside `manifest_inventory` |
| **Quarantined / Rejected / Deleted Media** | R2 Excluded | **No** | N/A | Explicitly skipped (`quarantine/*`, `quarantined`, `rejected`, `deleted`, `delete_pending`) |
| **Browser `localStorage` / Theme** | Transient UI pref | No | N/A | Client-only theme state (`suvra-theme`, `suvra-admin-theme`) |
