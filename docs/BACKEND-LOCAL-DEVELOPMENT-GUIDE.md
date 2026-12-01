# Backend Local Development Guide — Suvra Technologies (`workers/suvra-api`)

This guide explains how to run, test, typecheck, and bundle-verify the isolated Cloudflare Workers + Hono backend (`workers/suvra-api/`) locally without provisioning cloud resources.

---

## 1. Prerequisites & Package Isolation

- **Frontend Port**: `http://localhost:3000` (Vite SPA at repository root)
- **Backend Port**: `http://localhost:8787` (`wrangler dev --local` inside `workers/suvra-api/`)
- **Isolation Rule**: `workers/suvra-api/` maintains its own `package.json`, `tsconfig.json`, and dependencies so Hono/Wrangler/Cloudflare types never leak into Vite's browser bundle (`dist/`).

---

## 2. First-Time Local Setup

```bash
# Install isolated Worker dependencies from repository root
bun install --cwd workers/suvra-api

# Optional: copy local override template (never commit .dev.vars)
cp workers/suvra-api/.dev.vars.example workers/suvra-api/.dev.vars

# Generate Wrangler runtime types (worker-configuration.d.ts)
bun run --cwd workers/suvra-api cf-typegen
```

---

## 3. Daily Verification Commands

```bash
# 1. Strict TypeScript typecheck (Workers runtime, zero DOM types)
bun run --cwd workers/suvra-api typecheck

# 2. Cloudflare Workers + Miniflare integration & security unit tests
bun run --cwd workers/suvra-api test

# 3. Apply local D1 migrations & repeatable baseline seed
bun x --cwd workers/suvra-api wrangler d1 migrations apply DB --local --force
bun run --cwd workers/suvra-api db:seed:local

# 4. Run Worker bundle dry-run check (no remote deployment)
bun run --cwd workers/suvra-api build

# 5. Run local Worker dev server on port 8787
bun run --cwd workers/suvra-api dev
```

---

## 4. Live Local Smoke Test (`wrangler dev --port 8787`)

Once `bun run --cwd workers/suvra-api dev` is listening on `127.0.0.1:8787`:

```bash
curl -i http://127.0.0.1:8787/api/health
curl -i http://127.0.0.1:8787/api/ready
curl -i http://127.0.0.1:8787/api/version
curl -i http://127.0.0.1:8787/api/admin/me           # Expect HTTP 401 UNAUTHORIZED (Zero Trust required)
curl -i -H "Origin: https://evil.example" http://127.0.0.1:8787/api/admin/me  # Expect HTTP 403 FORBIDDEN
curl -i -X POST http://127.0.0.1:8787/api/security/verify-request \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-key-0001" \
  -d '{"probe":"local-smoke"}'                       # Expect HTTP 200 (replay returns X-Idempotency-Replayed: true)
curl -i -X POST http://127.0.0.1:8787/api/health      # Expect HTTP 405 METHOD_NOT_ALLOWED
curl -i http://127.0.0.1:8787/api/does-not-exist       # Expect HTTP 404 NOT_FOUND
```

---

## 5. Troubleshooting

- **Missing `ALLOWED_ORIGINS` or `DB` / `RATE_LIMITER` in Staging/Prod Tests**: `src/config/env.ts` and `src/app.ts` intentionally fail closed (`500 CONFIG_ERROR`) if `APP_ENV` is `'staging'` or `'production'` with blank/wildcard `ALLOWED_ORIGINS`, missing Turnstile/Zero Trust/Owner RBAC settings, or unbound `DB` / `RATE_LIMITER`. Local dev (`APP_ENV="local"`) uses local D1 (`suvra-d1-local`) and local rate-limiter fallback.
- **Root `tsc --noEmit` vs. Worker `typecheck`**: Root `tsconfig.json` compiles `src/` (React/DOM), while `workers/suvra-api/tsconfig.json` compiles Worker code against `worker-configuration.d.ts`. Keep both checks passing independently.
- **No Cloud Provisioning in B01–B03**: All D1 migrations (`wrangler d1 migrations apply DB --local`) and seeds execute strictly against Miniflare/Wrangler local SQLite. Do not run `wrangler deploy`, remote `wrangler d1 create`, or `wrangler r2 bucket create` without authorization.

