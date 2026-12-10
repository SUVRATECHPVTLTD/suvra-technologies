# Suvra Technologies — B10 Owner Execution Checklist

**Authorized By**: `Ravi Ranjan` (Founder & CEO, Suvra Technologies)  
**Starting Point**: After verifying `B10-A` completion report and reviewing repository diff.

---

## Step 0: Owner GitHub Cleanup & Synchronization (`GATE-01`)

1. Inspect `git status` and diff carefully on Owner's local clone.
2. Notice `.gitignore` now excludes `dist/`, `dist-admin/`, `.backup-state/`, keystores, and secret env files. If `dist-admin/` was previously tracked in an older commit on Owner's Git clone, run **once** cleanly:
   ```bash
   git rm -r --cached dist-admin
   ```
3. Run verification checks (`bun run lint`, `bun run build`, `node scripts/validate-production-release.mjs --target local`), commit with recommended message:
   ```text
   feat(production): finalize security gates, deployment readiness and launch preparation
   ```
4. Push manually only after Owner review and confirm GitHub Actions (`verify-frontend`, `verify-admin`, `verify-backend`, `verify-backups`) all pass green.

## Step 1–15: Staged B10-B Remote Activation Sequence (Execute Only With Explicit Approval Per Step)

- [ ] **1. Legal Entity & Official Domain Selection (`GATE-02`)**: Confirm entity details and register official custom domain; configure Cloudflare DNS (`B10-DOMAIN-DNS-TLS-GUIDE.md`) + DNSSEC + Strict TLS (`Full (Strict)`).
- [ ] **2. Account Free-Tier Verification**: Check Cloudflare Workers/D1/Access limits and account payment status before enabling R2 (`GATE-09`) or Zero Trust Access.
- [ ] **3. Staging D1 & Worker Setup (`GATE-03`)**: Provision `suvra-d1-staging`, apply migrations `0000`–`0005`, put Worker staging secrets, validate config via `validate-production-release.mjs --target staging --check-deploy-refusal`, deploy staging `suvra-api`.
- [ ] **4. Staging Zero Trust Access & Admin Console**: Create Cloudflare Access policy (`<= 50` seats) protecting `staging-admin` and `/api/admin/*`; deploy staging `dist-admin/`.
- [ ] **5. Staging Turnstile & Synthetic Intake Test (`GATE-04`)**: Configure staging Turnstile widget & test synthetic enquiry creation -> Admin triage -> DPDP erasure -> delete synthetic test row.
- [ ] **6. Optional R2 Screening Readiness (`GATE-09`)**: If media storage is needed now, provision `external_webhook` scanner + staging R2 buckets; otherwise leave `ENABLE_MEDIA_STORAGE=false`.
- [ ] **7. OCI Tenancy & Remote Staging Backup (`GATE-10`)**: Confirm Always Free home region, configure `₹1`/`$1` Billing Budget, create private bucket `suvra-encrypted-backups`, separate AES + signing keystores, and execute the 16-step remote staging backup + isolated restore drill (`B10-OCI-BACKUP-ACTIVATION-GUIDE.md`).
- [ ] **8. Legal Policy Counsel Sign-Off (`GATE-05`)**: Finalize `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy` (`LEGAL-POLICY-PUBLICATION-CHECKLIST.md` + `B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`).
- [ ] **9. Production D1, API & Zero Trust Provisioning (`GATE-06`)**: Provision separate `suvra-d1-production`, apply `0000`–`0005`, seed clean baseline (AI `0`, 14 `Custom Pricing`), deploy Access + production Worker (`validate-production-release.mjs --target production --peer-env-file ... --check-deploy-refusal`).
- [ ] **10. Initial Production Website Deploy (`noindex` Pre-Launch)**: Deploy `dist/` to custom domain initially with `ALLOW_INDEXING=false` to verify live TLS, CSP, routes, headers, external Lighthouse, and `@axe-core/cli`.
- [ ] **11. Feature Activation Gates (`GATE-07`, `GATE-08`)**: Enable `ENABLE_ENQUIRY_INTAKE` / `ENABLE_PUBLIC_CMS_API` / `ENABLE_PRICING_PUBLICATION` individually only when Owner prerequisites pass.
- [ ] **12. Optional Live AI Activation (`GATE-12`)**: Remain disabled (`FAQ only`) unless Owner & legal counsel explicitly sign off `@cf/meta/llama-3.1-8b-instruct-fp8-fast` Neuron pricing & disclosures (`B10-AI-PRODUCTION-ACTIVATION-GUIDE.md`).
- [ ] **13. Backup Schedule Monitoring (`GATE-11`)**: Enable `BACKUP_REMOTE_ENABLED=true` & scheduled daily backup only after Owner staging acceptance; keep retention pruning off until 14-day history audited.
- [ ] **14. Public Search Indexing (`GATE-13`)**: Set `ALLOW_INDEXING=true`, `VITE_ALLOW_INDEXING=true`, `OWNER_INDEXING_APPROVED=true`, custom `SITE_URL`, deploy fresh prerendered `dist/`, verify `index, follow` on canonical origin (`noindex` preserved on `*.workers.dev`), submit `sitemap.xml` in Google Search Console.
- [ ] **15. Post-Launch Monitoring Verification**: Confirm `/api/ready`, sanitized logs, and Owner daily checks follow `B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md`.
