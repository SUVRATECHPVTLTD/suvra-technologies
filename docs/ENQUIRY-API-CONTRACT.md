# Enquiry API Contract — Suvra Technologies (`workers/suvra-api`)

**Phase**: `B04 — Local Development & Synthetic Testing Only`  
**Status**: `Implemented Locally — Production Intake Disabled by Default (ENABLE_ENQUIRY_INTAKE="false", VITE_ENABLE_ENQUIRY_API="false")`

---

## 1. Activation & Safety Gates

Both frontend and backend enforce independent activation controls:
- **Frontend (`src/services/apiClient.ts`)**: Remote submission requires **both** `VITE_ENABLE_ENQUIRY_API="true"` **and** a non-empty `VITE_API_BASE_URL`. Setting `VITE_API_BASE_URL` alone preserves `preview-draft` mode (`Email Draft` / `WhatsApp`).
- **Backend (`workers/suvra-api/src/config/env.ts` & `src/routes/enquiries.ts`)**:
  - `ENABLE_ENQUIRY_INTAKE` defaults to `"false"`; requests receive `HTTP 503 SERVICE_UNAVAILABLE` until explicitly enabled.
  - Outside `APP_ENV="local"`, `ENABLE_ENQUIRY_INTAKE="true"` fails closed at startup unless `ENFORCE_TURNSTILE="true"`, `ENFORCE_ZERO_TRUST="true"`, non-draft `ALLOWED_PRIVACY_NOTICE_VERSIONS`, and explicit `ENQUIRY_RETENTION_DAYS` are configured.

---

## 2. Public Intake Endpoints (`POST /api/enquiries` & `POST /api/contact`)

Both routes share the same canonical validation, security, and D1 transaction pipeline (`D1EnquiryTransactionService`) and are registered in `workers/suvra-api/src/lib/security/routes.ts` (`public.enquiries`, `public.contact`):

- **Allowed Methods**: `POST`, `OPTIONS` (`405 METHOD_NOT_ALLOWED` for others).
- **CORS Profile**: `public` (`ALLOWED_ORIGINS`, `allowCredentials: false`).
- **Allowed Headers**: `Content-Type`, `X-Request-Id`, `Idempotency-Key`, `CF-Turnstile-Response`.
- **Rate Limit**: `5` requests per `15` minutes per IP bucket (`RATE_LIMIT_POLICIES.enquiry`); returns `429 RATE_LIMITED` + `Retry-After`.
- **Required Header**: `Idempotency-Key` (`8..64` URL-safe characters matching `/^[a-zA-Z0-9._-]{8,64}$/`).
- **Caching**: `Cache-Control: no-store`.

### 2.1 Canonical Request Schema (`CanonicalEnquiryPayloadSchema`)

Strict Zod schema (`.strict()`, rejecting unexpected administrative/internal keys such as `status`, `lawfulBasis`, `internalNotes`, `referenceCode`, `retentionUntil`, `legalHold`):

| Field | Type & Rules | Notes |
|---|---|---|
| `sourceChannel` | `'start_project' \| 'contact_page' \| 'contact_quick'` (optional) | `/api/enquiries` defaults to `'start_project'`; `/api/contact` coerces to `'contact_page'` or `'contact_quick'`. |
| `fullName` | `string` (`2..120` chars, no control chars) | Supports international Unicode names. |
| `email` | `string` (RFC email, `5..160` chars, lowercased) | Normalized server-side. |
| `phone` | `string \| null` (optional, `7..32` chars, `7..20` digits, `[+\d()\s-]+`) | Supports Indian & international formats; empty strings normalize to `null`. |
| `companyName` | `string \| null` (optional, `1..160` chars) | Empty strings normalize to `null`. |
| `services` | `string[]` (deduplicated against `VERIFIED_SERVICE_SLUGS`) | Requires `>= 1` slug for `'start_project'`; permits `[]` (general enquiry) for `'contact_page'` / `'contact_quick'`. |
| `projectDescription` | `string \| null` (optional, `15..4000` chars when non-empty) | Empty strings normalize to `null`. |
| `budgetRange` | `string \| null` (`2..120` chars; required for `start_project`) | Defaults to `'Custom Pricing — Request a Quote'` on `/api/contact` when omitted. |
| `timeline` | `'Flexible / Exploratory' \| '4 – 8 Weeks' \| '2 – 4 Months' \| 'Ongoing Partnership'` | Defaults to `'Flexible / Exploratory'` on `/api/contact` when omitted. |
| `enquiryNoticeAcknowledged` | `boolean` (must be `true`) | Explicit privacy notice acknowledgement. |
| `processingConsent` | `boolean` (required `true` when `ENQUIRY_PROCESSING_BASIS="consent"`) | Tracked separately from notice acknowledgement. |
| `marketingConsent` | `boolean` (optional, defaults `false`) | Optional; unchecked by default. |
| `privacyNoticeVersion` | `string` (`2..40` chars, `[a-zA-Z0-9._-]+`) | Must match server `ALLOWED_PRIVACY_NOTICE_VERSIONS`. |
| `turnstileToken` | `string` (optional when `ENABLE_DEV_TURNSTILE_BYPASS="true"`, required when `ENFORCE_TURNSTILE="true"`) | Stripped from business idempotency fingerprint before hashing. |

