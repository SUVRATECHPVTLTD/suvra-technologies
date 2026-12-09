# OCI Object Storage Integration Plan — Suvra Technologies

- **Provider**: Oracle Cloud Infrastructure (OCI) Object Storage — S3 Compatibility API
- **Target Private Bucket**: `suvra-encrypted-backups` (private visibility, public access disabled, versioning optional post-cutover)
- **Current Activation State**: **Disabled (`BACKUP_REMOTE_ENABLED=false`)** — simulated cleanly against loopback HTTP in B09

---

## 1. OCI Always Free Storage & Cost Alignment

- **OCI Always Free Allowance**: Up to `20 GB` combined Object Storage (Standard + Archive) in the tenancy's designated **home region**, plus up to `50,000` API requests/month.
- **Suvra Internal Safety Ceiling**: `10 GB` (`10,000,000,000` bytes via `BACKUP_MAX_STORAGE_BYTES`) and `25,000` monthly requests (`BACKUP_MAX_MONTHLY_REQUESTS`). Setting internal ceilings to `50%` of OCI Always Free caps eliminates surprise overage invoices (`70%` warning at `7 GB`, `90%` critical alert at `9 GB`).
- **Home Region Rule**: All Always Free resources (`suvra-encrypted-backups`) must be provisioned exclusively inside the tenancy's home region (e.g., `ap-hyderabad-1` or `ap-mumbai-1`). Non-home-region buckets do not qualify for Always Free storage.

---

## 2. Authentication & Network Security (`storageOci.ts`)

1. **AWS Signature V4 (`signS3Request`)**: Signs every `PUT`, `GET`, `HEAD`, `DELETE`, and `ListObjectsV2` request using OCI Customer Secret Keys (`AWS4-HMAC-SHA256`, `UNSIGNED-PAYLOAD` header matched to SHA-256 content digest `x-amz-content-sha256`).
2. **Strict Host Pinning (`validateOciEndpointUrl`)**:
   - Rejects plaintext HTTP, embedded credentials, query strings, fragments, and all private/RFC1918/loopback/metadata (`169.254.169.254`) endpoints outside `simulation` mode.
   - Permits only official OCI Object Storage endpoints matching `*.compat.objectstorage.<region>.oraclecloud.com` or `objectstorage.<region>.oraclecloud.com`.
3. **Failure Handling & Bounded Retries (`BACKUP_MAX_RETRIES <= 5`)**:
   - `429` Too Many Requests & `5xx` transient server errors retry with bounded exponential backoff (`Retry-After` honored cleanly up to retry cap).
   - `400`, `401`, and `403` authentication/permission denials fail fast immediately without wasting request quotas.

---

## 3. Remote Cutover Sequence (Owner-Authorized Only)

1. Provision private bucket `suvra-encrypted-backups` inside OCI home region with public access blocked and `₹1 / $1` tenancy billing budget alerts enabled.
2. Create dedicated OCI IAM User / Group (`suvra-backup-uploader`) scoped **only** to `manage objects in compartment ... where target.bucket.name='suvra-encrypted-backups'` (or split uploader vs read/restore Customer Secret Keys).
3. Inject secrets via ephemeral environment/CI secret vault (never `.env` committed to git), keep encryption keystore strictly separate from OCI IAM credentials, and verify end-to-end staging restore before enabling `BACKUP_REMOTE_ENABLED=true`.
