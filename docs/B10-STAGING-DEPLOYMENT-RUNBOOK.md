# Suvra Technologies — B10 Staging Deployment Runbook (`workers.dev`)

**Phase**: `B10-B.4-R1 Staging Workers.dev Security & Operational Readiness` (`GATE-03` / `GATE-04`)  
**Current Remote State (`2026-12-16`)**:
- **Verified Cloud Account**: `98f006bee4385d7eb9111708b291723f` (`suvratech.workers.dev`)
- **Verified Live Website (`www`)**: `https://www.suvratech.workers.dev` *(GitHub-connected — DO NOT ALTER)*
- **Verified Staging D1 (`suvra-d1-staging`, `03a93673-b1ba-4b0e-8c64-c45e8660e2ac`)**: **Already migrated & initialized remotely** (`6` migrations, `22` app tables, `14` unpublished INR pricing rows, `ai_backend_enabled = 0`, `0` enquiries, `0` Admin identities). **Do NOT recreate, reset, reseed, or re-apply schema migrations.**
- **Verified Zero Trust Policy**: Team `https://suvratech.cloudflareaccess.com`, Account-wide Access **OFF**, reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`, Allow `thedreamjob11@gmail.com`, 24h) — **NOT YET ATTACHED** to any Access application.
- **Staging Workers & Turnstile Widget**: `suvra-staging`, `suvra-api-staging`, `suvra-admin-staging`, and the dedicated Staging Turnstile widget are **CONFIGURED LOCALLY ONLY — NOT YET DEPLOYED**.

---

## 1. Proposed Staging Hostname & Binding Topology (`suvratech.workers.dev`)

| Surface | Worker Name | Staging URL (Proposed / Undeployed) | Build / Wrangler Target | Indexing Policy |
|---|---|---|---|---|
| **Staging Public** | `suvra-staging` | `https://suvra-staging.suvratech.workers.dev` | `wrangler.jsonc --env staging` (`./dist-staging`) | Strictly `noindex, nofollow` (`ALLOW_INDEXING=false`, `Disallow: /`) |
| **Staging API** | `suvra-api-staging` | `https://suvra-api-staging.suvratech.workers.dev` | `workers/suvra-api/wrangler.jsonc --env staging` (`preview_urls: false`, `RATE_LIMITER` binding, remote non-secret `vars`) | API `noindex` |
| **Staging Admin Gateway** | `suvra-admin-staging` | `https://suvra-admin-staging.suvratech.workers.dev` | `apps/admin/wrangler.jsonc --env staging` (`./dist-admin`, Service Binding `API -> suvra-api-staging`) | Strictly `noindex, nofollow, noarchive` |

---

## 2. Exact 15-Step Owner-Executable Guarded Staging Procedure (`B10-B.4-R1`)

Execute these steps strictly in order only when the Owner explicitly begins `B10-B` staging activation:

1. **Verify Cloudflare Account and Accepted GitHub Commit**:
   - Confirm local checkout matches accepted `main` baseline + `B10-B.4-R1` commit, all 4 GitHub Actions jobs are green, and `wrangler whoami` targets Account ID `98f006bee4385d7eb9111708b291723f`.
   - Perform read-only D1 check only (never re-migrate):
     ```bash
     bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote
     ```
2. **Validate Free-Tier Eligibility (`ZERO-COST FIRST`)**:
   - Verify Workers Free, Durable Objects Free, D1 Free, and Zero Trust Free (`<= 50` seats, Account-wide Access remaining **OFF**) are active in Cloudflare Dashboard with zero paid subscriptions required.
