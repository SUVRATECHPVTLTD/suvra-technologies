# Backend Environment & Secrets Configuration — Suvra Technologies

**Package**: `workers/suvra-api/`  
**Config Files**: `workers/suvra-api/wrangler.jsonc`, `workers/suvra-api/.dev.vars.example`

---

## 1. Environment Separation Model

| Variable | Local (`wrangler.jsonc` default) | `staging` / `production` | Validation Rule (`src/config/env.ts`) |
|---|---|---|---|
| `APP_ENV` | `"local"` | `"staging"` / `"production"` | Strict enum `'local' \| 'staging' \| 'production'` |
| `APP_NAME` | `"suvra-api"` | `"suvra-api"` | Non-empty string (`<= 64` chars) |
| `APP_VERSION` | `"0.1.0-b01"` | `"0.1.0-b01"` (release tag) | Non-empty string (`<= 40` chars) |
| `ALLOWED_ORIGINS` | `"http://localhost:3000,http://127.0.0.1:3000"` | Set explicitly at deploy time (`https://...`) | **Fail closed** in `staging`/`production` if blank, `*`, or non-HTTPS |
| `ENABLE_ASSISTANT_AI` | `"false"` | `"false"` (in B01) | B01 rejects `"true"` (`CONFIG_ERROR`) until B05 compliance gates & `WORKERS_AI` bind |
| `MAX_BODY_BYTES` | `"65536"` (`64 KB`) | `"65536"` | Bounded integer `1024..1048576` |

---

## 2. Secret Handling Rules

1. **Zero Secrets in Git or `wrangler.jsonc`**:
   - Never commit `.dev.vars`, `.dev.vars.*`, `.env`, API tokens, Turnstile secrets, or Cloudflare Account IDs.
   - Only `workers/suvra-api/.dev.vars.example` (containing empty/commented placeholders) is tracked in Git.
2. **Frontend vs. Backend Isolation**:
   - Browser builds (`vite build` -> `dist/`) read only public `VITE_*` variables (`VITE_SITE_URL`, `VITE_ALLOW_INDEXING`, `VITE_API_BASE_URL`, `VITE_ENABLE_ASSISTANT_AI`).
   - Backend secrets (`TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_AUD`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN` in future phases) live exclusively in Cloudflare Worker Secrets (`wrangler secret put`) or local untracked `.dev.vars`.
3. **No Module-Level Env Caching**:
   - `src/index.ts` evaluates `c.env` per request so rotated secrets and per-environment overrides propagate immediately.
4. **Future Resource Bindings (`Deferred`)**:
   - D1 (`DB`), R2 (`MEDIA_BUCKET`), and Workers AI (`AI`) blocks remain commented templates in `wrangler.jsonc` with zero fabricated `database_id` or `account_id` strings.
