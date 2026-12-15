# Suvra Technologies — B10 Staging Deployment Runbook (`workers.dev`)

**Phase**: `B10-B.4 Staging Workers.dev Readiness` (`GATE-03` / `GATE-04`)  
**Current Remote State (`2026-12-15`)**:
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
| **Staging API** | `suvra-api-staging` | `https://suvra-api-staging.suvratech.workers.dev` | `workers/suvra-api/wrangler.jsonc --env staging` (`preview_urls: false`) | API `noindex` |
| **Staging Admin Gateway** | `suvra-admin-staging` | `https://suvra-admin-staging.suvratech.workers.dev` | `apps/admin/wrangler.jsonc --env staging` (`./dist-admin`, Service Binding `API -> suvra-api-staging`) | Strictly `noindex, nofollow, noarchive` |

---

## 2. Exact 15-Step Owner-Executable Guarded Staging Procedure (Section 13)

Execute these steps strictly in order only when the Owner explicitly begins `B10-B` staging activation:

1. **Verify Cloudflare Account and Accepted GitHub Commit**:
   - Confirm local checkout matches accepted `main` commit (`4596b3c31c7afa107ad306ff9be5a7ef1a72eeb5` + `B10-B.4` commit), all 4 GitHub Actions jobs are green, and `wrangler whoami` targets Account ID `98f006bee4385d7eb9111708b291723f`.
   - Perform read-only D1 check only (never re-migrate):
     ```bash
     bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote
     ```
2. **Validate Free-Tier Eligibility (`ZERO-COST FIRST`)**:
   - Verify Workers Free, Durable Objects Free, D1 Free, and Zero Trust Free (`<= 50` seats, Account-wide Access remaining **OFF**) are active in Cloudflare Dashboard with zero paid subscriptions required.
3. **Provision Inert Isolated Staging Workers (`suvra-api-staging`, `suvra-admin-staging`, `suvra-staging`)**:
   - Build clean staging bundles locally (`bun run --cwd apps/admin build` and `bun run build:staging`) and prepare inert Worker slots (`suvra-api-staging` first so Service Binding `API` resolves for `suvra-admin-staging`) before putting live secrets or attaching Access/intake traffic. Keep all activation flags `false`.
4. **Attach Existing Owner-Only Access Policy (`Suvra-Owner-Only`)**:
   - In Cloudflare Zero Trust (`https://suvratech.cloudflareaccess.com`), create one Self-Hosted Access Application covering **both** `suvra-admin-staging.suvratech.workers.dev` and `suvra-api-staging.suvratech.workers.dev/api/admin/*`.
   - Attach existing reusable policy **`Suvra-Owner-Only`** (`58d30394-d397-4823-9043-a063ef716c15`). Keep Account-wide Access **OFF** so public `www.suvratech.workers.dev` and `suvra-staging.suvratech.workers.dev` stay publicly reachable.
5. **Obtain Actual Staging Access Application `AUD`**:
   - Copy the generated Application Audience (`AUD`) tag from the new Staging Access Application (never reuse any production `AUD`).
6. **Create Separate Staging Turnstile Widget**:
   - Create a dedicated Managed Turnstile widget in Cloudflare Dashboard bound strictly to hostname `suvra-staging.suvratech.workers.dev` (never share keys with `suvra-turnstile-production`).
