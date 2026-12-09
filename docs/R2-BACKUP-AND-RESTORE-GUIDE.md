# R2 Media & Private Attachments Backup and Restore Guide — Suvra Technologies

- **Scopes**: `public_cms` (`suvra-public-media-local`) & `private_attachments` (`suvra-private-attachments-local`)
- **Governance Baseline**: Phase B06 Quarantine-First Lifecycle & `MEDIA_STORAGE_TIER_POLICY="standard_only"`

---

## 1. Local & Remote R2 Source Discovery (`r2Source.ts`)

1. **Miniflare v3 Discovery (`--persist-to`)**: Reads `<persistTo>/v3/r2/miniflare-R2BucketObject/*.sqlite` (`_mf_objects`) and resolves payload blobs from `suvra-public-media-local/blobs/<blob_id>` and `suvra-private-attachments-local/blobs/<blob_id>`. Also supports `--fixture-r2` directory trees for offline testing.
2. **Remote Paginated S3 Discovery (`scanRemoteS3R2Sources`)**: Uses AWS Signature V4 over HTTPS against `*.r2.cloudflarestorage.com` issuing `GET /<bucket>?list-type=2&continuation-token=...` with bounded `1,000`-key pages and `BACKUP_MAX_OBJECTS_PER_RUN` enforcement.

---

## 2. Quarantine, Lifecycle Exclusions & Consistency Verification

Every discovered R2 key is cross-referenced against D1 `media_assets`:
- **Automatically Excluded**:
  - Any key prefixed with `quarantine/` or containing `/quarantine/`.
  - Assets whose `lifecycle_status` is `quarantined`, `rejected`, `deleted`, or `delete_pending`.
- **D1 ↔ R2 Cross-Consistency**: Any `approved`, `in_review`, `validated`, or `withdrawn` `media_assets` row missing from its expected R2 bucket scope, or having mismatched `byte_size` or `sha256`, raises explicit `ConsistencyIssue` records and flags the backup run `incomplete` rather than falsely certifying partial media recovery.

---

## 3. Vault-Scoped Deduplication & Filename Confidentiality

- **Filename Protection**: Plaintext backup manifests (`manifests/<backupId>.manifest.json`) contain **only** opaque IDs (`pub-<uuid>`, `prv-<uuid>`), encrypted vault keys, byte counts, and SHA-256 ciphertext digests. Actual object keys, `mediaAssetId`, and sanitized filenames live strictly inside the AES-256-GCM encrypted `manifest_inventory` artifact (`objects/manifests/inv-<uuid>.inv.enc`).
- **Vault-Scoped Keyed HMAC Dedupe**:
  - Dedupe fingerprint = `HMAC-SHA256(manifestMacKey, "${scope}:${plaintextSha256}:${plaintextBytes}:${keyId}")`.
  - Scopes (`public_cms` vs `private_attachments`) **never cross-deduplicate**, and key rotation naturally creates distinct fingerprints under the new `keyId`.
  - Before reusing a blob, the orchestrator checks `destination.headObject(hit.vaultKey)` to confirm the ciphertext blob still exists in the vault with exact `ciphertextBytes`.

---

## 4. Isolated R2 Restore Scoping Rules

When restoring into `--target <dir>`:
- `approved` `public_cms` objects restore to `<target>/r2/public_cms/<objectKey>`.
- `approved` `private_attachments` objects restore to `<target>/r2/private_attachments/<objectKey>`.
- `withdrawn` objects are isolated cleanly into `<target>/r2/withdrawn_isolated/<scope>/<objectKey>`—guaranteeing previously withdrawn CMS assets never leak back into active public media directories during restore.
- Every restored file path passes `resolveStrictlyInsideBase()` (blocking `..` traversal, root escapes, and null bytes) and verifies both ciphertext and decrypted plaintext SHA-256 digests.
