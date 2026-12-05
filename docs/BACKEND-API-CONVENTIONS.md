# Backend API Conventions — Suvra Technologies (`suvra-api`)

**Applies To**: `workers/suvra-api/` (Cloudflare Workers + Hono + TypeScript + Zod)  
**Introduced**: Phase B01 (`Backend Foundation & Secure Development Environment`)

---

## 1. Canonical JSON Response Envelopes

Every HTTP response produced by `suvra-api` (except `204 No Content` on CORS preflight) sets `Content-Type: application/json` and uses one of two deterministic envelopes:

### Success Envelope (`2xx`)
```json
{
  "success": true,
  "data": {}
}
```

### Error Envelope (`4xx` / `5xx`)
```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Requested API endpoint was not found.",
    "requestId": "6e7550a8-7d69-4f7c-b39d-609b980e8f4b"
  }
}
```

Optional field-level validation issues (added in Phase B02+ write endpoints):
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "requestId": "...",
    "details": {
      "email": ["Please enter a valid email address."]
    }
  }
}
```

---

## 2. Canonical Error Codes

| HTTP Status | Error Code | Usage |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Malformed `Content-Length`, invalid UTF-8, prototype-pollution keys, depth/key limit overflow, or strict Zod failure |
| `401` | `UNAUTHORIZED` | Missing, expired, malformed, or cryptographically invalid Cloudflare Access JWT |
| `403` | `FORBIDDEN` | Disallowed route CORS `Origin` or insufficient RBAC permission / allowlist denial |
| `403` | `TURNSTILE_FAILED` | Missing, malformed, or failed Cloudflare Turnstile verification (`siteverify`, hostname pinning, or action mismatch) |
| `404` | `NOT_FOUND` | Unknown route or non-existent resource |
| `405` | `METHOD_NOT_ALLOWED` | Unsupported HTTP verb on a defined route (includes `Allow` header) |
| `409` | `CONFLICT` | `Idempotency-Key` payload fingerprint mismatch or concurrent in-flight execution conflict |
| `413` | `PAYLOAD_TOO_LARGE` | Request payload exceeds `MAX_BODY_BYTES` (enforced via header & byte stream) |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Missing or non-JSON `Content-Type` on JSON-only endpoints |
| `429` | `RATE_LIMITED` | Sliding-window IP-hash quota exceeded (includes `X-RateLimit-*` and `Retry-After`) |
| `429` | `AI_QUOTA_EXHAUSTED` | Daily Workers AI request/Neuron ceiling or per-session AI cap reached; client falls back to local deterministic FAQ |
| `500` | `CONFIG_ERROR` | Missing or unsafe runtime configuration or missing D1/rate-limiter bindings in staging/production (fail-closed) |
| `500` | `INTERNAL_ERROR` | Unexpected runtime failure (sanitized; never leaks stack traces, SQL, or bindings) |
| `503` | `SERVICE_UNAVAILABLE` | Downstream D1 database readiness check failure (`GET /api/ready`) or identity directory outage |

---

## 3. Request Correlation & Security Headers

- **`X-Request-Id`**: Always generated server-side as a fresh UUIDv4 (`crypto.randomUUID()`). Client-supplied `X-Request-Id` / `X-Correlation-Id` headers are never promoted into trusted audit/response `X-Request-Id` values (preventing log spoofing).
- **Idempotency Replay Header**: Replayed `2xx` responses from `Idempotency-Key` include `X-Idempotency-Replayed: true`.
- **Security Headers**:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
  - `Cross-Origin-Resource-Policy: same-site`
  - `Cache-Control: no-store` (default for dynamic/error API responses)

---

## 4. Route-Specific CORS vs. Authentication Boundary

- **Public Origins (`ALLOWED_ORIGINS`)**: Permitted on public routes (`/api/health`, `/api/ready`, `/api/version`, `/api/pricing*`, `/api/articles*`, `/api/case-studies*`, `/api/enquiries`, `/api/contact`) without credentials.
- **Isolated Admin Origins (`ADMIN_ALLOWED_ORIGINS`)**: Applied strictly to `/api/admin/*` with `Access-Control-Allow-Credentials: true` (including wildcard admin subpaths `/api/admin/pricing/*`, `/api/admin/articles/*`, `/api/admin/case-studies/*`, `/api/admin/enquiries/*`). Public marketing origins cannot access `/api/admin/*` via browser CORS, and cross-site browser mutations (`Sec-Fetch-Site: cross-site`) are blocked with `403 FORBIDDEN`.
- **Disallowed Browser Origins**: Requests carrying an unapproved `Origin` header are rejected with `403 FORBIDDEN` and emit a `CORS_REJECTED` audit event.
- **Non-Browser Probes**: Requests without an `Origin` header bypass browser CORS headers while still obeying Zero Trust JWT, RBAC, Turnstile, rate-limit, and body-limit protections.

---

## 5. B01–B05 Live Endpoints vs. Deferred Endpoints

| Endpoint | Phase Status | Contract |
|---|---|---|
| `GET /api/health` & `GET /api/version` | **Implemented (`B01`)** | `{ "success": true, "data": { "status": "ok" } }` and sanitized runtime metadata |
| `GET /api/ready` | **Implemented (`B03`)** | Executes real `SELECT 1` + table readiness probe against bound D1 (`200` or `503 SERVICE_UNAVAILABLE`) |
| `POST /api/security/verify-request` | **Implemented (`B02/B03`)** | **Local-only diagnostic probe** (`404 NOT_FOUND` in staging/production) |
| `POST /api/enquiries` & `POST /api/contact` | **Implemented (`B04`)** | Protected public intake gated by `ENABLE_ENQUIRY_INTAKE` (`"false"` default), Turnstile, and atomic D1 idempotency |
| `GET /api/pricing*`, `/api/articles*`, `/api/case-studies*` | **Implemented (`B05`)** | Public read endpoints with `Cache-Control: no-store`, gated by `ENABLE_PRICING_PUBLICATION` & `ENABLE_PUBLIC_CMS_API` (`"false"` default) |
| `GET/POST/PATCH /api/admin/pricing*`, `/articles*`, `/case-studies*`, `/enquiries*`, `/audit-logs`, `/me`, `/security/context` | **Implemented (`B02–B05`)** | Requires Zero Trust JWT + RBAC (`owner` / `editor`) + active `admin_identities` / allowlist verification |
| `POST /api/chat`, `/api/admin/assistant*`, `/api/admin/media/presign` | **Deferred (`B06+`)** | Workers AI assistant and Cloudflare R2 media uploads remain deferred until B06+ |