7. **Configure Environment-Specific Secrets & Operator `.env` Files**:
   - Copy sanitized templates locally (never commit filled files): `.env.staging.example` -> `.env.staging`, `apps/admin/.env.staging.example` -> `apps/admin/.env.staging` (`VITE_API_BASE_URL=""`), and `workers/suvra-api/.dev.vars.staging.example` -> `workers/suvra-api/.dev.vars.staging` (plus staging `CLOUDFLARE_ACCOUNT_ID="98f006bee4385d7eb9111708b291723f"`, `D1_DATABASE_ID="03a93673-b1ba-4b0e-8c64-c45e8660e2ac"`, `ALLOWED_ORIGINS="https://suvra-staging.suvratech.workers.dev"`, `ADMIN_ALLOWED_ORIGINS="https://suvra-admin-staging.suvratech.workers.dev"`, `TURNSTILE_ALLOWED_HOSTNAMES="suvra-staging.suvratech.workers.dev"`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN="https://suvratech.cloudflareaccess.com"`, `ADMIN_OWNER_EMAILS="thedreamjob11@gmail.com"`, `OWNER_WORKERS_DEV_DEFERRAL_APPROVED="true"`, `OWNER_REMOTE_ACTIVATION_APPROVED="true"`).
   - Push staging Worker secrets interactively via Wrangler (never expose secrets in Git or shell arguments):
     ```bash
     bun x --cwd workers/suvra-api wrangler secret put TURNSTILE_SECRET_KEY --env staging
     bun x --cwd workers/suvra-api wrangler secret put IP_HASH_SALT --env staging
     bun x --cwd workers/suvra-api wrangler secret put CLOUDFLARE_ACCESS_AUD --env staging
     bun x --cwd workers/suvra-api wrangler secret put CLOUDFLARE_ACCESS_TEAM_DOMAIN --env staging
     bun x --cwd workers/suvra-api wrangler secret put ADMIN_OWNER_EMAILS --env staging
     bun x --cwd workers/suvra-api wrangler secret put ADMIN_EDITOR_EMAILS --env staging
     ```
8. **Validate Complete Staging Configuration**:
   ```bash
   node scripts/validate-production-release.mjs \
     --target staging --service api \
     --env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config workers/suvra-api/wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --json

   node scripts/validate-production-release.mjs \
     --target staging --service admin \
     --env-file apps/admin/.env.staging \
     --wrangler-config apps/admin/wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --json

   node scripts/validate-production-release.mjs \
     --target staging --service public \
     --env-file .env.staging \
     --wrangler-config wrangler.jsonc \
     --require-account-identity --check-deploy-refusal --json
   ```
9. **Run Guarded Deployment Dry-Runs**:
   ```bash
   node scripts/guarded-deploy.mjs --target staging --service api \
     --env-file workers/suvra-api/.dev.vars.staging --wrangler-config workers/suvra-api/wrangler.jsonc --dry-run
   node scripts/guarded-deploy.mjs --target staging --service admin \
     --env-file apps/admin/.env.staging --wrangler-config apps/admin/wrangler.jsonc --dry-run
   node scripts/guarded-deploy.mjs --target staging --service public \
     --env-file .env.staging --wrangler-config wrangler.jsonc --dry-run
   ```
10. **Perform Explicitly Authorized Staging Deployment**:
    ```bash
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service api \
      --env-file workers/suvra-api/.dev.vars.staging --wrangler-config workers/suvra-api/wrangler.jsonc --execute-remote
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service admin \
      --env-file apps/admin/.env.staging --wrangler-config apps/admin/wrangler.jsonc --execute-remote
    CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
      --target staging --service public \
      --env-file .env.staging --wrangler-config wrangler.jsonc --execute-remote
    ```
11. **Verify Health, Readiness & `noindex` Endpoints**:
    - Confirm `GET https://suvra-api-staging.suvratech.workers.dev/api/health` returns `200` (`environment: "staging"`, `appVersion: "0.10.0-b10"`).
    - Confirm `GET https://suvra-api-staging.suvratech.workers.dev/api/ready` returns `200` (`database: "connected"`, `suvra-d1-staging`).
    - Confirm `https://suvra-staging.suvratech.workers.dev` serves `X-Robots-Tag: noindex, nofollow`, `<meta name="robots" content="noindex, nofollow" />`, and `Disallow: /` in `robots.txt`; confirm `https://www.suvratech.workers.dev` remains completely unchanged.
12. **Test Authorized & Unauthorized Admin Access**:
    - Confirm unauthenticated `GET https://suvra-admin-staging.suvratech.workers.dev` redirects to Cloudflare Access `Suvra-Owner-Only` login and unauthenticated `https://suvra-api-staging.suvratech.workers.dev/api/admin/me` rejects (`302` / `401`).
    - Confirm non-admin `/api/*` paths (e.g., `/api/enquiries`, `/api/chat`) requested on `suvra-admin-staging.suvratech.workers.dev` return fail-closed `404` JSON.
    - Confirm cross-origin `/api/admin/me` requests from `https://suvra-staging.suvratech.workers.dev` or `https://www.suvratech.workers.dev` fail with `403`.
    - Confirm authenticated Owner (`thedreamjob11@gmail.com`) loads `/api/admin/overview` and `/api/admin/security/context` (`zeroTrustEnforced: true`, `devAuthBypass: false`, `enableAssistantAi: false`).
13. **Test Turnstile Rejection & Synthetic Intake**:
    - Under temporary staging intake verification (`ENFORCE_TURNSTILE=true`), verify missing/invalid Turnstile token is rejected (`403`) and valid staging Turnstile submission creates a synthetic enquiry triaged in `suvra-admin-staging`.
14. **Clean Up Synthetic Test Records**:
    - Execute DPDP erasure / delete any synthetic test enquiry and verification row on `suvra-d1-staging` so staging returns to `0` test customer PII rows, then return staging flags to fail-closed defaults if needed.
15. **Perform Staging Backup and Isolated Recovery Drill (`GATE-10`)**:
    - Provision OCI Always Free home region + `₹1` budget alert + private bucket + offline Ed25519 signing/AES keystores, run remote staging encrypted backup, and execute full isolated restore + `verify-app` + `authorize-reopening` verification before moving toward any production `GATE-06` D1 migration.
