# Backup Retention and Cost Control Policy — Suvra Technologies

- **Cost Posture**: `₹0 / $0` recurring spend inside Cloudflare Free + OCI Always Free
- **Retention Policy**: `14` daily recovery points + `4` weekly recovery points (`UTC` bucket calculation + `IST` audit display)
- **Prune Safety Default**: Strictly `dry-run` unless `--execute` AND (for remote) `BACKUP_RETENTION_ENABLED=true`

---

## 1. Ceiling Comparison: Suvra Internal Safety Limits vs. OCI Always Free

| Metric | OCI Always Free Allowance | Suvra Conservative Internal Limit (`BACKUP_MAX_*`) | Rationale |
|---|---|---|---|
| **Backup Storage** | `20 GB` Object Storage (Standard + Archive combined in home region) | **`10 GB` (`10,000,000,000` bytes)** | `50%` safety margin prevents billing drift if trial/credits change or temporary dedupe overlap spikes |
| **Monthly API Requests** | `50,000` requests/month | **`25,000` requests/month** | `50%` ceiling covers daily backups + verify checks + restore drills comfortably (`~300–1,500 req/mo` normal) |
| **Single Run Cap** | OCI multi-GB allowed | **`256 MiB` (`268,435,456` bytes)**, `2,000` objects max | Prevents runaway media loop or unintended snapshot recursion |

---

## 2. Fail-Closed Preflight & Threshold Alerts (`costPreflight.ts`)

Before creating snapshots or uploading ciphertext:
- **Overlap Buffer**: Multiplies projected new upload bytes by `1.15x` and projected API calls by `1.25x + 5` retries.
- **Threshold Alerts**:
  - `>= 70%` projected storage (`>= 7 GB`): Emits `STORAGE_WARNING_70` (`warning`).
  - `>= 90%` projected storage (`>= 9 GB`): Emits `STORAGE_CRITICAL_90` (`critical`).
- **Hard Stop (`skipped_budget`)**: Refuses run (`exitCode = 2`) if projected storage exceeds `BACKUP_MAX_STORAGE_BYTES`, monthly requests exceed `BACKUP_MAX_MONTHLY_REQUESTS`, estimated bytes exceed `BACKUP_MAX_RUN_BYTES`, objects exceed `BACKUP_MAX_OBJECTS_PER_RUN`, or vault usage cannot be queried (`PREFLIGHT_UNAVAILABLE_USAGE`).

---

## 3. Retention & Reference-Counted Dedupe Pruning (`retention.ts`)

1. Evaluates only `verified` runs sorted newest-first using UTC day (`YYYY-MM-DD`) and ISO week (`YYYY-Www`) buckets, recording both UTC and IST (`UTC+05:30`) timestamps.
2. Keeps newest `1` verified snapshot per distinct day up to `14` days, and newest `1` verified snapshot per distinct ISO week up to `4` weeks.
3. **Protected Invariants**:
   - **Last Verified Protection**: The newest verified backup (`protectedLastVerifiedBackupId`) is **never** eligible for pruning even if older than `14` days.
   - **Reference-Counted Dedupe Protection**: `vaultKeysToDelete` includes only blobs referenced by pruned runs that are **not referenced by any kept run**. Shared deduplicated R2 media blobs remain intact while older manifests expire safely.
   - **Dry-Run Default**: `cli.ts prune` defaults to `dryRun: true` (`executed: false`). Remote execution is blocked fail-closed unless `BACKUP_RETENTION_ENABLED="true"`.
