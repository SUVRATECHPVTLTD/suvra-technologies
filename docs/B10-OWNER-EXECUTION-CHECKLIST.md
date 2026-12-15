# Suvra Technologies — B10 Owner Execution Checklist

**Authorized By**: `Ravi Ranjan` (Founder & CEO, Suvra Technologies)  
**Updated**: `2026-12-15` (`B10-B.4` Secure `workers.dev` Infrastructure & Deployment Readiness)  
**Policy**: `ZERO-COST FIRST` · **Live Public Website**: `https://www.suvratech.workers.dev` *(Untouched)*

---

## Verified Current Cloud Inventory (`98f006bee4385d7eb9111708b291723f`)

- **Live Website**: `www` (`https://www.suvratech.workers.dev`, GitHub-connected) — **do NOT modify**.
- **Staging D1 (`suvra-d1-staging`, `03a93673-b1ba-4b0e-8c64-c45e8660e2ac`)**: **Already migrated & initialized remotely** (`6` migrations, `22` app tables, `74` init queries, `0.57 MB`, `14` unpublished INR pricing rows, `ai_backend_enabled = 0`, `0` enquiries, `0` Admin identities). **Do NOT reset, recreate, or re-run migrations.**
- **Production D1 (`suvra-d1-production`, `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`)**: Provisioned **empty (`0` tables)** — gated behind staging verification and OCI backup readiness.
- **Zero Trust**: Team `https://suvratech.cloudflareaccess.com`, Account-wide Access **OFF**, reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`, Allow `thedreamjob11@gmail.com`, 24h). **Not yet attached to any Access application.**
- **Turnstile**: Production widget `suvra-turnstile-production` (`www.suvratech.workers.dev`, Managed, Pre-clearance Disabled, secret rotated). Staging widget not yet created.

---

## Step 0: Owner GitHub Cleanup & Local Pre-Flight (`GATE-01`)

1. Inspect `git status` and diff carefully on Owner's local clone. Notice `.gitignore` excludes `dist/`, `dist-staging/`, `dist-admin/`, `.backup-state/`, keystores, anti-replay/accounting files, and secret `.env*` / `.dev.vars*` files.
2. Validate repository hygiene, template materialization, builds, and release configuration locally before pushing:
   ```bash
   bun run lint
   bun run env:validate-sources --json
   bun run env:materialize --json
   bun run env:verify --json
   git ls-files -z | tr '\0' '\n' | node scripts/validate-tracked-env-templates.mjs --stdin --json
   node scripts/validate-tracked-env-templates.mjs --require-materialized --json
   bun run build
   bun run build:staging
   bun run --cwd apps/admin lint && bun run --cwd apps/admin build
   node scripts/validate-production-release.mjs --target local --json
   ```
3. Push manually only after Owner review and confirm all 4 GitHub Actions jobs (`verify-frontend`, `verify-admin`, `verify-backend`, `verify-backups`) pass green remotely.

---

## Step 1–16: Staged Remote Activation Checklist (Execute Only With Explicit Owner Action Per Step)

- [ ] **1. Legal Entity & Custom Domain Deferral (`GATE-02`)**: Owner decision recorded (`2026-12-15`): custom domain purchase postponed; temporary isolated `workers.dev` endpoints approved for staging (`suvra-staging`, `suvra-api-staging`, `suvra-admin-staging`) without waiving production compliance/legal/security/backup gates.
- [ ] **2. Account Free-Tier Verification**: Confirm Workers Free, Durable Objects Free, D1 Free, Zero Trust Free (`<= 50` seats, Account-wide Access remains **OFF**), and R2 eligibility if R2 is ever requested (`GATE-09`).
- [x] **3. Staging D1 Provisioning & Baseline Schema (`suvra-d1-staging`)**: Owner provisioned, remotely migrated (`6/6`), and initialized (`22` tables, `14` unpublished INR rows, `ai_backend_enabled = 0`, `0` enquiries/admins). Keep remote state untouched (`bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote` to inspect read-only if needed).
- [ ] **4. Provision Staging Zero Trust Access Application (`GATE-03`)**:
  1. Keep **Account-wide Access OFF**.
  2. Create a Self-Hosted Access application covering `suvra-admin-staging.suvratech.workers.dev` (plus `suvra-api-staging.suvratech.workers.dev/api/admin/*`) and attach reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`).
  3. Copy the resulting Application Audience Tag (`AUD`) into staging `CLOUDFLARE_ACCESS_AUD` (`wrangler secret put` on `suvra-api-staging`).
- [ ] **5. Deploy Staging API, Same-Origin Admin Gateway & Staging Public Site (`GATE-03`)**:
  1. Put `suvra-api-staging` Worker secrets (`CLOUDFLARE_ACCESS_AUD`, `ADMIN_OWNER_EMAILS`, `TURNSTILE_SECRET_KEY`, `IP_HASH_SALT`, `NOTIFICATION_SIGNING_SECRET`, `CLOUDFLARE_ACCOUNT_ID=98f006bee4385d7eb9111708b291723f`) + staging `.env` with `ALLOWED_ORIGINS=https://suvra-staging.suvratech.workers.dev`, `ADMIN_ALLOWED_ORIGINS=https://suvra-admin-staging.suvratech.workers.dev`.
  2. Validate staging deploys via `node scripts/validate-production-release.mjs --target staging --service <api|admin|public> ... --check-deploy-refusal`.
  3. Build `bun run --cwd apps/admin build` (or staging build with `VITE_API_BASE_URL=""`) and `bun run build:staging` (`ALLOW_INDEXING=false`, `VITE_API_BASE_URL=https://suvra-api-staging.suvratech.workers.dev`).
  4. Deploy via `node scripts/guarded-deploy.mjs --target staging --service api|admin|public --env-file <staging-env> --execute-remote`.
  5. Confirm unauthenticated `https://suvra-admin-staging.suvratech.workers.dev` hits Cloudflare Access, `/api/health` returns `200`, cross-origin `/api/admin/*` from `suvra-staging` returns `403`, and non-admin `/api/*` on Admin returns `404`.
- [ ] **6. Create Staging Turnstile Widget & Run Non-Prod Verification (`GATE-04`)**: Create dedicated Staging Turnstile widget for `suvra-staging.suvratech.workers.dev`, bind staging secrets, test synthetic enquiry -> Access-authenticated Admin triage -> DPDP erasure -> delete synthetic row.
- [ ] **7. Optional R2 Screening Readiness (`GATE-09`)**: Leave `ENABLE_MEDIA_STORAGE=false` and `r2_buckets: []` unless external webhook malware scanner + buckets are approved.
- [ ] **8. OCI Tenancy & Remote Staging Backup (`GATE-10`)**: Confirm Always Free home region & eligibility, configure `₹1`/`$1` Billing Budget, create private bucket `suvra-encrypted-backups`, offline Ed25519 signing + AES keystores (public `verify-only` on runner hosts), signed `SignedRemoteProviderUsageEvidence`, and execute the remote staging backup + isolated restore drill.
- [ ] **9. Legal Policy Counsel Sign-Off (`GATE-05`)**: Finalize `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy` (`LEGAL-POLICY-PUBLICATION-CHECKLIST.md` + `B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`). Required before public `workers.dev` or custom-domain commercial activation.
- [ ] **10. Production D1 Guarded Migration & Clean Init (`GATE-06`)**: Only after Steps 5–8 pass: migrate `suvra-d1-production` (`5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`) via `scripts/guarded-d1-migrate.mjs --target production --execute-remote` and initialize clean baseline via `workers/suvra-api/scripts/init-db.ts --env production` (`14` unpublished INR rows, `ai_backend_enabled = 0`, `0` enquiries/admins).
- [ ] **11. Production Zero Trust Access Application & Secret Put (`GATE-06`)**: Create a distinct Production Self-Hosted Access App covering `suvra-admin-prod.suvratech.workers.dev` (plus `suvra-api-prod.suvratech.workers.dev/api/admin/*` or future custom domains), attach `Suvra-Owner-Only` (`58d30394-...`), and set distinct Production `CLOUDFLARE_ACCESS_AUD` + Production Turnstile Secret Key on `suvra-api-prod`.
- [ ] **12. Restricted Production `workers.dev` Deployment OR Custom-Domain Cutover**: Require `OWNER_REMOTE_ACTIVATION_APPROVED=true` and `OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true` (for temporary `workers.dev` Admin/API) OR `CUSTOM_DOMAIN_MIGRATION_APPROVED=true` + custom DNS/TLS (`B10-DOMAIN-DNS-TLS-GUIDE.md`) + disjoint `--peer-env-file`.
- [ ] **13. Controlled Feature Activation (`GATE-07`, `GATE-08`, `GATE-12`)**: Keep enquiry intake, CMS/INR pricing publication, R2 media, and live AI (`@cf/meta/llama-3.1-8b-instruct-fp8-fast`) disabled until each specific Owner & legal gate is approved.
- [ ] **14. Backup Schedule & Monitoring (`GATE-11`)**: Enable `BACKUP_REMOTE_ENABLED=true` and scheduled daily backup only after staging drill acceptance; keep retention pruning disabled until 14-day history audit.
- [ ] **15. Search Indexing & Future Custom-Domain Migration (`GATE-13`)**: Keep `https://www.suvratech.workers.dev` GSC allowlist untouched until custom domain cutover; keep `suvra-staging`, `suvra-admin-staging`, and `suvra-admin-prod` permanently `noindex`.
- [ ] **16. Post-Cutover Verification**: Verify `/api/ready`, sanitized logs, backup checks, and Owner daily checks per `B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md`.
