# Phase B02 Backend Security Report — Suvra Technologies

**Phase**: `B02 — Advanced API Security, Authentication, Authorization & Request Integrity`  
**Company**: Suvra Technologies (`Technology & Innovation Company`, Est. `2026` · Founder & CEO: `Ravi Ranjan` · HQ: `Ramdyalu, Muzaffarpur, Bihar, India – 842002`)  
**Verified B01 Baseline**: Commit `19bf1f03947950e6ea3d77ea8d6c2e9aee5c25ae`  
**Backend Package**: `workers/suvra-api/` (`Cloudflare Workers + Hono + TypeScript + Zod + Wrangler`)  
**Status**: `COMPLETED_AND_VERIFIED` (Remote cloud provisioning & D1 persistence remain intentionally deferred to `B03+`)

---

## 1. B02 Security Controls Implemented

### 1.1 Trusted Server-Generated Request IDs (`src/middleware/requestId.ts`)
- Every API request receives an authoritative server-generated UUIDv4 (`crypto.randomUUID()`) set on `c.get('requestId')` and returned in both `X-Request-Id` response headers and JSON error envelopes.
- Client-supplied `X-Request-Id` / `X-Correlation-Id` headers are never promoted into trusted response IDs or audit logs, preventing log forgery and trace spoofing.

### 1.2 Privacy-Safe Route-Based Logging (`src/lib/logger.ts`, `src/middleware/logger.ts`)
- Classifies requests into deterministic `routeScope` buckets (`public_meta`, `public_intake`, `admin_protected`, `unknown`).
- Recursively scrubs sensitive fields (`email`, `fullName`, `phone`, `projectDescription`, `authorization`, `cookie`, `turnstileToken`, `cfAccessJwtAssertion`, `rawBody`, `env`) plus inline JWT (`eyJ...`) and email substrings (`[REDACTED_JWT]`, `[REDACTED_EMAIL]`).
- Admin route logs emit `actorRole` only; client IP context is logged solely as a 12-character prefix of the daily-salted SHA-256 digest (`ipHashPrefix`).

### 1.3 Route-Specific CORS Isolation (`src/middleware/cors.ts`)
- Separates public browser origins (`ALLOWED_ORIGINS`) from isolated admin dashboard origins (`ADMIN_ALLOWED_ORIGINS`).
- Public marketing origins cannot read `/api/admin/*` routes (`403 FORBIDDEN` + `CORS_REJECTED` audit event).
- `Access-Control-Allow-Credentials: true` is emitted exclusively on allowlisted `/api/admin/*` origins, never on public endpoints or wildcards.

### 1.4 Hardened JSON Input Parsing (`src/lib/http/json.ts`)
- `parseSecureJsonBody<T>(c, schema, options?)` enforces:
  - `Content-Type: application/json` (or `+json`) -> otherwise `415 UNSUPPORTED_MEDIA_TYPE`.
  - Valid non-empty UTF-8 byte streams (`TextDecoder('utf-8', { fatal: true, ignoreBOM: false })`).
  - Prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`) in both raw JSON inspection and parsed keys.
  - Bounded structural complexity (max depth `12`, max key count `100`).
  - Strict `Zod` `.strict()` validation returning field-scoped `400 VALIDATION_ERROR` envelopes.

### 1.5 Rate Limiting & Privacy-Safe IP Hashing (`src/lib/security/rateLimit.ts`, `src/middleware/rateLimit.ts`)
- Defines `RateLimiterAdapter` with `InMemorySlidingWindowRateLimiter` (bounded LRU key cap) and `CloudflareBindingRateLimiter` wrapper for native Cloudflare bindings.
- Derives `SHA-256(ip|salt|YYYY-MM-DD)` so raw IP addresses are never logged or stored.
- Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429 RATE_LIMITED`.
- Fails closed (`503 INTERNAL_ERROR`) and records an audit event if the rate limiter adapter errors.

### 1.6 Cloudflare Turnstile Server Verification (`src/lib/security/turnstile.ts`, `src/middleware/turnstile.ts`)
- Verifies tokens (`CF-Turnstile-Response` header or `turnstileToken` body field) against `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
- Pins returned `hostname` to `TURNSTILE_ALLOWED_HOSTNAMES` and validates expected `action` (`security_verify` on the B02 integrity route).
- Local-only bypass (`ENABLE_DEV_TURNSTILE_BYPASS`) is strictly blocked (`500 CONFIG_ERROR`) in `staging` and `production`.

### 1.7 Cryptographic Zero Trust JWT Verification (`src/lib/auth/jwt.ts`, `src/middleware/zeroTrustAuth.ts`)
- Extracts `CF-Access-Jwt-Assertion` or `CF_Authorization` cookie tokens.
- Restricts JWKS fetches strictly to `https://*.cloudflareaccess.com/cdn-cgi/access/certs` (outbound host allowlisting).
- Caches JWKS keys with 5-minute TTL and refreshes automatically on unrecognized `kid` for seamless key rotation.
- Verifies `RS256` (`RSASSA-PKCS1-v1_5`) and `ES256` (`ECDSA P-256`) cryptographic signatures via Web Crypto (`crypto.subtle`), alongside `iss`, `aud`, `exp`, `nbf`, and `email`.