3. **Provision Inert Isolated Staging Workers (`suvra-api-staging`, `suvra-admin-staging`, `suvra-staging`)**:
   - First dry-run the guarded inert bootstrap entry point (`workers/bootstrap/inert-worker.ts`) which enforces Owner authorization, exact account ID (`98f006bee4385d7eb9111708b291723f`), the 3-worker staging allowlist, `preview_urls: false`, and zero bindings/Admin assets/secrets/AI/D1:
     ```bash
     OWNER_STAGING_BOOTSTRAP_APPROVED=true \
     CLOUDFLARE_ACCOUNT_ID=98f006bee4385d7eb9111708b291723f \
       node scripts/guarded-staging-bootstrap.mjs --target staging --all-staging --dry-run
     ```
   - When the Owner explicitly authorizes initial empty Worker slot creation (this probes each remote target and refuses to overwrite any already-operational Worker or `www` / production Worker):
     ```bash
     OWNER_STAGING_BOOTSTRAP_APPROVED=true \
     CONFIRM_EXPLICIT_REMOTE_BOOTSTRAP=true \
     CLOUDFLARE_ACCOUNT_ID=98f006bee4385d7eb9111708b291723f \
       node scripts/guarded-staging-bootstrap.mjs --target staging --all-staging --execute-remote
     ```
   - Verify every bootstrapped slot responds strictly with HTTP `503` JSON (`status: "bootstrap_inert"`), `X-Robots-Tag: noindex, nofollow, noarchive`, `Cache-Control: no-store, no-cache, must-revalidate`, and `X-Suvra-Bootstrap-Mode: inert-503` (zero Admin assets, zero API routes, zero secrets, zero D1/AI exposure):
     ```bash
     curl -i https://suvra-api-staging.suvratech.workers.dev/api/health
     curl -i https://suvra-admin-staging.suvratech.workers.dev/
     curl -i https://suvra-staging.suvratech.workers.dev/
     ```
4. **Attach Existing Owner-Only Access Policy (`Suvra-Owner-Only`)**:
   - In Cloudflare Zero Trust (`https://suvratech.cloudflareaccess.com`), create one Self-Hosted Access Application covering **both** `suvra-admin-staging.suvratech.workers.dev` and `suvra-api-staging.suvratech.workers.dev/api/admin/*`.
   - Attach existing reusable policy **`Suvra-Owner-Only`** (`58d30394-d397-4823-9043-a063ef716c15`). Keep Account-wide Access **OFF** so public `www.suvratech.workers.dev` and `suvra-staging.suvratech.workers.dev` stay publicly reachable.
5. **Obtain Actual Staging Access Application `AUD`**:
   - Copy the generated Application Audience (`AUD`) tag from the new Staging Access Application (never reuse any production `AUD`).
6. **Create Separate Staging Turnstile Widget**:
   - Create a dedicated Managed Turnstile widget in Cloudflare Dashboard bound strictly to hostname `suvra-staging.suvratech.workers.dev` (never share keys with `suvra-turnstile-production`).
