# Security and Access Control Plan — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — APPLIES TO FRONTEND + FUTURE CLOUDFLARE/OCI BACKEND`  
**Baseline**: Builds upon verified Phase 3/4 frontend security checks (`0` XSS sinks, `0` leaked secrets, `0` PII in `localStorage`).

---

## 1. Public Repository & Bundle Confidentiality Controls

1. **Zero Secret Commits**: Private credentials (`TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, mail provider keys, OCI backup encryption keys) reside solely in encrypted Cloudflare Worker Secrets (`wrangler secret put`) or CI/CD protected environment stores—never in `.env`, `.env.example`, or `VITE_*` variables.
2. **Pricing Confidentiality Gate**: Static `dist/` assets (`src/config/pricing.ts`) must never bundle internal draft prices. Numeric INR pricing enters the browser solely from `GET /api/pricing` when `pricingStatus === 'approved' && isPublished === true`.
3. **Automated CI Guardrail**: Retain static grep checks in CI against `dist/assets/*.js` verifying absence of unapproved price strings, secret variable patterns, and `dangerouslySetInnerHTML`.

---

## 2. Authentication & Zero Trust Admin Boundary

- **Zero Custom Password Auth Risk**: Instead of storing fragile admin passwords/salts in D1, `/admin/*` and `/api/admin/*` rely on **Cloudflare Zero Trust Access** (SSO + hardware key / OTP).
- **Cryptographic JWT Verification in Hono**:
  1. Extract `CF-Access-Jwt-Assertion` header (or `CF_Authorization` cookie).
  2. Fetch and cache Cloudflare Access team public JWKS keys (`https://<team-domain>.cloudflareaccess.com/cdn-cgi/access/certs`).
  3. Verify RS256 signature, `exp`/`nbf` timestamps, `iss`, and exact `aud === env.CLOUDFLARE_ACCESS_AUD`.
  4. Resolve user email against server-side RBAC role map (`owner` vs `editor`); reject unknown emails with `HTTP 403`.
- **No Unauthenticated Admin Fallback**: Local `wrangler dev` uses an explicit `DEV_AUTH_BYPASS` flag bound **strictly absent** in staging/production `wrangler.toml` environments.

---

## 3. Public Intake & Edge Abuse Protection

- **Turnstile Verification**: Every `POST /api/enquiries` and `POST /api/contact` request validates `turnstileToken` via Cloudflare `siteverify` (comparing returned `hostname` and `action` against allowed production domains) before touching D1.
- **Rate Limiting**: Enforce Cloudflare WAF Rate Limiting rules + Worker IP/ASN sliding-window throttling (`5` enquiries / `15 min` per IP; `10` AI chat calls / `10 min` per session/IP).
- **Schema Validation & Sanitization**: Strict `Zod` `.strict()` schemas strip unknown fields, enforce bounded string lengths (`projectDescription <= 4000`, `message <= 500`), validate email format, and store plain text (HTML-escaped in notification emails).
- **IP Privacy**: Hash client IPs with a daily-rotating salt (`SHA-256(ip + dailySalt)`) for spam correlation rather than retaining raw PII IP logs indefinitely.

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
