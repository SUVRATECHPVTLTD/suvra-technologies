# Suvra Technologies — Admin Console Security & Privacy Architecture

**System**: Suvra Enterprise Management Console (`/apps/admin/` -> `dist-admin/`)  
**Backend**: Cloudflare Workers + Hono + D1 + R2 (`workers/suvra-api/`)  
**Last Updated**: `2026-12-08`

---

## 1. Zero Trust Authentication & Identity Boundaries

- **Production Auth Edge**: Administrative routes under `/api/admin/*` validate Cloudflare Access assertions (`CF-Access-Jwt-Assertion` RS256/ES256 against team JWKS + `CLOUDFLARE_ACCESS_AUD`). Missing, expired, or unverified assertions fail closed with `401 UNAUTHORIZED`.
- **Server-Authoritative Role & Activation Resolution**: Authenticated identities are checked against `admin_identities` in D1 (`is_active = 1` required; revoked accounts fail closed with `403 FORBIDDEN`) and configured `ADMIN_OWNER_EMAILS` / `ADMIN_EDITOR_EMAILS` RBAC bindings (`Owner` vs `Editor`).
- **Centralized Frontend Session Lifecycle (`sessionLifecycle.ts`)**:
  - Tracks monotonic `sessionGeneration` across `init`, `manual`, `role_switch`, and `revalidate` refreshes.
  - Coalesces overlapping refreshes, aborts superseded fetches cleanly via linked `AbortSignal`, drops stale out-of-order responses, and enforces a `30,000ms` cooldown on focus/visibility revalidation.
  - Any `401` response on an active administrative endpoint immediately aborts pending requests, clears in-memory actor/security/identity state, and surfaces the fail-closed `AccessStatusScreen` with re-authentication controls. Ordinary resource `403` RBAC denials display permission feedback without terminating the session.
  - `beginLogout()` wipes local Admin state, clears in-memory dev auth identity, and aborts active fetches before navigation. *(Note: Local frontend clearing only resets the browser Admin SPA state and does not revoke remote Cloudflare Zero Trust / IdP sessions; production deployments should redirect through Cloudflare Access `/cdn-cgi/access/logout`.)*

---

## 2. RBAC Permission Matrix (`Owner` vs `Editor`)

| Operational Domain | `Owner` | `Editor` | Server Enforcement |
|---|---|---|---|
| Operations Overview (`GET /api/admin/overview`) | Full metrics (incl. private vault, audit summary, gates) | Public ops only (`privateAttachments`, `auditSummary`, `readinessGates` = `null`) | Route projection + RBAC |
| Business Enquiries (`GET/PATCH /api/admin/enquiries*`) | Read, triage (`expectedVersion`), CSV Export (`/export`) | Read, triage (`expectedVersion`); **CSV Export Denied (`403`)** | `enquiries:read/update/export` |
| INR Service Pricing (`/api/admin/pricing*`) | Draft, submit, approve, reject, publish, unpublish, restore | Draft, submit review only; **Approve/Publish/Unpublish Denied (`403`)** | `pricing:approve/publish` |
| Articles & Case Studies (`/api/admin/articles*`, `/case-studies*`) | Full CRUD + Approve, Publish, Unpublish, Archive, Authorizations | Draft/submit review + Public CMS read; **Internal Authorization Evidence Redacted** | `cms:approve/publish`, `client_auth:manage` |
| Public CMS Media (`/api/admin/media`) | Upload, edit metadata, submit review, approve, withdraw, delete | Upload public CMS, edit metadata, submit review | `media:approve/delete` |
| Private Vault (`/api/admin/media?bucketScope=private_attachments`) | Full initiate, upload, signed download tokens | **All Private Reads/Uploads/Downloads Denied (`403`)** | `media:private_read/upload` |
| AI Assistant Config & Kill-Switch (`/api/admin/assistant*`) | Read metrics, edit bounds/model, Emergency Kill-Switch | Read metrics & configuration only (**Updates/Kill-Switch Denied (`403`)**) | `assistant:manage` |
| AI Knowledge Base (`/api/admin/ai-knowledge*`) | Full CRUD + Approve, Publish, Unpublish, Archive | Draft & submit review | `ai_knowledge:publish` |
| Audit Logs & Security Readiness (`/api/admin/audit-logs`, `/security/context`) | Read masked logs, categories, security gates & limits | **Audit Logs & Readiness Inspection Denied (`403`)** | `audit:read`, `security:inspect` |

