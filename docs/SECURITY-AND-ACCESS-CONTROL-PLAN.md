# Security and Access Control Plan — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — APPLIES TO FRONTEND + FUTURE CLOUDFLARE/OCI BACKEND`  
**Baseline**: Builds upon verified Phase 3/4 frontend security checks (`0` XSS sinks, `0` leaked secrets, `0` PII in `localStorage`).

---

## 1. Public Repository & Bundle Confidentiality Controls

1. **Zero Secret Commits**: Private credentials (`TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, mail provider keys, OCI backup encryption keys) reside solely in encrypted Cloudflare Worker Secrets (`wrangler secret put`) or CI/CD protected environment stores—never in `.env`, `.env.example`, or `VITE_*` variables.
2. **Pricing Confidentiality Gate**: Static `dist/` assets (`src/config/pricing.ts`) must never bundle internal draft prices. Numeric INR pricing enters the browser solely from `GET /api/pricing` when `pricingStatus === 'approved' && isPublished === true`.
3. **Automated CI Guardrail**: Retain static grep checks in CI against `dist/assets/*.js` verifying absence of unapproved price strings, secret variable patterns, and `dangerouslySetInnerHTML`.

---

## 2. Authentication & Zero Trust Admin Boundary (`Implemented in B02`)

- **Zero Custom Password Auth Risk**: `/admin/*` and `/api/admin/*` rely on **Cloudflare Zero Trust Access** (SSO + hardware key / OTP).
- **Cryptographic JWT Verification in Hono (`workers/suvra-api/src/lib/auth/jwt.ts`)**:
  1. Extract `CF-Access-Jwt-Assertion` header (or `CF_Authorization` cookie).
  2. Enforce strict `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` JWKS allowlist (SSRF protection) with TTL cache and automatic `kid` rotation refresh.
  3. Cryptographically verify `RS256` and `ES256` signatures via Web Crypto (`crypto.subtle`), plus `exp`/`nbf`, `iss`, and `aud === env.CLOUDFLARE_ACCESS_AUD`.
  4. Resolve user email against server-side RBAC role map (`owner` vs `editor` in `src/lib/auth/rbac.ts`); reject unknown emails or insufficient permissions with `HTTP 403`.
- **Fail-Closed Production Safeguard**: Local `wrangler dev` allows `DEV_AUTH_BYPASS` **only** when `APP_ENV="local"`, and `validateRuntimeConfig()` hard-blocks bypass flags in `staging`/`production`.

---

## 3. Public Intake, Request Integrity & Edge Abuse Protection (`Implemented in B02`)

- **Turnstile Verification (`src/lib/security/turnstile.ts`)**: Validates `turnstileToken` / `CF-Turnstile-Response` via Cloudflare `siteverify`, pinning returned `hostname` against `TURNSTILE_ALLOWED_HOSTNAMES` and checking `action`. Local bypass is strictly prohibited outside `APP_ENV="local"`.
- **Rate Limiting (`src/lib/security/rateLimit.ts`)**: `RateLimiterAdapter` with `InMemorySlidingWindowRateLimiter` and `CloudflareBindingRateLimiter` interface; fails closed (`503`) on adapter error and emits `X-RateLimit-*` + `Retry-After` headers.
- **Secure JSON Parsing (`src/lib/http/json.ts`)**: Enforces `application/json`, UTF-8 validity, prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), nesting depth limit (`12`), field count limit (`100`), and strict `Zod` validation.
- **Idempotency Replay & Conflict Guard (`src/lib/security/idempotency.ts`)**: Computes SHA-256 request fingerprints per key/method/path/IP-hash, replays cached `2xx` responses (`X-Idempotency-Replayed: true`), and blocks payload mismatches or concurrent in-flight collisions with `409 CONFLICT`.
- **IP Privacy & Audit Masking**: Client IPs are hashed daily with `SHA-256(ip|salt|YYYY-MM-DD)`, and security audit logs mask operator emails (`ab***@domain`).

---

## 4. R2 Object Storage & Media Security

- **Allowlisted MIME & Byte Limits**: Presigned uploads verify `Content-Type` against `['image/png', 'image/jpeg', 'image/webp', 'application/pdf']` and cap upload `Content-Length <= 5 MB` (verified again on upload completion).
- **No Scriptable Uploads**: Never allow `.svg`, `.html`, `.js`, or `.xml` uploads from user/enquiry attachments into public buckets (prevents stored XSS on asset origins).
- **Private Attachment Isolation**: Client attachments go exclusively to `suvra-private-attachments` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, served via `60s` signed URLs only to authenticated `owner`/`editor` admins.

---

## 5. Edge Security Headers, CORS & Audit Logging

- **Strict CORS**: Worker middleware responds with `Access-Control-Allow-Origin` matching only exact configured frontend origins (`VITE_SITE_URL` / staging origin); reject mismatched origins cleanly.
- **Production Security Headers (`public/_headers` + Worker)**:
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (enable after full custom domain HTTPS verification)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: SAMEORIGIN` (and `frame-ancestors 'self'` in CSP)
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - Production `Content-Security-Policy` restricting `script-src 'self' https://challenges.cloudflare.com`, `connect-src 'self' <api-origin> https://challenges.cloudflare.com`, `img-src 'self' data: <r2-public-origin>`, `style-src 'self' 'unsafe-inline'` (or nonce-based if SSR added).
- **Immutable Audit Trail**: Every admin mutation and CSV export appends to `audit_logs` (`actor_email`, `actor_role`, `action`, `target_id`, `created_at`).
- **Key Rotation Cadence**: Rotate `TURNSTILE_SECRET_KEY`, backup encryption keys, and webhook tokens every `180 days` or immediately upon team access change.
