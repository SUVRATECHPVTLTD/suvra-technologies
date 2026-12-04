# Media Upload & Download API Contract — Suvra Technologies

**Router Modules**: `workers/suvra-api/src/routes/publicMedia.ts`, `workers/suvra-api/src/routes/adminMedia.ts`  
**Service Modules**: `workers/suvra-api/src/lib/media/{uploadService.ts,tokens.ts,reconciliationService.ts}`  
**Frontend Client**: `src/services/apiClient.ts` (`suvraApi`), `src/types/cms.ts`

---

## 1. Public Media Delivery Endpoint (`GET` / `HEAD /api/media/:assetId`)

| Method | Path | Feature Flag Gate | Cache-Control | Auth |
|---|---|---|---|---|
| `GET`, `HEAD` | `/api/media/:assetId` | `ENABLE_PUBLIC_MEDIA_DELIVERY="true"` (`503 SERVICE_UNAVAILABLE` when `"false"`) | `no-store` | Public (strict D1 + CMS + R2 preconditions) |

- **Unsupported Methods**: Any method other than `GET`, `HEAD`, or `OPTIONS` returns `405 METHOD_NOT_ALLOWED` with `Allow: GET, HEAD, OPTIONS`.
- **Mandatory Delivery Preconditions** (any mismatch fails closed with `404 NOT_FOUND` + `MEDIA_PUBLIC_ACCESS_DENIED` audit entry when the asset row exists):
  1. `assetId` matches `/^[a-zA-Z0-9-]{8,64}$/`.
  2. `bucket_scope === 'public_cms'` (any `private_attachments` asset ID always returns `404`).
  3. `lifecycle_status === 'approved'`, `validation_status === 'passed'`, and `screening_status IN ('passed_synthetic_local', 'passed_external')`.
  4. `sniffed_mime_type` is an allowed safe public image MIME (`image/png`, `image/jpeg`, `image/webp`).
  5. If `is_client_authorized_project === 1`, the linked `client_authorizations` row has `verification_status === 'verified'` and `(expires_at IS NULL OR expires_at > nowIso)`.
  6. Asset ID is actively referenced by `published_revision_id` on at least one `status = 'published'` and `review_status = 'approved'` record in `cms_articles` or `cms_case_studies` (with verified unexpired authorization check when `is_concept = 0`).
