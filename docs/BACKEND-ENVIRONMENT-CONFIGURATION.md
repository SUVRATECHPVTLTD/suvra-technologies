# Backend Environment & Secrets Configuration — Suvra Technologies

**Package**: `workers/suvra-api/`  
**Config Files**: `workers/suvra-api/wrangler.jsonc`, `workers/suvra-api/.dev.vars.example`

---

## 1. Environment Separation Model

| Variable | Local (`wrangler.jsonc` default) | `staging` / `production` | Validation Rule (`src/config/env.ts`) |
|---|---|---|---|
| `APP_ENV` | `"local"` | `"staging"` / `"production"` | Strict enum `'local' \| 'staging' \| 'production'` |
| `APP_NAME` | `"suvra-api"` | `"suvra-api"` | Non-empty string (`<= 64` chars) |
| `APP_VERSION` | `"0.7.0-b07"` | `"0.7.0-b07"` (release tag) | Non-empty string (`<= 40` chars) |
| `ALLOWED_ORIGINS` | `"http://localhost:3000,http://127.0.0.1:3000"` | Set explicitly at deploy time (`https://...`) | **Fail closed** in `staging`/`production` if blank, `*`, or non-HTTPS |
| `ADMIN_ALLOWED_ORIGINS` | `"http://localhost:3000,http://127.0.0.1:3000"` | Isolated admin HTTPS origin(s) | Applied exclusively to `/api/admin/*` with credentials |
| `ENABLE_ENQUIRY_INTAKE` | `"false"` | `"false"` | Requires Turnstile + Zero Trust + notice versions + retention days in non-local envs |
| `ENABLE_PUBLIC_CMS_API` / `ENABLE_PRICING_PUBLICATION` | `"false"` | `"false"` | Require Zero Trust enforcement in non-local envs |
| `ENABLE_MEDIA_STORAGE` / `ENABLE_PUBLIC_MEDIA_DELIVERY` / `ENABLE_PRIVATE_ATTACHMENTS` | `"false"` | `"false"` | Require Zero Trust, `MEDIA_SIGNING_SECRET` (`>= 32` chars), and non-`fail_closed_unconfigured` screening in non-local envs |
| `MEDIA_STORAGE_TIER_POLICY` | `"standard_only"` | `"standard_only"` | Locked to literal `'standard_only'` (`500 CONFIG_ERROR` otherwise) |
| `MEDIA_SCREENING_MODE` | `"synthetic_local"` | `"fail_closed_unconfigured"` | `'synthetic_local'` is strictly rejected outside `APP_ENV="local"` |
| `MAX_IMAGE_UPLOAD_BYTES` / `MAX_PRIVATE_DOC_BYTES` | `"5242880"` / `"10485760"` | Same defaults | Bounded `1,024..5,242,880` (`5 MiB`) / `1,024..10,485,760` (`10 MiB`) |
| `MAX_PUBLIC_MEDIA_BUCKET_BYTES` / `MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES` | `"1073741824"` (`1 GiB`) / `"2147483648"` (`2 GiB`) | Same defaults | Bounded `65,536..9,000,000,000` bytes; combined default `3 GiB` stays inside `10 GB` free allowance |
| `MAX_PENDING_MEDIA_UPLOADS` | `"20"` | `"20"` | Bounded integer `1..200` |
| `MEDIA_UPLOAD_TOKEN_TTL_SECONDS` / `MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS` | `"120"` / `"60"` | `"120"` / `"60"` | Bounded `15..600s` (upload) / `10..300s` (download) |
| `ENABLE_ASSISTANT_AI` / `ASSISTANT_PROVIDER_MODE` | `"false"` / `"disabled"` | `"false"` / `"disabled"` (`workers_ai` when activated) | `'synthetic_local'` is strictly rejected outside `APP_ENV="local"`; `'workers_ai'` requires `env.AI` binding |
| `ASSISTANT_AI_MODEL` | `"@cf/meta/llama-3.1-8b-instruct-fp8-fast"` | Same verified default | Restricted to `VERIFIED_WORKERS_AI_MODELS` allowlist |
| `ASSISTANT_MAX_DAILY_REQUESTS` / `ASSISTANT_MAX_DAILY_NEURONS` | `"500"` / `"8000"` | Same defaults | Enforced atomically pre-invocation inside `D1AssistantBudgetService` (`0..10,000`) |
| `ASSISTANT_MAX_SESSION_REQUESTS` / `ASSISTANT_SESSION_WINDOW_SECONDS` | `"10"` / `"600"` | Same defaults | Per-session sliding window using salted SHA-256 hash |
| `ASSISTANT_MAX_INPUT_CHARS` / `ASSISTANT_MAX_OUTPUT_TOKENS` / `ASSISTANT_MAX_CONTEXT_TURNS` / `ASSISTANT_REQUEST_TIMEOUT_MS` | `"500"` / `"450"` / `"4"` / `"12000"` | Same defaults | Prompt & timeout boundaries enforced cleanly on `POST /api/chat` |
| `MAX_BODY_BYTES` | `"65536"` (`64 KB`) | `"65536"` | Bounded integer `1024..1048576` (binary media PUT streams follow `declaredMaxBytes`) |
| `ENFORCE_TURNSTILE` | `"false"` | `"true"` | **Fail closed** if secret/hostnames missing when enabled |
| `ENABLE_DEV_TURNSTILE_BYPASS` | `"true"` (`false` default in schema) | `"false"` | Strictly prohibited (`CONFIG_ERROR`) outside `APP_ENV="local"` |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Optional locally | Required CSV of production hostnames | Hostname pinning enforced on Turnstile `siteverify` |
| `ENFORCE_ZERO_TRUST` | `"false"` | `"true"` | **Fail closed** if audience, team domain, or owner emails missing |
| `DEV_AUTH_BYPASS` | `"false"` | `"false"` | Strictly prohibited (`CONFIG_ERROR`) outside `APP_ENV="local"` |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN` | Optional locally | `https://<team>.cloudflareaccess.com` | HTTPS `*.cloudflareaccess.com` allowlist (prevents SSRF) |