### 1.8 Owner & Editor RBAC (`src/lib/auth/rbac.ts`, `src/middleware/rbac.ts`)
- Maps verified identities server-side against `ADMIN_OWNER_EMAILS` (`owner`) and `ADMIN_EDITOR_EMAILS` (`editor`) allowlists; unallowlisted emails receive `403 FORBIDDEN`.
- Enforces granular permissions (`enquiries:read`, `enquiries:write`, `pricing:read`, `pricing:edit`, `pricing:approve`, `audit:read`, `security:inspect`, `settings:manage`), separating `editor` access (`/api/admin/me`) from `owner`-only security inspection (`/api/admin/security/context`).

### 1.9 Idempotency Service (`src/lib/security/idempotency.ts`, `src/middleware/idempotency.ts`)
- Validates `Idempotency-Key` format, computes SHA-256 canonical request fingerprints (`method:pathname:rawBodyBytes`), and scopes keys per client IP hash.
- Replays cached `2xx` responses safely with `X-Idempotency-Replayed: true` while preserving fresh security headers and server `X-Request-Id`.
- Rejects payload mismatches or concurrent in-flight keys with `409 CONFLICT`.

### 1.10 Security Audit Events & Production Safeguards (`src/lib/security/audit.ts`, `src/config/env.ts`)
- Records typed `SecurityAuditEvent` entries (`AUTH_SUCCESS`, `AUTH_FAILURE`, `RBAC_DENIED`, `TURNSTILE_VERIFIED`, `TURNSTILE_REJECTED`, `RATE_LIMIT_EXCEEDED`, `IDEMPOTENCY_REPLAYED`, `IDEMPOTENCY_CONFLICT`, `CORS_REJECTED`, `JSON_REJECTED`, `SECURITY_STATUS_INSPECTED`, `REQUEST_INTEGRITY_VERIFIED`) with masked emails (`ab***@domain`).
- `validateRuntimeConfig` evaluates lazily inside the Worker fetch handler (no global-scope random/I/O calls) and fails closed in `staging`/`production` when CORS origins, Turnstile keys/hostnames, Zero Trust `aud`/team domain/owner emails, or `IP_HASH_SALT` constraints are missing or bypass flags are enabled.

---

## 2. Verified Live & Automated Checks (Observed Results)

| Verification Step | Command / Target | Observed Outcome |
|---|---|---|
| Wrangler Typegen | `bun run --cwd workers/suvra-api cf-typegen` | `PASS` (`worker-configuration.d.ts` regenerated with B02 bindings) |
| Worker TypeScript Check | `bun run --cwd workers/suvra-api typecheck` | `PASS` (`0` errors across Worker sources & tests) |
| Worker Automated Suite | `bun run --cwd workers/suvra-api test` | `PASS` (`3` files, `25/25` tests passed: `api.test.ts` 10, `b02-security.test.ts` 9, `security-config.test.ts` 6) |
| Worker Dry-Run Bundle | `bun run --cwd workers/suvra-api build` | `PASS` (`Total Upload: 895.27 KiB / gzip: 149.79 KiB`, `dist-check` cleaned) |
| Live Local Worker Smoke | `wrangler dev --port 8787 --local` | `PASS` (`/api/health` `200`, `/api/version` `200`, `/api/admin/me` `401` / untrusted Origin `403`, `/api/security/verify-request` `200` + replay `X-Idempotency-Replayed: true` + mismatch `409` + non-JSON `415`; port `8787` cleanly stopped afterward) |
| Frontend Lint & Build | `npm run lint && npm run build` | `PASS` (`tsc --noEmit` 0 errors; Vite 8.4.0 built `2,135` modules in `1.68s`) |
| `dist/` Confidentiality Audit | `grep` scan on `dist/assets/*.js` | `PASS` (`DIST_CONFIDENTIALITY_OK` — zero draft pricing, Worker secrets, or `suvra-api` leakage) |
| Dependency Security Audits | `bun audit` & `bun audit --cwd workers/suvra-api` | `PASS` (`0` vulnerabilities across `151` root + `205` Worker packages) |
| Brand Asset Parity | `cmp -s` across `Suvra-Technologies-Brand-Assets/01-logos` & `public/brand/logos` | `PASS` (`4/4` official brand PNGs verified identical) |
| Headless Browser Audit | `node scripts/verify-browser.mjs` | `PASS` (`58` routes verified, `0` broken images, `53/53` SEO titles/descriptions unique, `cls: 0`, `pageHiddenPause: PASS`, `nestedReload: PASS`, `breadcrumbJsonLd: PASS`) |
| Cloud Provisioning / Deploy | — | **Intentional Stop Rule (`NOT EXECUTED`)**: Zero remote Cloudflare resources, D1 databases, or secrets provisioned in B02 |
