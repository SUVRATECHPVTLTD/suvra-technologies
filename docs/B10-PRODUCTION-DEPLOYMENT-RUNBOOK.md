# Suvra Technologies — B10 Production Deployment Runbook

**Phase**: `B10-B Production Cutover` (BLOCKED WITHOUT EXPLICIT OWNER SIGN-OFF PER GATE)  
**Dependency Order (Section 73)**: Follow Stages 1–15 sequentially; optional AI (`GATE-12`), R2 (`GATE-09`), and CMS/Pricing (`GATE-08`) remain safely disabled for a baseline static website launch.

---

## 1. Pre-Cutover Mandatory Gates

1. Staging (`docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md`) verified green with zero unapproved `workers.dev` or staging identifiers copied into production configs.
2. Owner purchased official domain and verified Cloudflare DNS + Strict TLS + DNSSEC (`docs/B10-DOMAIN-DNS-TLS-GUIDE.md`).
3. Separate production D1 (`suvra-d1-production`), API Worker secrets, and Cloudflare Zero Trust Access application (`admin.<official-domain>`) configured.
4. Release configuration validator passes all checks across **Wrangler bindings, account ID, peer staging vs production isolation, numeric ceilings, and Owner approvals**:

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

## 2. Production Deployment Sequence

1. **Provision & Migrate Production D1**: Apply `0000`–`0005` (`wrangler d1 migrations apply DB --env production --remote`) + seed **non-demo clean baseline** (`assistant_config.ai_backend_enabled = 0`, 14 `services_pricing` as `Custom Pricing` with `is_published = 0`).
2. **Deploy Production API Worker (`suvra-api`) via Guarded Entry Point**: Push secrets via `wrangler secret put ... --env production`, confirm `DEV_AUTH_BYPASS="false"`, `ENABLE_DEV_TURNSTILE_BYPASS="false"`, `ENFORCE_ZERO_TRUST="true"`, `ENFORCE_TURNSTILE="true"`, validate with `--dry-run`, then execute through `scripts/guarded-deploy.mjs`:
   ```bash
   node scripts/guarded-deploy.mjs --target production --service api \
     --env-file workers/suvra-api/.dev.vars.production \
     --peer-env-file workers/suvra-api/.dev.vars.staging \
     --wrangler-config workers/suvra-api/wrangler.jsonc \
     --dry-run
   ```
3. **Deploy Production Admin Console (`dist-admin/`)**: Build clean (`bun run --cwd apps/admin build` — never E2E mode), validate via `scripts/guarded-deploy.mjs --service admin --target production`, and deploy strictly behind Cloudflare Zero Trust Access (`GATE-06`).
4. **Deploy Production Public Website (`www`, `dist/`)**:
   - Disabled-feature `workers.dev` preview hosting uses `node scripts/guarded-deploy.mjs --target preview --service public --preview-disabled-hosting --dry-run` (all activation flags `false`, `noindex, nofollow`).
   - Production cutover initially deploys via `scripts/guarded-deploy.mjs --target production --service public` with `ALLOW_INDEXING=false` until post-deploy verification confirms canonical URL, TLS, CSP, headers, and legal approvals (`GATE-05`).
   - Once legal & Owner indexing approvals (`GATE-13`) are signed, rebuild with `SITE_URL=https://<official-domain>`, `VITE_SITE_URL=https://<official-domain>`, `ALLOW_INDEXING=true`, `VITE_ALLOW_INDEXING=true`, `OWNER_INDEXING_APPROVED=true`, `LEGAL_PRIVACY_APPROVED=true`, and verify `dist/_headers` removes `X-Robots-Tag: noindex, nofollow`.
5. **Governance & Bypass Boundary Note**: Repository-level wrappers (`scripts/guarded-deploy.mjs`, `package.json` deploy scripts) enforce validated configs and abort on any mismatch before invoking Wrangler, **but cannot prevent an externally privileged operator with direct Cloudflare API tokens from calling Wrangler manually**. Token scoping, protected CI/CD environments, and Owner approvals remain mandatory external controls.
6. **Post-Deploy Verification**: Verify HTTP `200` on valid public routes, real HTTP `404` on unknown routes, `<meta name="robots" content="index, follow" />` ONLY on custom domain (or explicitly allowlisted `https://www.suvratech.workers.dev` when approved), `noindex` preserved on unapproved `*.workers.dev`/staging previews, `GET /api/ready` = `200`, `admin` login via Access, and external `lighthouse`/`@axe-core/cli` scans.
