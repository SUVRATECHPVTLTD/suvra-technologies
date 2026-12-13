# Backup Retention and Cost Control Policy — Suvra Technologies

- **Cost Posture**: `₹0 / $0` recurring spend inside Cloudflare Free + OCI Always Free
- **Retention Policy**: `14` daily recovery points + `4` weekly recovery points (`UTC` bucket calculation + `IST` audit display)
- **Prune Safety Default**: Strictly `dry-run` unless `--execute` AND (for remote) `BACKUP_RETENTION_ENABLED=true`

---

## 1. Ceiling Comparison: Suvra Internal Safety Limits vs. OCI Always Free

| Metric | OCI Always Free Allowance | Suvra Conservative Internal Limit (`BACKUP_MAX_*`) | Rationale |
|---|---|---|---|
| **Backup Storage** | `20 GB` Object Storage (Standard + Archive combined in home region) | **`10 GB` (`10,000,000,000` bytes)** | `50%` safety margin prevents billing drift, temp overlap spikes, or concurrent external account consumption |
| **Monthly API Requests** | `50,000` requests/month | **`25,000` requests/month** | `50%` ceiling covers daily backups + verify checks + restore drills comfortably (`~300–1,500 req/mo` normal) |
| **Single Run Cap** | OCI multi-GB allowed | **`256 MiB` (`268,435,456` bytes)**, `2,000` objects max | Prevents runaway media loop or unintended snapshot recursion |

---

## 2. Authenticated Usage Evidence, Durable Pre-Dispatch Accounting & Execution-Time Guards (`B10-R2.5`–`R2.7`)

### Authenticated Account-Wide Usage Evidence (`SignedRemoteProviderUsageEvidence v2.0.0`)
- All 5 remote CLI operations (`preflight`, `backup`, `verify`, `restore`, `prune`) require signed `SignedRemoteProviderUsageEvidence` (`--provider-usage-evidence` + `--usage-auth-key-file`, key purpose `provider_usage_evidence`, `<= 6h` validity window) unless strictly local.
- Evidence is bound fail-closed to target provider, Cloudflare account/D1/R2 identifiers, OCI tenancy/region/namespace/bucket destination, permitted operations, `alwaysFreeEligibleVerified: true`, and `explicitRemoteActivationApproved: true`.
- Evaluates account-wide baseline consumption (`accountWideStorageBytesUsed`, `accountWideMonthlyRequestsUsed`) plus every local request dispatched and ciphertext storage byte reserved since `capturedAtUtc`. Self-declared or local-vault-only estimates are rejected (`remote_unverified`).

### Crash-Safe Pre-Dispatch Request Accounting (`createDurableRequestAccountant`)
- Persists incremented per-provider counters (`cloudflare_d1`, `cloudflare_r2`, `oci`, `local_sim`) plus `monthlyRequestsByMonth` to `backup-state.json` under lock **before** dispatching each outbound HTTP call (`attachPreDispatchAccounting`).
- Survives abrupt mid-upload `SIGKILL` process termination without under-counting, includes retries (`429`/`503`), R2 list pagination, and D1 `/export` polling without double-counting, and accurately splits UTC midnight month rollovers.

### Execution-Time Budget & Ceiling Enforcement (`createExecutionTimeCostGuards`)
- Enforces `PRE_NETWORK_REQUEST_BUDGET_EXHAUSTED` before provider discovery, rejects invalid/non-finite numeric estimates (`INVALID_COST_ESTIMATE`), applies `1.25x` dedupe-miss headroom in preflight, warns at `70%` (`STORAGE_WARNING_70`), and halts **before** crossing `90%` critical storage (`STORAGE_CRITICAL_90_BLOCKED`), `10 GB` ceiling, or `25,000` request ceiling (`MONTHLY_REQUEST_BUDGET_EXCEEDED` / provider allowances) even during retries, pagination, or corrupt-dedupe re-upload repairs.

### External Consumption Uncertainty Caveat
- Because `backup-state.json` cannot directly observe external scripts or manual console operations executed elsewhere in Cloudflare/OCI after `capturedAtUtc`, signed usage evidence expires within `<= 6h`, retains `50%` free-tier headroom, and surfaces explicit `postCaptureConsumerUncertaintyNotice` warnings.

---

## 3. Authenticated Retention & Reference-Counted Dedupe Pruning (`retention.ts`)

1. Evaluates verified recovery points sorted newest-first using UTC day (`YYYY-MM-DD`) and ISO week (`YYYY-Www`) buckets, recording both UTC and IST (`UTC+05:30`) timestamps.
2. Keeps newest `1` verified snapshot per distinct day up to `14` days, and newest `1` verified snapshot per distinct ISO week up to `4` weeks.
3. **Hardened Retention Invariants**:
   - **Authenticated Manifest Authority**: Retention cross-checks HMAC-SHA256-signed vault manifests directly rather than trusting poisoned/stale `backup-state.json` `referencedVaultKeys` indexes (`RETENTION_MANIFEST_AUTH_FAILED` fails closed on tamper or missing key).
   - **Dual Hold & Last-Verified Protection**: Always preserves `protectedLastVerifiedBackupId`, `legalHoldBackupIds`, `incidentHoldBackupIds`, and any unrelated destination objects.
   - **Stale Plan Digest Binding**: `--execute` enforces `expectedPlanDigestSha256` (`RETENTION_STALE_PLAN`) and runs under the shared exclusive lease lock.
   - **Partial Failure Resilience**: Pre-dispatch accounting records every `DELETE` attempt; if deletion fails mid-batch, state updates preserve unremoved manifest records cleanly (`partialFailure: true`, reporting `deletedKeys` vs `deletedManifestBackupIds`).
   - **Reference-Counted Dedupe Protection**: `vaultKeysToDelete` includes only blobs referenced solely by pruned runs and never referenced by any retained manifest.
   - **Dry-Run Default**: `cli.ts prune` defaults to `dryRun: true`; remote pruning stays disabled (`BACKUP_RETENTION_ENABLED="false"`).