### 2.2 Canonical Success Response (`201 Created`)

```json
{
  "success": true,
  "data": {
    "mode": "submitted",
    "referenceCode": "SUV-2026-8F3K7P2M9X",
    "status": "new",
    "timestampIso": "2026-12-01T12:00:00.000Z",
    "notice": "Your enquiry has been received and recorded by Suvra Technologies."
  }
}
```

- **Reference Code Format**: `SUV-<UTC_YEAR>-<10 Crockford Base32 chars>` (`50` bits CSPRNG entropy). Never grants read/lookup access to enquiry records.
- **Replayed Success**: Returns `201 Created` with the stored minimal confirmation envelope plus `X-Idempotency-Replayed: true`.

### 2.3 Canonical Error Responses (`{ success: false, error: { code, message, requestId, details? } }`)

- `400 VALIDATION_ERROR`: Missing `Idempotency-Key`, invalid fields, unverified service slug, unexpected admin fields, or unapproved notice version.
- `403 FORBIDDEN` / `TURNSTILE_FAILED`: Origin rejected by CORS policy or failed/expired Turnstile token.
- `409 CONFLICT`: Identical `Idempotency-Key` currently `in_progress` or reused with a different canonical business payload (`PAYLOAD_MISMATCH`), or stale reservation fencing failure.
- `413 PAYLOAD_TOO_LARGE`: Request exceeds `MAX_BODY_BYTES` (`65536` bytes default).
- `415 UNSUPPORTED_MEDIA_TYPE`: Non-`application/json` payload.
- `429 RATE_LIMITED`: IP bucket exceeded (includes `Retry-After` header).
- `503 SERVICE_UNAVAILABLE`: Intake disabled (`ENABLE_ENQUIRY_INTAKE="false"`) or D1 database unavailable.

---

## 3. Protected Admin Lead Management Endpoints

Protected by `createCorsMiddleware` (`adminAllowedOrigins`), `createRateLimitMiddleware` (`RATE_LIMIT_POLICIES.admin`), `createZeroTrustAuthMiddleware` (cryptographic RS256/ES256 JWT + persistent `admin_identities` status check + CSRF `Sec-Fetch-Site`/Origin validation), `requirePermission`, and `Cache-Control: no-store`:

- `GET /api/admin/enquiries` (`enquiries:read` — `owner`, `editor`): Bounded pagination (`limit` `1..50`, `offset` `0..100000`), optional `status` filter; returns minimal list projection (`AdminEnquiryListItem`) omitting `projectDescription`, `internalNotes`, `phone`, and `ipHash`.
- `GET /api/admin/enquiries/:id` (`enquiries:read` — `owner`, `editor`): Strict `[a-zA-Z0-9-]{8,64}` ID validation; returns full `AdminEnquirySummary` detail (excluding `ipHash`).
- `PATCH /api/admin/enquiries/:id/status` (`enquiries:triage` — `owner`, `editor`): Requires `{ status, expectedVersion, internalNotes? }`; enforces `ENQUIRY_STATUS_TRANSITIONS` (`400 VALIDATION_ERROR` on disallowed transitions) and optimistic concurrency (`409 CONFLICT` on `version` mismatch).
