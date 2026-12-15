# Suvra Technologies — B10 Zero Trust & Admin Deployment Guide

**Covered Sections**: 42–46 (`B10-B.4` Updated `2026-12-15`)  
**Current State**:
- Team Domain: `https://suvratech.cloudflareaccess.com` (Zero Trust Free <= 50 seats active)
- Account-wide Access: **OFF** (keep OFF so public `www.suvratech.workers.dev` and `suvra-staging.suvratech.workers.dev` remain publicly accessible)
- Reusable Policy Provisioned: `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`), Action `Allow`, Emails `thedreamjob11@gmail.com`, 24h session
- **Critical Honesty Note**: `Suvra-Owner-Only` is **NOT YET ATTACHED** to any Access application, and `suvra-admin-staging` / `suvra-admin-prod` are **NOT YET DEPLOYED**. Admin apps must NOT be represented as Access-protected today until deployment + Access application binding + verification are completed.

---

## 1. Same-Origin Admin Gateway & Build Isolation (`apps/admin/wrangler.jsonc`)

- Admin Console (`apps/admin/`) builds exclusively into `dist-admin/` via normal production mode (`bun run --cwd apps/admin build`).
- Production builds enforce hard failures in `apps/admin/vite.config.ts` and `apps/admin/buildPathSafety.ts`:
  - `VITE_ENABLE_LOCAL_DEV_AUTH=true` in non-E2E production builds throws `SECURITY BUILD ERROR`.
  - Normal builds reject `--mode e2e` output targets, repo ancestors, source folders, symlinks, and vault directories.
  - Public `dist/` and `dist-staging/` contain zero Admin UI components, routes, or `X-Dev-Auth-Email` strings.
- **Same-Origin Service Binding Gateway (`apps/admin/worker/index.ts`)**:
  - `suvra-admin-staging` (`API -> suvra-api-staging`) and `suvra-admin-prod` (`API -> suvra-api-prod`) serve `dist-admin/` static assets and intercept `/api/*` via `assets.run_worker_first: ["/api/*"]`.
  - Requests to `/api/admin/*` are forwarded over the private Cloudflare Service Binding to `env.API.fetch(...)`, keeping `CF_Authorization` cookies same-origin, avoiding cross-origin CORS preflight/302-redirect errors, keeping CSP `connect-src 'self' https://*.cloudflareaccess.com` strict, and stripping any `X-Dev-Auth-Email` header in staging/production.
  - Non-admin `/api/*` requests on the Admin origin (e.g., `/api/enquiries`, `/api/chat`) fail closed with HTTP `404` JSON + `X-Robots-Tag: noindex, nofollow, noarchive` + `Cache-Control: no-store`.
  - `preview_urls: false` is locked in `apps/admin/wrangler.jsonc` and `workers/suvra-api/wrangler.jsonc` so per-version URLs never bypass Access hostnames.

---

## 2. Cloudflare Zero Trust Access Application Binding (`GATE-03` / `GATE-06`)

When Owner authorizes `B10-B` Admin deployment:

1. **Staging Access Application** (single Self-Hosted App so one `AUD` covers both same-origin gateway and direct API `/api/admin/*` edge protection):
   - Domains/Paths: `suvra-admin-staging.suvratech.workers.dev` AND `suvra-api-staging.suvratech.workers.dev/api/admin/*`
   - Attached Policy: Reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`)
   - Put the generated Staging `AUD` into `suvra-api-staging` secret `CLOUDFLARE_ACCESS_AUD` (`--env staging`), plus `CLOUDFLARE_ACCESS_TEAM_DOMAIN="https://suvratech.cloudflareaccess.com"` and `ADMIN_OWNER_EMAILS="thedreamjob11@gmail.com"`.
2. **Production Access Application** (separate Self-Hosted App with a **distinct** `AUD` tag):
   - Restricted `workers.dev`: `suvra-admin-prod.suvratech.workers.dev` AND `suvra-api-prod.suvratech.workers.dev/api/admin/*`
   - Future Custom Domain: `admin.<official-domain>` AND `api.<official-domain>/api/admin/*`
   - Attached Policy: Reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`)
   - Put the generated Production `AUD` into `suvra-api-prod` secret `CLOUDFLARE_ACCESS_AUD` (`--env production`).
3. **Never share Access `AUD` tags** between staging and production, and never enable Access on `www.suvratech.workers.dev` or `suvra-staging.suvratech.workers.dev`.

---

## 3. Worker JWT, RBAC, CORS & Session Hardening (Sections 19, 44, 46)

- `ENFORCE_ZERO_TRUST="true"` and `DEV_AUTH_BYPASS="false"` are locked for all staging/production Workers.
- `workers/suvra-api/src/lib/auth/jwt.ts` validates RS256/ES256 signatures against strict `*.cloudflareaccess.com/cdn-cgi/access/certs` JWKS allowlist, enforcing `iss` (`https://suvratech.cloudflareaccess.com`), `aud`, `exp`, `nbf`, and active `admin_identities` DB record matching `providerSubject` + `verifiedEmail`.
- `ADMIN_ALLOWED_ORIGINS` is strictly separated from public `ALLOWED_ORIGINS` (`https://suvra-admin-staging.suvratech.workers.dev` vs `https://suvra-staging.suvratech.workers.dev`; `https://suvra-admin-prod.suvratech.workers.dev` vs `https://www.suvratech.workers.dev`). Calling `/api/admin/*` from any public website origin returns `403 FORBIDDEN`. Mutating requests enforce `Sec-Fetch-Site !== 'cross-site'`.
- `apps/admin` isolates sessions monotonically via `sessionGeneration`, dropping stale `401` errors, detecting Cloudflare Access HTML redirects as auth-required screens, and syncing logout across browser tabs (`BroadcastChannel`).
