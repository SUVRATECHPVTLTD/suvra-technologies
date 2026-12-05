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

# Run local Worker dev server on port 8787 (intake disabled by default)
bun run --cwd workers/suvra-api dev

# Optional local-only intake test override (never enable in default wrangler.jsonc)
bun x --cwd workers/suvra-api wrangler dev --port 8787 --local --var ENABLE_ENQUIRY_INTAKE:true
```

---

## 4. Live Local Smoke Test (`wrangler dev --port 8787`)

Once `bun run --cwd workers/suvra-api dev` is listening on `127.0.0.1:8787`:

```bash
curl -i http://127.0.0.1:8787/api/health
curl -i http://127.0.0.1:8787/api/ready
curl -i http://127.0.0.1:8787/api/version
curl -i http://127.0.0.1:8787/api/admin/me           # Expect HTTP 401 UNAUTHORIZED (Zero Trust required)
curl -i http://127.0.0.1:8787/api/admin/enquiries    # Expect HTTP 401 UNAUTHORIZED
curl -i -H "Origin: https://evil.example" http://127.0.0.1:8787/api/admin/me  # Expect HTTP 403 FORBIDDEN
curl -i -X POST http://127.0.0.1:8787/api/security/verify-request \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-key-0001" \
  -d '{"probe":"local-smoke"}'                       # Expect HTTP 200 (replay returns X-Idempotency-Replayed: true)
curl -i -X POST http://127.0.0.1:8787/api/health      # Expect HTTP 405 METHOD_NOT_ALLOWED
curl -i http://127.0.0.1:8787/api/does-not-exist       # Expect HTTP 404 NOT_FOUND

# With --var ENABLE_ENQUIRY_INTAKE:true (expect HTTP 503 when disabled):
curl -i -X POST http://127.0.0.1:8787/api/enquiries \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-enq-0001" \
  -d '{"sourceChannel":"start_project","fullName":"Local Tester","email":"tester@example.in","services":["website-development"],"budgetRange":"Custom Pricing — Request a Quote","timeline":"Flexible / Exploratory","enquiryNoticeAcknowledged":true,"processingConsent":true,"privacyNoticeVersion":"b04-local-test-v1"}'

# End-to-end Playwright integration check (frontend VITE_ENABLE_ENQUIRY_API=true + local Worker + D1)
node scripts/verify-b04-e2e.mjs
node scripts/verify-b05-e2e.mjs
node scripts/verify-b06-e2e.mjs
node scripts/verify-b07-e2e.mjs
```

---

## 5. Troubleshooting

- **Missing `ALLOWED_ORIGINS` or `DB` / `RATE_LIMITER` in Staging/Prod Tests**: `src/config/env.ts` and `src/app.ts` intentionally fail closed (`500 CONFIG_ERROR`) if `APP_ENV` is `'staging'` or `'production'` with blank/wildcard `ALLOWED_ORIGINS`, missing Turnstile/Zero Trust/Owner RBAC settings, or unbound `DB` / `RATE_LIMITER`. Local dev (`APP_ENV="local"`) uses local D1 (`suvra-d1-local`) and local rate-limiter fallback.
- **Root `tsc --noEmit` vs. Worker `typecheck`**: Root `tsconfig.json` compiles `src/` (React/DOM), while `workers/suvra-api/tsconfig.json` compiles Worker code against `worker-configuration.d.ts`. Keep both checks passing independently.
- **No Cloud Provisioning in B01–B07**: All D1 migrations (`0000`–`0004` via `wrangler d1 migrations apply DB --local`), baseline seeds, local R2 uploads, synthetic assistant E2E tests (`ASSISTANT_PROVIDER_MODE="synthetic_local"`), and synthetic enquiry E2E tests execute strictly against Miniflare/Wrangler local storage (`ENABLE_ENQUIRY_INTAKE="false"`, `ENABLE_ASSISTANT_AI="false"`, and `VITE_ENABLE_ASSISTANT_AI="false"` by default). Do not run `wrangler deploy`, remote `wrangler d1 create`, or `wrangler r2 bucket create` without authorization.

