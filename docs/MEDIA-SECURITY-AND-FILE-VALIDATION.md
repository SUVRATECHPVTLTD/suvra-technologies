# Media Security & File Validation — Suvra Technologies

**Authoritative Source**: `workers/suvra-api/src/lib/media/` (`fileValidation.ts`, `screening.ts`, `tokens.ts`, `uploadService.ts`, `cmsMediaBinding.ts`)

---

## 1. Quarantine-First Upload Control Plane

Direct browser-to-public-bucket (`*.r2.dev`) writes are never permitted. All uploads execute through three guarded Worker steps:

1. **Session Initiation (`POST /api/admin/media/uploads`)**:
   - Sanitizes `originalFilename` (`sanitizeOriginalFilename`): rejects `..`, `/`, `\`, leading `.`, ASCII control bytes, missing extensions, and any extension outside `png | jpg | jpeg | webp | pdf`.
   - Enforces strict `bucketScope` <-> `category` <-> extension <-> `declaredMimeType` alignment (`validateScopeCategoryAndMime`).
   - Enforces scope byte ceilings (`MAX_IMAGE_UPLOAD_BYTES` up to `5 MiB` for `public_cms`; `MAX_PRIVATE_DOC_BYTES` up to `10 MiB` for `private_attachments`).
   - Reserves `declaredMaxBytes` atomically in D1 `storage_usage_counters`, creates `media_assets` (`lifecycle_status = 'quarantined'`) + `media_upload_sessions` (`upload_status = 'initiated'`), and signs a short-lived HMAC-SHA256 `uploadToken` (default `MEDIA_UPLOAD_TOKEN_TTL_SECONDS = 120`, bounds `15..600s`).
2. **Bounded Binary Streaming & Screening (`PUT /api/admin/media/uploads/:uploadId/content`)**:
   - Verifies `X-Upload-Token` in constant time (`verifyMediaUploadToken`), checking HMAC-SHA256 signature, `type: 'media_upload'`, `sid`, `aid`, `actor` email binding, `nonce`, and `exp`.
   - Rejects non-identity `Content-Encoding` compression bombs (`400 VALIDATION_ERROR`), mismatched `Content-Type` (`415 UNSUPPORTED_MEDIA_TYPE`), empty or oversized `Content-Length` headers (`400` / `413`), and any mismatch on optional `X-Content-Sha256` digests (`400` / `422`).
   - Reads the raw stream incrementally and immediately cancels/aborts on overflow above `declaredMaxBytes` (`413 PAYLOAD_TOO_LARGE`), releasing reserved quota cleanly.
   - Runs `validateUploadedBinary()` and `resolveMediaScreeningProvider()`, then writes the payload strictly into the R2 `quarantine/...` key before updating D1 session/asset rows. If malware screening flags the payload or screening is unconfigured, quarantine state is preserved/marked `quarantined` or blocked fail-closed (`422` / `503`), reserved quota is released, and audit events record the denial.
3. **Integrity-Verified Promotion (`POST /api/admin/media/uploads/:uploadId/complete`)**:
   - Reads the binary back from the R2 quarantine key, re-verifies byte length and SHA-256 digest against both the upload session and asset row, writes to the final non-predictable R2 key with `'standard'` custom metadata, deletes the quarantine key, and atomically transitions D1 state to `lifecycle_status = 'validated'` while moving `reserved_bytes` -> `active_bytes`.

---

## 2. Structural Binary & Polyglot Inspection (`fileValidation.ts`)

Client-declared `Content-Type` headers are treated purely as untrusted hints; every binary payload undergoes structural verification:

- **Polyglot & Executable Prefix Defense (`hasDangerousPolyglotPrefix`)**: Inspects leading bytes to reject `<svg`, `<?xml`, `<html`, `<!doctype html`, `<script`, Windows PE/MZ (`4D 5A`), ELF (`7F 45 4C 46`), and ZIP/Office/JAR (`50 4B 03 04`) containers (`422 VALIDATION_ERROR` `DANGEROUS_BINARY_SIGNATURE`).
- **PNG (`image/png`)**: Verifies `89 50 4E 47 0D 0A 1A 0A` signature, `IHDR` length/tag, non-zero dimensions, and trailing `IEND` chunk marker.
- **JPEG (`image/jpeg`)**: Verifies `FF D8 FF` SOI signature, walks JPEG segments (`C0` / `C1` / `C2` SOF dimensions), and verifies trailing `FF D9` EOI terminator.
- **WebP (`image/webp`)**: Verifies `RIFF....WEBP` header, RIFF payload bounds, and parses `VP8X`, `VP8L`, or `VP8 ` bitstream dimensions.
- **Decompression Bomb Bounds (`MAX_IMAGE_WIDTH`, `MAX_IMAGE_HEIGHT`, `MAX_IMAGE_PIXELS`)**: Rejects any image exceeding `4096` px width, `4096` px height, or `16,777,216` total pixels (`IMAGE_DIMENSIONS_EXCEEDED`).
- **PDF (`application/pdf`, `private_attachments` only)**: Verifies `%PDF-1.` header and trailing `%%EOF` marker, and rejects active-content PDF dictionaries (`/JavaScript`, `/JS`, `/OpenAction`, `/Launch`, `/RichMedia`, `/EmbeddedFile`) with `SUSPICIOUS_ACTIVE_PDF_CONTENT`.
- **Current Inspection Boundary (Honest Limit)**: Structural magic-byte, header, polyglot prefix, active-PDF token, SHA-256, and dimension bounds validation runs natively inside the Worker without external paid imaging services. Full raster pixel decoding/re-encoding and automated EXIF/XMP metadata stripping are **not** performed in B06; sensitive uploads requiring EXIF removal must be sanitized prior to upload or routed through a dedicated pre-cloud image pipeline in a later phase.

---

## 3. Malware Screening & Fail-Closed Production Behavior (`screening.ts`)

| `MEDIA_SCREENING_MODE` | Allowed Environments | Behavior |
|---|---|---|
| `synthetic_local` | `APP_ENV === "local"` **only** (`CONFIG_ERROR` in staging/prod) | Deterministically flags `EICAR-STANDARD-ANTIVIRUS-TEST-FILE` and `SUVRA_TEST_MALWARE_FLAG` (`quarantined_flagged` -> `422` + `MEDIA_QUARANTINED` audit log) for local Miniflare/Playwright verification; marks clean test binaries `'passed_synthetic_local'`. Does **not** perform real antivirus inspection. |
| `fail_closed_unconfigured` | Staging & Production **default** | Immediately blocks upload completion (`unconfigured_blocked` -> `503 SERVICE_UNAVAILABLE` + `MEDIA_QUARANTINED`), and `validateRuntimeConfig()` rejects enabling `ENABLE_MEDIA_STORAGE="true"` outside local while screening remains `fail_closed_unconfigured`. |
| `external_webhook` | Reserved configuration enum | Currently resolves to `failClosedUnconfiguredScreeningProvider` until a verified external AV scanning provider is integrated in a later pre-production phase. |

---

## 4. Short-Lived Token Binding & RBAC Isolation

- **HMAC-SHA256 Signing (`tokens.ts`)**: Both upload (`type: 'media_upload'`, TTL default `120s`, bounds `15..600s`) and download (`type: 'media_download'`, TTL default `60s`, bounds `10..300s`) tokens bind payload fields to lowercase `actor.email` and nonce, verified with constant-time signature comparison and `exp` window checks. Tokens are never logged or returned in public endpoints.
- **Role Isolation (`owner` vs `editor`)**:
  - `editor` can upload/read/edit non-governance text metadata and submit `public_cms` assets for review, and receives `403 FORBIDDEN` on any `private_attachments` filter/session/asset or governance field (`legalHold`, `retentionUntil`, `isClientAuthorizedProject`, `clientAuthorizationId`).
  - `owner` exclusively approves, withdraws, deletes, reconciles, generates private download tokens, and streams private downloads (`MEDIA_DOWNLOAD_TOKEN_ISSUED` + `MEDIA_DOWNLOADED` audited in D1).