---

## 3. Build Isolation, Local Dev Auth & Network Restraints

- **Loopback-Only Dev Binding**: `apps/admin/vite.config.ts` restricts `dev` (`127.0.0.1:3001`) and `preview` (`127.0.0.1:4174`) strictly to loopback interfaces. Any non-loopback `VITE_DEV_HOST` fails unless `ALLOW_UNTRUSTED_DEV_BIND=true` is explicitly set (in which case `VITE_LOCAL_DEV_UNTRUSTED_HOST="true"` forces dev-auth UI off).
- **Production Build Fail-Closed Gate**: Running normal `vite build` (`dist-admin/`) with `VITE_ENABLE_LOCAL_DEV_AUTH=true` or `VITE_ADMIN_BUILD_PROFILE=e2e` throws `SECURITY BUILD ERROR`. E2E testing requires `--mode e2e`, `VITE_ADMIN_BUILD_PROFILE=e2e`, and an isolated `VITE_ADMIN_OUT_DIR` outside `dist/` and `dist-admin/`.
- **Bundle Confidentiality**: `LOCAL_DEV_AUTH_UI_ENABLED` folds statically to `false` during production builds, stripping `X-Dev-Auth-Email`, synthetic test identities (`owner@suvra.example`, `editor@suvra.example`), and role-switch controls completely out of `dist-admin/assets/*.js`.
- **Origin & Runtime Contract Checks (`validators.ts`)**: `VITE_API_BASE_URL` rejects non-HTTPS remote origins, embedded userinfo, query strings, or hash fragments. Relative requests enforce `/api/*` prefixes without dot-segment traversal. Every endpoint parses both `success` and `error` envelopes through explicit schema validators and rejects invalid `200` payloads or HTML SSO redirects with `INVALID_RESPONSE_CONTRACT`. Unsafe mutations (`PATCH`/`POST`/`PUT`) never auto-retry.

---

## 4. Data Minimization, Browser Storage & CSV Safety

- **Zero PII/Token Browser Storage**: `sessionStorage` is completely unused; `localStorage` stores strictly `suvra-admin-theme` (`'light' | 'dark'`). Tokens, dev identities (`inMemoryDevAuthEmail`), enquiries, and signed download tokens stay purely in memory with `cache: 'no-store'`.
- **CSV Export Hardening (`GET /api/admin/enquiries/export`)**:
  - Owner-only (`403` for Editors), max `250` rows per export, filtered status/channel validation, sanitized filenames, `Cache-Control: no-store`, and audit logged (`ENQUIRY_ACCESSED`).
  - Excludes internal governance fields (`lawfulBasis`, `privacyNoticeVersion`, `legalHold`), exporting only operational lead triage fields.
  - `neutralizeCsvCell()` collapses `\r`/`\n`, strips C0/C1/zero-width characters, inspects Unicode-trimmed & NFKC-normalized prefixes for `=`, `+`, `-`, `@`, `\t`, `\r`, fullwidth operators (`\uFF0B`, `\uFF1D`), and Unicode minus (`\u2212`), prefixing neutralized cells with `'` prior to RFC 4180 CSV quoting.
- **Response Headers (`_headers`) & Indexing (`robots.txt`)**: `apps/admin/public/_headers` enforces `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and strict CSP (`frame-ancestors 'none'`). `robots.txt` declares `Disallow: /`.
