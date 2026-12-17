# Suvra Technologies — B10 Production Deployment Runbook

**Phase**: `B10-B Production Cutover` (BLOCKED WITHOUT EXPLICIT OWNER SIGN-OFF PER GATE)  
**Dependency Order (Section 73)**: Distinguish explicitly between:
- **Restricted `workers.dev` Deployment (`restricted_workers_dev_deployment`)**: Optional Owner-approved `suvra-api-prod` + Access-protected `suvra-admin-prod` on `*.suvratech.workers.dev` while custom domain is deferred (`GATE-02`). This is **NOT** equivalent to an unrestricted commercial custom-domain launch.
- **Production Custom-Domain Business Activation (`production_custom_domain_activation`)**: Full commercial launch on Owner-purchased custom domain (`GATE-02` + `GATE-05` + `GATE-13`).

---

## 1. Pre-Cutover Mandatory Gates

1. Staging (`docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md`) verified green (`suvra-staging`, `suvra-api-staging`, `suvra-admin-staging`, Access `Suvra-Owner-Only`, staging Turnstile) with zero staging IDs copied to production.
2. **Domain Strategy Check (`GATE-02`)**:
   - If using **Restricted `workers.dev` Deployment**: Owner must explicitly supply `OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true`, bind `suvra-api-prod` to `suvra-d1-production`, protect `suvra-admin-prod.suvratech.workers.dev` + `suvra-api-prod.suvratech.workers.dev/api/admin/*` with a **distinct Production Cloudflare Access Application**, and preserve `www.suvratech.workers.dev` untouched.
   - If executing **Custom-Domain Business Activation**: Owner completes custom domain purchase, DNSSEC, Strict TLS, and `CUSTOM_DOMAIN_MIGRATION_APPROVED=true` (`docs/B10-DOMAIN-DNS-TLS-GUIDE.md`).
3. **Production D1 (`suvra-d1-production`, ID `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`)**: Currently **empty / unmigrated remotely** — apply migrations ONLY after staging verification and backup readiness (`GATE-10`).
4. **Legal & Compliance Gates (`GATE-05`, `GATE-07`–`12`)**: Deferring a custom domain does NOT waive `LEGAL_PRIVACY_APPROVED=true` for enquiry/indexing activation, `OWNER_AI_ACTIVATION_APPROVED=true` for AI, or backup verification (`GATE-10`).
5. Validate release config with peer staging evidence before any command:

```bash
node scripts/validate-production-release.mjs \
  --target production \
  --service api \
  --env-file workers/suvra-api/.dev.vars.production \
  --peer-env-file workers/suvra-api/.dev.vars.staging \
  --wrangler-config workers/suvra-api/wrangler.jsonc \
  --require-peer-env \
  --require-account-identity \
  --check-deploy-refusal
```

---

## 2. Production Deployment Sequence

1. **Migrate & Initialize Production D1 (`suvra-d1-production`)**: Execute pre-change snapshot export & recovery readiness verification, apply `0000`–`0005` via guarded workflow requiring Ed25519 verify-only keystore + signed B10-R2 Owner roster + signed staging verification + signed backup readiness + signed `d1_production_migration` authorization + anti-replay (`OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true node scripts/guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --auth-keystore <keystore.json> --owner-roster <roster.json> --staging-evidence <staging.json> --backup-readiness-evidence <backup.json> --production-auth <migration-auth.json> --anti-replay-state <anti-replay.json> --execute-remote`), then initialize **clean baseline only** via distinct operation-specific `d1_production_init` authorization (`OWNER_REMOTE_INIT_APPROVED=true CONFIRM_EXPLICIT_REMOTE_INIT=true bun run --cwd workers/suvra-api scripts/init-db.ts --env production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --auth-keystore <keystore.json> --owner-roster <roster.json> --staging-evidence <staging.json> --backup-readiness-evidence <backup.json> --production-auth <init-auth.json> --anti-replay-state <anti-replay.json> --execute-remote`) (`assistant_config.ai_backend_enabled = 0`, `14` unpublished INR `pricing_configs`, `0` enquiries, `0` test admins, `0` synthetic markers). Boolean flags (`STAGING_MIGRATION_VERIFIED=true`, `PRODUCTION_BACKUP_READINESS_VERIFIED=true`) and unsigned JSON are strictly rejected.
2. **Configure Production Access & Turnstile Secrets**:
   - Production Turnstile widget `suvra-turnstile-production` already exists for `www.suvratech.workers.dev` (secret rotated; store only in Cloudflare Worker secrets via `wrangler secret put TURNSTILE_SECRET_KEY --env production`, never in git/docs).
   - Create a separate Production Zero Trust Access App in `https://suvratech.cloudflareaccess.com` protecting `suvra-admin-prod.suvratech.workers.dev` + `suvra-api-prod.suvratech.workers.dev/api/admin/*` (or custom `admin.<domain>` + `api.<domain>/api/admin/*`) attached to `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`), with a distinct `CLOUDFLARE_ACCESS_AUD` from staging.
3. **Deploy Production API Worker (`suvra-api-prod`) via Guarded Entry Point**:
   ```bash
   node scripts/guarded-deploy.mjs --target production --service api \
     --env-file workers/suvra-api/.dev.vars.production \
     --peer-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config workers/suvra-api/wrangler.jsonc \
     --dry-run
   ```
4. **Deploy Production Admin Worker Gateway (`suvra-admin-prod`)**:
   - Build clean (`bun run --cwd apps/admin build`, `VITE_API_BASE_URL=""`, never `--mode e2e`).
   - Validate and deploy via `scripts/guarded-deploy.mjs --target production --service admin --wrangler-config apps/admin/wrangler.jsonc` binding `API -> suvra-api-prod`.
5. **Public Website (`www`)**:
   - Do **not** alter `https://www.suvratech.workers.dev` unless Owner explicitly schedules a feature/domain cutover (`GATE-02` + `GATE-05` + `GATE-13`).
   - Custom-domain cutover initially deploys `dist/` with `ALLOW_INDEXING=false` until TLS/CSP/legal checks pass, then enables `ALLOW_INDEXING=true` + `OWNER_INDEXING_APPROVED=true` + `LEGAL_PRIVACY_APPROVED=true`.
6. **Governance & Bypass Boundary Note**: Repository-level wrappers (`scripts/guarded-deploy.mjs`, `package.json` deploy scripts) enforce validated configs and abort on any mismatch before invoking Wrangler, **but cannot prevent an externally privileged operator with direct Cloudflare API tokens from calling Wrangler manually**. Token scoping, protected CI/CD environments, and Owner approvals remain mandatory external controls.
7. **Post-Deploy Verification**: Verify HTTP `200` on valid public routes, real HTTP `404` on unknown routes, `GET /api/ready` = `200`, `suvra-admin-prod` Access enforcement + same-origin `/api/admin/overview`, `403` on cross-origin `/api/admin/*`, and external `lighthouse`/`@axe-core/cli` scans.