- **Response Headers (`200 OK`)**: `Content-Type` (exact sniffed MIME), `Content-Length`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin` (applied exclusively to verified public image streams so separate frontend Pages/local `:3000` origins can render verified `<img>` assets; denied/error/JSON/private routes retain `Cross-Origin-Resource-Policy: same-site`), `Cache-Control: no-store`, and `ETag` (on `GET`).

---

## 2. Zero Trust Protected Admin Media Endpoints (`/api/admin/media*`)

All `/api/admin/media*` routes enforce `Cloudflare Zero Trust` authentication (`CF-Access-Jwt-Assertion` or `APP_ENV="local"` test bypass), active D1 `admin_identities` RBAC checks, `ADMIN_ALLOWED_ORIGINS` CORS isolation, cross-site CSRF origin verification, `Cache-Control: no-store`, and `Cross-Origin-Resource-Policy: same-site`.

| Endpoint | Method | Required Permission | Role Access | Contract Summary |
|---|---|---|---|---|
| `/api/admin/media/uploads` | `POST` | `media:upload` (+ `media:private_upload` for `private_attachments`) | `owner` (both scopes), `editor` (`public_cms` without governance flags only) | Validates filename/scope/category/MIME/SHA-256 format, reserves D1 quota atomically (`409` on quota/pending exhaustion), inserts `quarantined` asset + `initiated` session, returns `201` with `uploadUrl` + `X-Upload-Token` (`ttl` default `120s`, `15..600s`) |
| `/api/admin/media/uploads/:uploadId` | `GET` | `media:read` (Owner for private sessions) | `owner` / `editor` | Inspects upload session status, measured byte count, SHA-256, `failureCode`, and `expiresAt` |
| `/api/admin/media/uploads/:uploadId/content` | `PUT` | `media:upload` (+ `media:private_upload` for private) | Initiating actor (`owner` or `editor` for `public_cms`; `owner` for private) | Verifies HMAC `X-Upload-Token`, rejects `Content-Encoding != identity`, enforces `Content-Type` and stream size `<= declaredMaxBytes` (`413` on overflow), runs structural validation + screening, writes to R2 `quarantine/...`, updates session to `uploaded_quarantine` |
| `/api/admin/media/uploads/:uploadId/complete` | `POST` | `media:upload` (+ `media:private_upload` for private) | Initiating actor or `owner` | Re-reads quarantine R2 object, verifies byte length and SHA-256 integrity, promotes object to final active R2 key, deletes quarantine key, commits `active_bytes`/`active_object_count`, and marks asset `'validated'` (`version = 2`) |
| `/api/admin/media` | `GET` | `media:read` | `owner` (all scopes), `editor` (auto-scoped to `public_cms`; `403` on explicit `private_attachments`) | Bounded (`limit <= 50`) pagination of `AdminSafeMediaSummary` + visible `storageCounters` |
| `/api/admin/media/:id` | `GET` | `media:read` | `owner` / `editor` (`403` on private asset for Editor) | Inspects sanitized `AdminSafeMediaSummary` (never exposes internal secrets or non-admin keys) |
| `/api/admin/media/:id/metadata` | `PATCH` | `media:edit_metadata` | `owner` / `editor` (draft/unapproved `public_cms` text only; governance mutations `legalHold`, `retentionUntil`, `clientAuthorizationId`, `isClientAuthorizedProject` blocked for `editor`) | Updates `altText`, `caption`, and Owner governance flags with optimistic `expectedVersion` locking |
| `/api/admin/media/:id/submit-review` | `POST` | `media:submit_review` | `owner` / `editor` (`owner` for private scope) | Transitions `'validated'` or `'rejected'` (when validation + screening passed) -> `'in_review'` (`expectedVersion`) |
| `/api/admin/media/:id/approve` | `POST` | `media:approve` | **`owner` only** | Transitions `'in_review'` -> `'approved'` after re-checking validation, screening, and client authorization validity (`expectedVersion`) |
| `/api/admin/media/:id/withdraw` | `POST` | `media:withdraw` | **`owner` only** | Transitions non-deleted asset -> `'withdrawn'` with required `reason` (`3..400` chars); public delivery immediately returns `404` |
| `/api/admin/media/:id/delete` | `POST` | `media:delete` | **`owner` only** | Blocks (`400 VALIDATION_ERROR`) if `legalHold = 1` or linked to a published article/case study; otherwise marks `delete_pending`, deletes R2 objects, transitions `'deleted'`, and releases active quota |
| `/api/admin/media/:id/download-token` | `POST` | `media:private_read` | **`owner` only** | Requires `ENABLE_MEDIA_STORAGE="true"` and (for private bucket) `ENABLE_PRIVATE_ATTACHMENTS="true"`; issues HMAC-SHA256 `X-Download-Token` (`ttl` default `60s`, `10..300s`) bound to `assetId`, `objectKey`, and `actor.email` |
| `/api/admin/media/:id/download` | `GET`, `HEAD` | `media:private_read` | **`owner` only** | Verifies `X-Download-Token` header or `token` query param cleanly; streams R2 binary with `Content-Disposition: attachment; filename="..."`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`; appends `MEDIA_DOWNLOADED` audit log on `GET` |
| `/api/admin/media/reconcile` | `POST` | `media:reconcile` | **`owner` only** | Executes bounded (`maxItemsPerBucket` `1..100`, default `50`) `dryRun` or live cleanup & D1/R2 quota recomputation |

---

## 3. Typed Frontend Client Contract (`src/services/apiClient.ts`)

- **Public Opt-In Flag (`VITE_ENABLE_MEDIA_API`)**: Defaults strictly to `"false"`. Public `/api/articles` and `/api/case-studies` `media` projections are ignored cleanly unless `VITE_ENABLE_MEDIA_API="true"` + `VITE_ENABLE_CMS_API="true"` + `VITE_API_BASE_URL` are explicitly configured.
- **Relative URL Validation (`suvraApi.resolvePublicMediaUrl`)**: Accepts only `/^\/?api\/media\/([a-zA-Z0-9-]{8,64})$/` and rejects `http://`, `https://`, `//`, `data:`, or traversal URLs so browsers render exclusively verified Worker-served media paths.
- **Typed Admin Media Methods**: Exported cleanly for future Zero Trust Admin Console (Phase B08+) with zero public admin route bundled in `dist/`.
