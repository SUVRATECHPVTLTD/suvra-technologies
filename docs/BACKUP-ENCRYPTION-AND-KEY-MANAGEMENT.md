# Backup Encryption and Key Management Specification — Suvra Technologies

- **Cipher Suite**: `AES-256-GCM` (`aes-256-gcm` via Node/Bun `node:crypto` OpenSSL/BoringSSL)
- **Authentication**: Per-chunk AEAD tag (`16` bytes) + Canonical JSON `HMAC-SHA256` signed manifests (HKDF-SHA256 derived MAC key)
- **Zero Plaintext Leak Guarantee**: All D1 snapshots, R2 media payloads, and sensitive R2 object inventories are encrypted before leaving staging.

---

## 1. Envelope Format (`crypto.ts`)

| Offset / Field | Description |
|---|---|
| `magic` | `"SUVBKP"` (`6` bytes) |
| `version` | `1` (single-chunk `v1`) or `2` (multi-chunk `v1-chunked`, default `1 MiB` chunk size) |
| `compression` | `0` (`none`) or `1` (`gzip`, used for SQLite snapshots & JSON inventories) |
| `keyId` | UTF-8 key identifier (`<= 64` bytes, supports rotation) |
| `chunkCount` | `uint32be` total chunks (`>= 1`, zero-length artifacts emit 1 explicit authenticated empty chunk) |
| Per-Chunk Record | `12`-byte CSPRNG IV + `uint32be` ciphertext length + ciphertext + `16`-byte GCM AuthTag |

### Per-Chunk AAD Binding (`computeChunkAad`)
Every chunk binds its Additional Authenticated Data to:
`"${envelopeVersion}|${compression}|${keyId}|${artifactId}|${scope}|${chunkIndex}|${isFinal}"`

This prevents:
- Ciphertext bit flips or tag forgery (`AES-256-GCM authentication failed`).
- Chunk reordering or chunk swapping between offsets (`chunkIndex` bound in AAD).
- Truncation attacks missing the tail (`isFinal` flag bound in AAD + chunkCount validation).
- Artifact/scope substitution (swapping a `public_cms` blob into `d1` or `private_attachments` fails AAD verification).

---

## 2. Key Custody Separation & Key Rotation (`keyManager.ts`)

1. **Key Separation**: `FileKeyManager` enforces `0o600` file permissions and **fails closed** (`SHARED_CUSTODY_VIOLATION`) if `BACKUP_KEYSTORE_PATH` resolves inside `BACKUP_LOCAL_VAULT_DIR`. Storage compromise never implies decryption key compromise.
2. **Domain-Separated MAC Subkey**: `deriveManifestMacKey(masterKey, keyId)` uses `crypto.hkdfSync('sha256', masterKey, keyId, 'suvra-backup-manifest-hmac-v1', 32)` so manifest authentication and dedupe HMAC keys are cryptographically independent from AES encryption keys.
3. **Zero-Downtime Key Rotation**: `rotateFileKeyManagerKey()` marks older keys as `retired` while retaining them inside `keystore.keys[]` for decryption and verification of existing recovery points (`14` daily / `4` weekly window). Retired keys are never used for new encryption.
4. **Destructive Memory & Staging Hygiene**: Temporary staging buffers run under `0o700` directories and `zeroAndRemoveDir()` overwrites staging files with `0` bytes before unlinking.
