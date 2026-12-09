# Backup Configuration Reference — Suvra Technologies

- **Template File**: `tools/backup/.env.example` (never commit real `.env` files)
- **Validator**: `tools/backup/src/config.ts` (`validate-config` CLI command)

---

## 1. Core Mode & Safety Activation Gates

| Variable | Default (`.env.example`) | Safe Constraint | Description |
|---|---|---|---|
| `BACKUP_MODE` | `local` | `local \| simulation \| remote` | `remote` fails closed unless `BACKUP_REMOTE_ENABLED="true"` |
| `BACKUP_REMOTE_ENABLED` | `false` | `true \| false` | Master remote cloud execution kill-switch |
| `BACKUP_SCHEDULE_ENABLED` | `false` | `true \| false` | Master automated schedule activation flag |
| `BACKUP_RETENTION_ENABLED` | `false` | `true \| false` | Required `true` before destructive `--execute` remote pruning |
| `BACKUP_STORAGE_PROVIDER` | `local` | `local \| oci` | Destination adapter (`oci` requires remote or simulation mode) |

---

## 2. Local Vault & Key Management Variables

| Variable | Default | Security / Custody Rule |
|---|---|---|
| `BACKUP_LOCAL_VAULT_DIR` | *unset (defaults to `/tmp/suvra-backup-local/vault`)* | Private directory outside repo, `public/`, `dist/`, `dist-admin/`, and `.wrangler/state` |
| `BACKUP_STATE_DIR` | *unset (defaults to `/tmp/suvra-backup-local/state`)* | Stores `backup-state.json`, `backup.lock`, alerts; `0o700` permissions |
| `BACKUP_KEYSTORE_PATH` | *unset* | Local file keystore (`0o600`); **rejected if placed inside `BACKUP_LOCAL_VAULT_DIR`** |
| `BACKUP_ENCRYPTION_KEY_ID` | `suvra-backup-key-v1` | `3`–`64` chars matching `/^[a-zA-Z0-9._-]{3,64}$/` |

---

## 3. Cost & Throughput Ceilings

| Variable | Default | Allowed Range | Purpose |
|---|---|---|---|
| `BACKUP_MAX_STORAGE_BYTES` | `10000000000` (`10 GB`) | `1,024` – `10,000,000,000` | Internal conservative ceiling (`50%` of OCI Always Free `20 GB`) |
| `BACKUP_MAX_MONTHLY_REQUESTS` | `25000` | `10` – `25,000` | Monthly Class A/B request ceiling |
| `BACKUP_MAX_RUN_BYTES` | `268435456` (`256 MiB`) | `1,024` – `1 GiB` | Per-run transfer ceiling preventing runaway loops |
| `BACKUP_MAX_OBJECTS_PER_RUN` | `2000` | `1` – `20,000` | Caps total R2 objects inspected/backed up per run |
| `BACKUP_MAX_CONCURRENT_TRANSFERS` | `3` | `1` – `10` | Bounded transfer worker pool |
| `BACKUP_MAX_RETRIES` | `3` | `0` – `5` | Bounded exponential backoff on `429`/`5xx` |

---

## 4. Cloudflare & OCI Remote Integration Variables (Disabled in Local/Default Config)

| Variable | Host / Validation Rule |
|---|---|
| `BACKUP_CF_ACCOUNT_ID`, `BACKUP_D1_DATABASE_ID`, `BACKUP_CF_API_TOKEN` | Required only when `BACKUP_MODE=remote` (or `simulation`) |
| `BACKUP_R2_S3_ENDPOINT` | Must be HTTPS `*.r2.cloudflarestorage.com`; private/loopback/IP literals blocked outside `simulation` |
| `BACKUP_R2_PUBLIC_BUCKET`, `BACKUP_R2_PRIVATE_BUCKET`, `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` | Validated bucket slugs (`3`–`63` lowercase alphanumeric/hyphen); distinct buckets required |
| `BACKUP_OCI_NAMESPACE`, `BACKUP_OCI_REGION`, `BACKUP_OCI_BUCKET` | Official OCI region format (`ap-hyderabad-1`, etc.); target bucket `suvra-encrypted-backups` |
| `BACKUP_OCI_ENDPOINT` | Must be HTTPS matching `*.compat.objectstorage.<region>.oraclecloud.com` or `objectstorage.<region>.oraclecloud.com`; no creds/query/fragment; SSRF hosts blocked |
| `BACKUP_OCI_ACCESS_KEY_ID`, `BACKUP_OCI_SECRET_ACCESS_KEY` | OCI Customer Secret Key credentials loaded from env/secret store only (never logged or committed) |
