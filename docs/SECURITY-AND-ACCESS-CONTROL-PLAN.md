# Security and Access Control Plan — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — APPLIES TO FRONTEND + FUTURE CLOUDFLARE/OCI BACKEND`  
**Baseline**: Builds upon verified Phase 3/4 frontend security checks (`0` XSS sinks, `0` leaked secrets, `0` PII in `localStorage`).

---

## 1. Public Repository & Bundle Confidentiality Controls

1. **Zero Secret Commits**: Private credentials (`TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, mail provider keys, OCI backup encryption keys) reside solely in encrypted Cloudflare Worker Secrets (`wrangler secret put`) or CI/CD protected environment stores—never in `.env`, `.env.example`, or `VITE_*` variables.
2. **Pricing Confidentiality Gate**: Static `dist/` assets (`src/config/pricing.ts`) must never bundle internal draft prices. Numeric INR pricing enters the browser solely from `GET /api/pricing` when `pricingStatus === 'approved' && isPublished === true`.
3. **Automated CI Guardrail**: Retain static grep checks in CI against `dist/assets/*.js` verifying absence of unapproved price strings, secret variable patterns, and `dangerouslySetInnerHTML`.

---

## 2. Authentication & Zero Trust Admin Boundary (`Implemented in B02–B05`)

- **Zero Custom Password Auth Risk**: `/admin/*` and `/api/admin/*` rely on **Cloudflare Zero Trust Access** (SSO + hardware key / OTP).
- **Cryptographic JWT Verification in Hono (`workers/suvra-api/src/lib/auth/jwt.ts` & `zeroTrustAuth.ts`)**:
  1. Extract `CF-Access-Jwt-Assertion` header (or `CF_Authorization` cookie).
  2. Enforce strict `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` JWKS allowlist (SSRF protection) with TTL cache and automatic `kid` rotation refresh.
  3. Cryptographically verify `RS256` and `ES256` signatures via Web Crypto (`crypto.subtle`), plus `exp`/`nbf`, `iss`, and `aud === env.CLOUDFLARE_ACCESS_AUD`.
  4. Resolve identity in `admin_identities` (`(provider, issuer, sub)` then `verified_email`) before falling back to `ADMIN_OWNER_EMAILS` / `ADMIN_EDITOR_EMAILS`: deactivated `is_active = 0` records fail closed with `HTTP 403` even if an email remains listed in env variables or `DEV_AUTH_BYPASS` is active locally, and active DB roles override env lists.
  5. Enforce granular RBAC (`owner` vs `editor` permissions across `enquiries:*`, `pricing:*`, `cms:*`, `seo:*`, `audit:read`, `security:inspect`, `assistant:manage` in `src/lib/auth/rbac.ts`); reject unauthorized actions with `HTTP 403`.
- **Fail-Closed Production Safeguard**: Local `wrangler dev` allows `DEV_AUTH_BYPASS` **only** when `APP_ENV="local"`, and `validateRuntimeConfig()` hard-blocks bypass flags in `staging`/`production`.
- **Wildcard Admin CSRF & Origin Isolation (`B05`)**: Canonical wildcard route matching in `routes.ts` guarantees every `/api/admin/*` sub-route inherits strict `ZeroTrustAuth`, CSRF cross-site checks (`Sec-Fetch-Site` + `Origin` / `Referer`), `no-store` caching, and isolated `ADMIN_ALLOWED_ORIGINS` CORS enforcement separate from public `ALLOWED_ORIGINS`.

---

## 3. Public Intake, Request Integrity, CMS & Edge Abuse Protection (`Implemented in B02–B05`)

- **Turnstile Verification (`src/lib/security/turnstile.ts`)**: Validates `turnstileToken` / `CF-Turnstile-Response` via Cloudflare `siteverify`, pinning returned `hostname` against `TURNSTILE_ALLOWED_HOSTNAMES` and checking `action`. Local bypass is strictly prohibited outside `APP_ENV="local"`.
- **Rate Limiting (`src/lib/security/rateLimit.ts`)**: `RateLimiterAdapter` with `InMemorySlidingWindowRateLimiter` and `CloudflareBindingRateLimiter` interface; fails closed (`503`) on adapter error and emits `X-RateLimit-*` + `Retry-After` headers.
- **Secure JSON Parsing (`src/lib/http/json.ts`)**: Enforces `application/json`, UTF-8 validity, prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), nesting depth limit (`12`), field count limit (`100`), and strict `Zod` validation.
- **CMS Content & Media Reference Validation (`src/lib/validation/contentValidation.ts` — `B05`)**: Rejects raw HTML markup, inline event handlers, `<script>` tags, `javascript:`/`vbscript:`/`data:text/html` URIs across all article and case study fields, restricts `mediaRef` to safe `/assets/*` or `/Suvra-Technologies-Brand-Assets/*` paths (with `https:` reserved strictly for allowlisted HTTPS hosts), and canonicalizes `/blog/:slug` and `/case-studies/:slug` paths.
- **Confidential Authorization & Commercial Isolation (`B05`)**: `internalEvidenceRef` on `client_authorizations` is returned plaintext only to authenticated `owner` actors and masked to `'[OWNER_RESTRICTED]'` for `editor` actors (`adminCaseStudies.ts`); unapproved pricing drafts (`internal_draft` / `unpublished`) and draft CMS revisions remain strictly isolated behind Zero Trust auth and fail closed (`ENABLE_PRICING_PUBLICATION` / `ENABLE_PUBLIC_CMS_API` default `false`).
- **Idempotency Replay & Conflict Guard (`src/lib/security/idempotency.ts` + `idempotencyRepository.ts`)**: Computes SHA-256 request fingerprints per key/method/path/scope-hash, enforces D1 `reservation_token` fencing, replays cached `2xx` responses (`X-Idempotency-Replayed: true`), and blocks payload mismatches or concurrent in-flight collisions with `409 CONFLICT`.
- **IP Privacy & Audit Masking**: Client IPs are hashed daily with `SHA-256(ip|salt|YYYY-MM-DD)`, and security audit logs mask operator emails (`ab***@domain`).

---

## 4. R2 Object Storage & Media Security (`Implemented Locally in B06`)

- **Two-Bucket Scope & MIME Separation**: `PUBLIC_MEDIA_BUCKET` (`public_cms`) accepts only `['image/png', 'image/jpeg', 'image/webp']` (`MAX_IMAGE_UPLOAD_BYTES` default/cap `5 MiB`); `PRIVATE_ATTACHMENTS_BUCKET` (`private_attachments`) permits `['image/png', 'image/jpeg', 'image/webp', 'application/pdf']` (`MAX_PRIVATE_DOC_BYTES` default/cap `10 MiB`). SVG, XML, HTML, scripts, executables (`MZ`, `ELF`), and ZIP/Office (`PK\x03\x04`) payloads are rejected cleanly.
- **Quarantine-First Pipeline & Structural Validation**: Three-step Worker-controlled flow (`POST /uploads` -> `PUT /uploads/:id/content` with `X-Upload-Token` -> `POST /uploads/:id/complete`). Rejects compression bombs (`Content-Encoding`), verifies SHA-256 checksums, validates magic bytes + dimensions (`<= 4096x4096`, `<= 16,777,216` px), and blocks active PDF keywords (`/JavaScript`, `/JS`, `/OpenAction`, `/Launch`, `/RichMedia`, `/EmbeddedFile`). *(Honest B06 Boundary: Full pixel re-encoding and automated EXIF/metadata stripping are not performed locally yet.)*
- **Fail-Closed Malware Screening**: `synthetic_local` mode is restricted strictly to `APP_ENV="local"`; `staging` and `production` default to `fail_closed_unconfigured` and reject media activation until an external screening provider is connected.
- **Private Attachment Isolation**: Private attachments are never served on `/api/media/*` (`404`), remain Owner-only in `/api/admin/media*`, and stream with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` behind short-lived (`60s`) HMAC download tokens (`X-Download-Token`).

---

## 5. Grounded AI Assistant Security & Zero-Transcript Isolation (`Implemented Locally in B07`)

- **Zero Transcript Persistence**: Visitor chat prompts, context turns, and assistant responses stay strictly in browser React memory and are never persisted in D1 tables or R2 objects (`audit_logs` stores metadata counts and reason codes only).
- **Prompt Injection & Outbound Sanitization (`src/lib/assistant/safety.ts`)**: Blocks system-prompt overrides, `<system>` tag spoofing, multi-turn context poisoning (`CONTEXT_PROMPT_INJECTION_BLOCKED`), secret/D1 table probing, and currency bypass (`$`/`USD`) before inference; sanitizes outbound responses against XSS/HTML, leaked secrets, unapproved `$` currency, and unapproved external URLs.
- **Provider Mode Isolation**: `ASSISTANT_PROVIDER_MODE="synthetic_local"` is rejected with `500 CONFIG_ERROR` outside `APP_ENV="local"`; Turnstile (`assistant_chat` action) + per-IP rate limiting + salted `SHA-256` session windows protect `POST /api/chat`.

---

## 6. Edge Security Headers, CORS & Audit Logging

- **Strict CORS, CORP & Cache Control**: Worker middleware responds with `Access-Control-Allow-Origin` matching only exact configured frontend origins (`ALLOWED_ORIGINS` for public endpoints; `ADMIN_ALLOWED_ORIGINS` for `/api/admin/*`) and enforces `Cache-Control: no-store` on `/api/admin/*`, `/api/pricing*`, `/api/articles*`, `/api/case-studies*`, `/api/media*`, `/api/chat`, and `/api/enquiries*`. Public verified image streams on `GET/HEAD /api/media/:assetId` emit `Cross-Origin-Resource-Policy: cross-origin`, while all JSON APIs, error responses, and private downloads emit `Cross-Origin-Resource-Policy: same-site`.
- **Production Security Headers (`public/_headers` + Worker)**:
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (enable after full custom domain HTTPS verification)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: SAMEORIGIN` (and `frame-ancestors 'self'` in CSP)
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - Production `Content-Security-Policy` restricting `script-src 'self' https://challenges.cloudflare.com`, `connect-src 'self' <api-origin> https://challenges.cloudflare.com`, `img-src 'self' data: <api-origin> <r2-public-origin>`, `style-src 'self' 'unsafe-inline'` (or nonce-based if SSR added).
- **Immutable Audit Trail**: Every admin mutation, media quarantine/withdrawal/download, assistant kill-switch toggle, knowledge approval, and governance action appends sanitized records to `audit_logs` (`actor_identity_id`, `actor_email_masked`, `actor_role`, `event_type`, `target_category`, `target_id`, `created_at`).
- **Key Rotation Cadence**: Rotate `TURNSTILE_SECRET_KEY`, `MEDIA_SIGNING_SECRET`, `IP_HASH_SALT`, backup encryption keys, and webhook tokens every `180 days` or immediately upon team access change.