7. **Configure Environment-Specific Secrets & Strictly Separated Operator Env Files**:
   - **Never mix backend secrets into frontend `.env.staging` or `apps/admin/.env.staging`** (`validate-production-release.mjs` fails closed with `FRONTEND_ENV_BACKEND_SECRET_LEAK` if any backend secret key appears there). Keep untracked local files strictly scoped:
     1. **Public Frontend `.env.staging`** (copy from `.env.staging.example`):
        - `APP_URL="https://suvra-staging.suvratech.workers.dev"`
        - `SITE_URL="https://suvra-staging.suvratech.workers.dev"`
        - `VITE_SITE_URL="https://suvra-staging.suvratech.workers.dev"`
        - `ALLOW_INDEXING="false"`, `VITE_ALLOW_INDEXING="false"`
        - `VITE_API_BASE_URL="https://suvra-api-staging.suvratech.workers.dev"`
        - `VITE_TURNSTILE_SITE_KEY="<STAGING_WIDGET_SITE_KEY>"` *(public site key only)*
        - Keep all `VITE_ENABLE_*` flags `"false"`.
     2. **Admin Console `apps/admin/.env.staging`** (copy from `apps/admin/.env.staging.example`):
        - `VITE_API_BASE_URL=""` *(same-origin gateway Service Binding)*
        - `VITE_ENABLE_LOCAL_DEV_AUTH="false"`
        - `VITE_ADMIN_BUILD_PROFILE="production"`
     3. **API Worker `workers/suvra-api/.dev.vars.staging`** (copy from `workers/suvra-api/.dev.vars.staging.example`):
        - Remote non-secret vars (`ALLOWED_ORIGINS`, `ADMIN_ALLOWED_ORIGINS`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN`, `TURNSTILE_ALLOWED_HOSTNAMES`, `ENQUIRY_RETENTION_DAYS`) and distributed `RATE_LIMITER` binding (`ratelimits`, namespace `1001`, `60 req/60s`) are already declared in `workers/suvra-api/wrangler.jsonc` `env.staging`.
        - Set matching validation/operator values in local `workers/suvra-api/.dev.vars.staging`: `CLOUDFLARE_ACCOUNT_ID="98f006bee4385d7eb9111708b291723f"`, `D1_DATABASE_ID="03a93673-b1ba-4b0e-8c64-c45e8660e2ac"`, `ALLOWED_ORIGINS="https://suvra-staging.suvratech.workers.dev"`, `ADMIN_ALLOWED_ORIGINS="https://suvra-admin-staging.suvratech.workers.dev"`, `TURNSTILE_ALLOWED_HOSTNAMES="suvra-staging.suvratech.workers.dev"`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN="https://suvratech.cloudflareaccess.com"`, `ADMIN_OWNER_EMAILS="thedreamjob11@gmail.com"`, `CLOUDFLARE_ACCESS_AUD="<STAGING_ACCESS_AUD>"`, `TURNSTILE_SECRET_KEY="<STAGING_TURNSTILE_SECRET>"`, `IP_HASH_SALT="<RANDOM_32_BYTE_HEX>"`, `OWNER_WORKERS_DEV_DEFERRAL_APPROVED="true"`, `OWNER_REMOTE_ACTIVATION_APPROVED="true"`.
   - Push staging Worker secrets interactively via Wrangler (never expose secrets in Git or shell history):
     ```bash
     bun x --cwd workers/suvra-api wrangler secret put TURNSTILE_SECRET_KEY --env staging
     bun x --cwd workers/suvra-api wrangler secret put IP_HASH_SALT --env staging
     bun x --cwd workers/suvra-api wrangler secret put CLOUDFLARE_ACCESS_AUD --env staging
     bun x --cwd workers/suvra-api wrangler secret put ADMIN_OWNER_EMAILS --env staging
     ```
     *(Optional if adding an Editor account later: `bun x --cwd workers/suvra-api wrangler secret put ADMIN_EDITOR_EMAILS --env staging`. Never set `MEDIA_SIGNING_SECRET` unless `GATE-09` is approved.)*
   - Once Steps 4–6 and the `wrangler secret put` pushes above are verified on Cloudflare, set `STAGING_ACCESS_PROTECTION_VERIFIED="true"` and `STAGING_SECRETS_VERIFIED="true"` inside `workers/suvra-api/.dev.vars.staging` (`guarded-deploy.mjs --execute-remote` refuses to promote out of inert bootstrap without both flags).
8. **Build Staging Bundles & Validate Operational Transition Configuration**:
   *(Export each service's `.env.staging` cleanly into a subshell so `vite build` receives the staging variables without touching `.env.production`.)*
   ```bash
   (set -a && . ./apps/admin/.env.staging && set +a && bun run --cwd apps/admin build)
   (set -a && . ./.env.staging && set +a && bun run build:staging)

   node scripts/validate-production-release.mjs \
     --target staging --service api \
     --env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config workers/suvra-api/wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --verify-bootstrap-transition --json

   node scripts/validate-production-release.mjs \
     --target staging --service admin \
     --env-file apps/admin/.env.staging \
     --api-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config apps/admin/wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --verify-bootstrap-transition --json

   node scripts/validate-production-release.mjs \
     --target staging --service public \
     --env-file .env.staging \
     --api-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --verify-bootstrap-transition --json
   ```
9. **Run Guarded Operational Deployment Dry-Runs**:
   ```bash
   node scripts/guarded-deploy.mjs --target staging --service api \
     --env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config workers/suvra-api/wrangler.jsonc --verify-bootstrap-transition --dry-run
   node scripts/guarded-deploy.mjs --target staging --service admin \
     --env-file apps/admin/.env.staging \
     --api-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config apps/admin/wrangler.jsonc --verify-bootstrap-transition --dry-run
   node scripts/guarded-deploy.mjs --target staging --service public \
     --env-file .env.staging \
     --api-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config wrangler.jsonc --verify-bootstrap-transition --dry-run
   ```
10. **Perform Explicitly Authorized Operational Transition Deployment**:
    *(Only after Steps 4–9 succeed; `guarded-deploy.mjs --execute-remote` enforces `STAGING_ACCESS_PROTECTION_VERIFIED=true`, `STAGING_SECRETS_VERIFIED=true`, `OWNER_REMOTE_ACTIVATION_APPROVED=true`, and `CONFIRM_EXPLICIT_REMOTE_DEPLOY=true`.)*
    ```bash
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service api \
      --env-file workers/suvra-api/.dev.vars.staging \
      --wrangler-config workers/suvra-api/wrangler.jsonc --execute-remote
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service admin \
      --env-file apps/admin/.env.staging \
      --api-env-file workers/suvra-api/.dev.vars.staging \
      --wrangler-config apps/admin/wrangler.jsonc --execute-remote
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service public \
      --env-file .env.staging \
      --api-env-file workers/suvra-api/.dev.vars.staging \
      --wrangler-config wrangler.jsonc --execute-remote
    ```
11. **Verify Health, Readiness & `noindex` Endpoints**:
    - Confirm `GET https://suvra-api-staging.suvratech.workers.dev/api/health` returns HTTP `200` (`{"success":true,"data":{"status":"ok"}}`).
    - Confirm `GET https://suvra-api-staging.suvratech.workers.dev/api/ready` returns HTTP `200` (`{"success":true,"data":{"status":"ready","database":"connected"}}`).
    - Confirm `https://suvra-staging.suvratech.workers.dev` serves `X-Robots-Tag: noindex, nofollow`, `<meta name="robots" content="noindex, nofollow" />`, and `Disallow: /` in `robots.txt`; confirm `https://www.suvratech.workers.dev` remains completely unchanged.
12. **Test Authorized & Unauthorized Admin Access**:
    - Confirm unauthenticated `GET https://suvra-admin-staging.suvratech.workers.dev` redirects to Cloudflare Access `Suvra-Owner-Only` login and unauthenticated `https://suvra-api-staging.suvratech.workers.dev/api/admin/me` rejects (`302` / `401`).
    - Confirm non-admin `/api/*` paths (e.g., `/api/enquiries`, `/api/chat`) requested on `suvra-admin-staging.suvratech.workers.dev` return fail-closed `404` JSON.
    - Confirm cross-origin `/api/admin/me` requests from `https://suvra-staging.suvratech.workers.dev` or `https://www.suvratech.workers.dev` fail with `403`.
    - Confirm authenticated Owner (`thedreamjob11@gmail.com`) loads `/api/admin/overview` and `/api/admin/security/context` (`environment: "staging"`, `zeroTrustEnforced: true`, `runtimeFlags.devAuthBypass: false`, `runtimeFlags.enableAssistantAi: false`).
13. **Test Turnstile Rejection & Synthetic Intake**:
    - Under temporary staging intake verification (`ENFORCE_TURNSTILE=true`), verify missing/invalid Turnstile token is rejected (`403`) and valid staging Turnstile submission creates a synthetic enquiry triaged in `suvra-admin-staging`.
14. **Clean Up Synthetic Test Records**:
    - Execute DPDP erasure / delete any synthetic test enquiry and verification row on `suvra-d1-staging` so staging returns to `0` test customer PII rows, then return staging flags to fail-closed defaults if needed.
15. **Perform Staging Backup and Isolated Recovery Drill (`GATE-10`)**:
    - Provision OCI Always Free home region + `₹1` budget alert + private bucket + offline Ed25519 signing/AES keystores, run remote staging encrypted backup, and execute full isolated restore + `verify-app` + `authorize-reopening` verification before moving toward any production `GATE-06` signed D1 migration.
