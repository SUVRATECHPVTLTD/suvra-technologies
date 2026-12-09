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

## 2. Fail-Closed Preflight & Execution-Time Request Accounting (`costPreflight.ts`)

Before creating snapshots or executing any remote API calls:
- **Pre-Network Budget Gate**: `checkPreNetworkBudgetGate` executes BEFORE provider discovery, listing, HEAD, or upload requests and aborts immediately (`PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED`) if monthly headroom is exhausted.
- **Retry & Attempt Accounting**: Every provider attempt—including `429`/`503` retries, listing pagination, D1 async `/export` polling, and integrity reads—is tracked via `onRequestAttempt` and persisted conservatively in `monthlyRequestsByMonth` (while remaining explicitly distinct from OCI account-wide billing telemetry).
- **Finite Non-Negative Validation**: Invalid (`NaN`, `Infinity`, `< 0`) estimates are rejected cleanly (`INVALID_COST_ESTIMATE`).
- **Overlap Buffer & Threshold Alerts**: Applies `1.15x` projected storage overlap and `1.25x + 5` request headroom; emits `STORAGE_WARNING_70` (`>= 70%`) and `STORAGE_CRITICAL_90` (`>= 90%`).

---

## 3. Authenticated Retention & Reference-Counted Dedupe Pruning (`retention.ts`)

1. Evaluates verified recovery points sorted newest-first using UTC day (`YYYY-MM-DD`) and ISO week (`YYYY-Www`) buckets, recording both UTC and IST (`UTC+05:30`) timestamps.
2. Keeps newest `1` verified snapshot per distinct day up to `14` days, and newest `1` verified snapshot per distinct ISO week up to `4` weeks.
3. **B09-R2 Hardened Retention Invariants**:
   - **Authenticated Manifest Authority**: Retention cross-checks HMAC-SHA256-signed vault manifests directly rather than trusting poisoned/stale `backup-state.json` `referencedVaultKeys` indexes (`RETENTION_MANIFEST_AUTH_FAILED` fails closed on tamper or missing key).
   - **Dual Hold & Last-Verified Protection**: Always preserves `protectedLastVerifiedBackupId`, `legalHoldBackupIds`, `incidentHoldBackupIds`, and any unrelated destination objects.
   - **Stale Plan Digest Binding**: `--execute` optionally enforces `expectedPlanDigestSha256` (`RETENTION_STALE_PLAN`) and runs under the shared exclusive lease lock.
   - **Partial Failure Resilience**: If deletion fails mid-batch, state updates retain unremoved manifest records cleanly (`partialFailure: true`, accurately reporting `deletedKeys` vs `deletedManifestBackupIds`).
   - **Reference-Counted Dedupe Protection**: `vaultKeysToDelete` includes only blobs referenced solely by pruned runs and never referenced by any retained manifest.
   - **Dry-Run Default**: `cli.ts prune` defaults to `dryRun: true`; remote pruning stays disabled (`BACKUP_RETENTION_ENABLED="false"`).
