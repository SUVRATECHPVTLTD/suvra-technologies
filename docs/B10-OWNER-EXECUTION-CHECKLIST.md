# Suvra Technologies — B10 Owner Execution Checklist

**Authorized By**: `Ravi Ranjan` (Founder & CEO, Suvra Technologies)  
**Starting Point**: After verifying the consolidated `B10-R2` 32-point completion report (`READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION — B10-R2 COMPLETE`) and reviewing the repository diff.

---

## Step 0: Owner GitHub Cleanup & Synchronization (`GATE-01`)

1. Inspect `git status` and diff carefully on Owner's local clone.
2. Notice `.gitignore` excludes `dist/`, `dist-admin/`, `.backup-state/`, keystores, anti-replay/accounting files, and all `.env*` files except the directly tracked `.env.example`, `apps/admin/.env.example`, and `tools/backup/.env.example` templates. The `4` staging/production sanitized templates (`.env.staging.example`, `.env.production.example`, `apps/admin/.env.staging.example`, `apps/admin/.env.production.example`) are deterministically generated from the version-controlled authoritative sources in `config/env-templates/` (`public-staging.env.template`, `public-production.env.template`, `admin-staging.env.template`, `admin-production.env.template`), which AI Studio exports cleanly. If `dist-admin/` (or any previously tracked generated/secret file) was committed earlier on Owner's Git clone, run **once** cleanly:
   ```bash
   git rm -r --cached dist-admin
   ```
3. Before committing or pushing from Owner's local clone, validate tracked templates and materialize + verify the generated `.env.{staging,production}.example` files locally:
   ```bash
   bun run lint
   bun run env:validate-sources --json
   bun run env:materialize --json
   bun run env:verify --json
   git ls-files -z | tr '\0' '\n' | node scripts/validate-tracked-env-templates.mjs --stdin --json
   node scripts/validate-tracked-env-templates.mjs --require-materialized --json
   bun run build
   node scripts/validate-production-release.mjs --target local --json
   ```
4. Commit after Owner inspection using:
   ```text
   fix(ci): resolve AI Studio dotfile synchronization with secure template materialization
   ```
5. Push manually only after Owner review and confirm GitHub Actions (`verify-frontend`, `verify-admin`, `verify-backend`, `verify-backups`) all pass green remotely.

## Step 1–15: Staged B10-B Remote Activation Sequence (Execute Only With Explicit Approval Per Step)

- [ ] **1. Legal Entity & Official Domain Selection (`GATE-02`)**: Confirm entity details and register official custom domain; configure Cloudflare DNS (`B10-DOMAIN-DNS-TLS-GUIDE.md`) + DNSSEC + Strict TLS (`Full (Strict)`).
- [ ] **2. Account Free-Tier Verification**: Verify Cloudflare Workers/D1/Access limits and real account payment/free-tier eligibility before enabling R2 (`GATE-09`) or Zero Trust Access.
- [ ] **3. Staging D1 & Worker Setup (`GATE-03`)**: `suvra-d1-staging` (`03a93673-b1ba-4b0e-8c64-c45e8660e2ac`) is provisioned (empty) and bound in `workers/suvra-api/wrangler.jsonc`. Next: run `guarded-d1-migrate.mjs --target staging --database-id 03a93673-b1ba-4b0e-8c64-c45e8660e2ac --execute-remote` with `OWNER_REMOTE_MIGRATION_APPROVED=true`, initialize via `init-db.ts --env staging`, put Worker staging secrets, validate via `validate-production-release.mjs --target staging --check-deploy-refusal`, and deploy staging `suvra-api-staging`.
- [ ] **4. Staging Zero Trust Access & Admin Console**: Create Cloudflare Access policy (`<= 50` seats) protecting `staging-admin` and `/api/admin/*`; deploy staging `dist-admin/`.
- [ ] **5. Staging Turnstile & Synthetic Intake Test (`GATE-04`)**: Configure staging Turnstile widget & test synthetic enquiry creation -> Admin triage -> DPDP erasure -> delete synthetic test row.
- [ ] **6. Optional R2 Screening Readiness (`GATE-09`)**: If media storage is needed now, provision `external_webhook` scanner + staging R2 buckets; otherwise leave `ENABLE_MEDIA_STORAGE=false`.
- [ ] **7. OCI Tenancy & Remote Staging Backup (`GATE-10`)**: Confirm Always Free home region & eligibility, configure `₹1`/`$1` Billing Budget, create private bucket `suvra-encrypted-backups`, offline Ed25519 signing + AES keystores (public `verify-only` on runner hosts), signed `SignedRemoteProviderUsageEvidence`, and execute the 16-step remote staging backup + isolated restore drill (`--trusted-current-roster`, `--auth-key-file`, `verify-app` + `authorize-reopening`).
- [ ] **8. Legal Policy Counsel Sign-Off (`GATE-05`)**: Finalize `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy` (`LEGAL-POLICY-PUBLICATION-CHECKLIST.md` + `B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`).
- [ ] **9. Production D1, API & Zero Trust Provisioning (`GATE-06`)**: `suvra-d1-production` (`5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`) is provisioned (empty) and bound separately in `workers/suvra-api/wrangler.jsonc`. Next (only after staging migration + backup readiness verification): apply `0000`–`0005` via `guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --execute-remote`, initialize clean baseline via `init-db.ts --env production` (AI `0`, 14 `Custom Pricing`, `0` synthetic/customer/test-admin rows), deploy Access + `suvra-api-prod` (`validate-production-release.mjs --target production --peer-env-file ... --check-deploy-refusal`).
- [ ] **10. Initial Production Website Deploy (`noindex` Pre-Launch)**: Deploy `dist/` to custom domain initially with `ALLOW_INDEXING=false` to verify live TLS, CSP, routes, headers, external Lighthouse, and manual WCAG AT / `@axe-core/cli` contrast & screen-reader checks.
- [ ] **11. Feature Activation Gates (`GATE-07`, `GATE-08`)**: Enable `ENABLE_ENQUIRY_INTAKE` / `ENABLE_PUBLIC_CMS_API` / `ENABLE_PRICING_PUBLICATION` individually only when Owner prerequisites pass.
- [ ] **12. Optional Live AI Activation (`GATE-12`)**: Remain disabled (`FAQ only`) unless Owner & legal counsel explicitly sign off `@cf/meta/llama-3.1-8b-instruct-fp8-fast` Neuron pricing & disclosures (`B10-AI-PRODUCTION-ACTIVATION-GUIDE.md`).
- [ ] **13. Backup Schedule Monitoring (`GATE-11`)**: Enable `BACKUP_REMOTE_ENABLED=true` & scheduled daily backup only after Owner staging acceptance; keep retention pruning off until 14-day history audited.
- [ ] **14. Public Search Indexing (`GATE-13`)**: Confirm GSC sitemap processing on `https://www.suvratech.workers.dev` (external pending), and upon custom domain cutover set `ALLOW_INDEXING=true`, `VITE_ALLOW_INDEXING=true`, `OWNER_INDEXING_APPROVED=true`, custom `SITE_URL`, deploy fresh prerendered `dist/`, verify `index, follow` on canonical origin (`noindex` preserved on unapproved `*.workers.dev`), submit `sitemap.xml` in Google Search Console.
- [ ] **15. Post-Launch Monitoring Verification**: Confirm `/api/ready`, sanitized logs, and Owner daily checks follow `B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md`.