---

## 2. Secret Handling Rules (Unchanged + Extended for B02–B07)

1. **Zero Secrets in Git or `wrangler.jsonc`**:
   - Never commit `.dev.vars`, `.dev.vars.*`, `.env`, API tokens, Turnstile secrets, or Cloudflare Account IDs.
   - Secret inputs (`TURNSTILE_SECRET_KEY`, `MEDIA_SIGNING_SECRET`, `CLOUDFLARE_ACCESS_AUD`, `ADMIN_OWNER_EMAILS`, `ADMIN_EDITOR_EMAILS`, `IP_HASH_SALT`) reside exclusively in Cloudflare Worker Secrets (`wrangler secret put`) or local untracked `.dev.vars`.
   - `IP_HASH_SALT` must be at least 16 characters when configured; `MEDIA_SIGNING_SECRET` must be at least 32 characters whenever `ENABLE_MEDIA_STORAGE="true"` or `ENABLE_PRIVATE_ATTACHMENTS="true"`.
2. **Frontend vs. Backend Isolation**:
   - Browser builds (`vite build` -> `dist/`) read only public `VITE_*` variables (`VITE_SITE_URL`, `VITE_ALLOW_INDEXING`, `VITE_API_BASE_URL`, `VITE_ENABLE_ENQUIRY_API`, `VITE_ENABLE_CMS_API`, `VITE_ENABLE_PRICING_API`, `VITE_ENABLE_MEDIA_API`, `VITE_ENABLE_ASSISTANT_AI`).
3. **No Module-Level Env Caching**:
   - `src/app.ts` evaluates `validateRuntimeConfig(c.env)` per request so rotated secrets and per-environment overrides propagate immediately.
4. **Resource Bindings (`Local D1 & R2` vs. `Deferred Cloud`)**:
   - **D1 (`DB`)**: Bound locally in `wrangler.jsonc` (`suvra-d1-local`); `env.staging` and `env.production` explicitly declare `"d1_databases": []` until remote provisioning. Staging/production requests fail closed (`500 CONFIG_ERROR` / `503 SERVICE_UNAVAILABLE`) unless both `DB` and `RATE_LIMITER` bindings are configured.
   - **R2 (`PUBLIC_MEDIA_BUCKET`, `PRIVATE_ATTACHMENTS_BUCKET`)**: Bound locally in `wrangler.jsonc`; `env.staging` and `env.production` explicitly declare `"r2_buckets": []`, `MEDIA_SCREENING_MODE="fail_closed_unconfigured"`, and `MEDIA_STORAGE_TIER_POLICY="standard_only"`. All media activation flags (`ENABLE_MEDIA_STORAGE`, `ENABLE_PUBLIC_MEDIA_DELIVERY`, `ENABLE_PRIVATE_ATTACHMENTS`) default to `"false"`.
   - **Workers AI (`AI`)**: Implemented code-side via `CloudflareWorkersAiProvider` (`env.AI.run()`), while keeping `ai` binding unprovisioned in default `wrangler.jsonc`, `ENABLE_ASSISTANT_AI="false"`, `ASSISTANT_PROVIDER_MODE="disabled"`, and `assistant_config.ai_backend_enabled = 0` until cloud cutover.

