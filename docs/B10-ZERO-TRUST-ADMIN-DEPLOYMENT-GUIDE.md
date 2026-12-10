# Suvra Technologies — B10 Zero Trust & Admin Deployment Guide

**Covered Sections**: 42–46  
**B10-A Status**: `ISOLATED BUILD VERIFIED (dist-admin/) — NO ACCESS APP PROVISIONED`

---

## 1. Strict Origin & Build Isolation (Sections 42, 45)

- Admin Console (`apps/admin/`) builds exclusively into `dist-admin/` via normal production mode (`bun run --cwd apps/admin build`).
- Production builds enforce hard failures in `apps/admin/vite.config.ts` and `apps/admin/buildPathSafety.ts`:
  - `VITE_ENABLE_LOCAL_DEV_AUTH=true` in non-E2E production builds throws `SECURITY BUILD ERROR` (tested in CI and Section 76).
  - Normal builds reject `--mode e2e` output targets, repo ancestors, source folders, symlinks, and vault directories.
  - Public `dist/` contains zero Admin UI components, routes, or `X-Dev-Auth-Email` strings.

## 2. Cloudflare Zero Trust Access Policy (`GATE-03` / `GATE-06`)

When Owner authorizes `B10-B`:
1. Confirm Cloudflare Zero Trust Free plan eligibility (`<= 50` seats).
2. Create an Access Application protecting:
   - Staging: `staging-admin.<domain>/*` and staging API `staging-api.<domain>/api/admin/*`
   - Production: `admin.<domain>/*` and production API `api.<domain>/api/admin/*`
3. Configure strict Allow policy limited **only** to explicit Owner (`Ravi Ranjan`) and approved Editor email addresses (plus MFA / IdP / one-time PIN).
4. Set session duration (e.g., `12h` or `24h` balanced against Access reauth), `HTTPOnly`/`SameSite` Access cookies, and copy exact Access `AUD` tag + Team Domain (`https://<team>.cloudflareaccess.com`) into Worker secrets (`CLOUDFLARE_ACCESS_AUD`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN`).

## 3. Worker JWT, RBAC, CORS & Session Hardening (Sections 19, 44, 46)

- `ENFORCE_ZERO_TRUST="true"` and `DEV_AUTH_BYPASS="false"` are locked for all staging/production Workers.
- `workers/suvra-api/src/lib/auth/jwt.ts` validates RS256/ES256 signatures against strict `*.cloudflareaccess.com/cdn-cgi/access/certs` JWKS allowlist, enforcing `iss`, `aud`, `exp`, `nbf`, and active `admin_identities` DB record matching `providerSubject` + `verifiedEmail`.
- `ADMIN_ALLOWED_ORIGINS` is strictly separated from public `ALLOWED_ORIGINS`: calling `/api/admin/*` from the public website origin returns `403 FORBIDDEN`. Mutating requests enforce `Sec-Fetch-Site !== 'cross-site'`.
- `apps/admin` isolates sessions monotonically via `sessionGeneration`, dropping stale `401` errors, detecting Cloudflare Access HTML redirects as auth-required screens, and syncing logout across browser tabs (`BroadcastChannel`).
