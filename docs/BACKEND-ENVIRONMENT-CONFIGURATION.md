# Backend Environment & Secrets Configuration — Suvra Technologies

**Package**: `workers/suvra-api/`  
**Config Files**: `workers/suvra-api/wrangler.jsonc`, `workers/suvra-api/.dev.vars.example`

---

## 1. Environment Separation Model

| Variable | Local (`wrangler.jsonc` default) | `staging` / `production` | Validation Rule (`src/config/env.ts`) |
|---|---|---|---|
| `APP_ENV` | `"local"` | `"staging"` / `"production"` | Strict enum `'local' \| 'staging' \| 'production'` |
| `APP_NAME` | `"suvra-api"` | `"suvra-api"` | Non-empty string (`<= 64` chars) |
| `APP_VERSION` | `"0.3.0-b03"` | `"0.3.0-b03"` (release tag) | Non-empty string (`<= 40` chars) |
| `ALLOWED_ORIGINS` | `"http://localhost:3000,http://127.0.0.1:3000"` | Set explicitly at deploy time (`https://...`) | **Fail closed** in `staging`/`production` if blank, `*`, or non-HTTPS |
| `ADMIN_ALLOWED_ORIGINS` | `"http://localhost:3000"` | Isolated admin HTTPS origin(s) | Applied exclusively to `/api/admin/*` with credentials |
| `ENABLE_ASSISTANT_AI` | `"false"` | `"false"` | Rejects `"true"` (`CONFIG_ERROR`) until B05 compliance gates & Workers AI bindings |
| `MAX_BODY_BYTES` | `"65536"` (`64 KB`) | `"65536"` | Bounded integer `1024..1048576` |
| `ENFORCE_TURNSTILE` | `"false"` | `"true"` | **Fail closed** if secret/hostnames missing when enabled |
| `ENABLE_DEV_TURNSTILE_BYPASS` | `"true"` | `"false"` | Strictly prohibited (`CONFIG_ERROR`) outside `APP_ENV="local"` |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Optional locally | Required CSV of production hostnames | Hostname pinning enforced on Turnstile `siteverify` |
| `ENFORCE_ZERO_TRUST` | `"false"` | `"true"` | **Fail closed** if audience, team domain, or owner emails missing |
| `DEV_AUTH_BYPASS` | `"false"` | `"false"` | Strictly prohibited (`CONFIG_ERROR`) outside `APP_ENV="local"` |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN` | Optional locally | `https://<team>.cloudflareaccess.com` | HTTPS `*.cloudflareaccess.com` allowlist (prevents SSRF) |

---

## 2. Secret Handling Rules (Unchanged + Extended for B02)

1. **Zero Secrets in Git or `wrangler.jsonc`**:
   - Never commit `.dev.vars`, `.dev.vars.*`, `.env`, API tokens, Turnstile secrets, or Cloudflare Account IDs.
   - Secret inputs (`TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, `ADMIN_OWNER_EMAILS`, `ADMIN_EDITOR_EMAILS`, `IP_HASH_SALT`) reside exclusively in Cloudflare Worker Secrets (`wrangler secret put`) or local untracked `.dev.vars`.
   - `IP_HASH_SALT` must be at least 16 characters when configured.
2. **Frontend vs. Backend Isolation**:
   - Browser builds (`vite build` -> `dist/`) read only public `VITE_*` variables (`VITE_SITE_URL`, `VITE_ALLOW_INDEXING`, `VITE_API_BASE_URL`, `VITE_ENABLE_ASSISTANT_AI`).
3. **No Module-Level Env Caching**:
   - `src/app.ts` evaluates `validateRuntimeConfig(c.env)` per request so rotated secrets and per-environment overrides propagate immediately.
4. **Resource Bindings (`B03 Local D1` vs. `Deferred Cloud`)**:
   - **D1 (`DB`)**: Bound locally in `wrangler.jsonc` (`suvra-d1-local`, sentinel ID `00000000-0000-0000-0000-000000000000`); `env.staging` and `env.production` explicitly declare `"d1_databases": []` until remote provisioning. Staging/production requests fail closed (`500 CONFIG_ERROR` / `503 SERVICE_UNAVAILABLE`) unless both `DB` and `RATE_LIMITER` bindings are configured.
   - **R2 (`MEDIA_BUCKET`) & Workers AI (`AI`)**: Remain deferred until Phases B04–B05.

