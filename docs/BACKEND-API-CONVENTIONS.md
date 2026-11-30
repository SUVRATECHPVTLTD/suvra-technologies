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
| `400` | `VALIDATION_ERROR` | Malformed request headers (`Content-Length`) or Zod schema failure |
| `401` | `UNAUTHORIZED` | Missing or invalid Cloudflare Zero Trust / auth assertion (B04+) |
| `403` | `FORBIDDEN` | Disallowed CORS `Origin`, failed Turnstile check (B02+), or insufficient RBAC role |
| `404` | `NOT_FOUND` | Unknown route or non-existent resource |
| `405` | `METHOD_NOT_ALLOWED` | Unsupported HTTP verb on a defined route (includes `Allow` header) |
| `413` | `PAYLOAD_TOO_LARGE` | Request payload exceeds `MAX_BODY_BYTES` (enforced via header & byte stream) |
| `429` | `RATE_LIMITED` | IP / session quota exceeded (B02+ / B05+) |
| `500` | `CONFIG_ERROR` | Missing or unsafe runtime configuration in staging/production |
| `500` | `INTERNAL_ERROR` | Unexpected runtime failure (sanitized; never leaks stack traces, SQL, or bindings) |

---

## 3. Request Correlation & Security Headers

- **`X-Request-Id`**: Generated as UUIDv4 when absent or invalid; preserves safe caller-supplied correlation tokens matching `^[a-zA-Z0-9_-]{8,64}$`. Returned on both responses and JSON error envelopes.
- **Security Headers**:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
  - `Cross-Origin-Resource-Policy: same-site`
  - `Cache-Control: no-store` (default for dynamic/error API responses)

---

## 4. CORS vs. Authentication Boundary

- **Strict Origin Allowlist**: Only origins explicitly listed in `ALLOWED_ORIGINS` receive `Access-Control-Allow-Origin: <matched-origin>` and `Vary: Origin`. Wildcard `*` is rejected at config validation time.
- **Disallowed Browser Origins**: Requests carrying an unapproved `Origin` header are rejected with `403 FORBIDDEN` without `Access-Control-Allow-Origin`.
- **Non-Browser Probes**: Requests without an `Origin` header (e.g., server health checks or `curl`) bypass browser CORS headers while still obeying all auth, rate-limit, and body-limit protections.
- **CORS Is Not Authentication**: Admin and mutation endpoints in B02–B04 independently verify Turnstile tokens or cryptographic `CF-Access-Jwt-Assertion` signatures.

---

## 5. B01 Live Endpoints vs. Deferred Endpoints

| Endpoint | B01 Status | Contract |
|---|---|---|
| `GET /api/health` | **Implemented (Liveness Only)** | `{ "success": true, "data": { "status": "ok" } }` — never fabricates `d1Connected` before D1 provisioning |
| `GET /api/version` | **Implemented (Sanitized Metadata)** | `{ "success": true, "data": { "service", "version", "environment" } }` — zero secret/account leakage |
| `POST /api/enquiries`, `GET /api/pricing`, `POST /api/chat`, `/api/admin/*` | **Deferred (`B02–B05`)** | Not mounted in B01; documented in [`API-ENDPOINT-INVENTORY.md`](./API-ENDPOINT-INVENTORY.md) |
