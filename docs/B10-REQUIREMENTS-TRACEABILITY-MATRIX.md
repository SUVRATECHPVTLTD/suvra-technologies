# Suvra Technologies — B10 Requirements Traceability Matrix (Sections 1–80)

**Specification**: `docs/B10-IMPLEMENTATION-REQUIREMENTS.md` (`B10-R1`, Sections 1–80)  
**Current Execution State**: `B10-A Complete (Local Engineering)` · `B10-B (Remote Activation) Awaiting Owner Approval`

| Sec | Title | Stage | B10-A Local Status | Remote Gate / Doc / Code Reference | Verification Evidence |
|---|---|---|---|---|---|
| 1 | Primary Objectives | B10.10 | Complete | `docs/B10-FINAL-RELEASE-READINESS-REPORT.md` | `validate-production-release.mjs` |
| 2 | Core Security & Financial Mandate | B10.1 | Complete | Zero-cost-first enforced across `wrangler.jsonc`, `tools/backup`, `B10-FREE-TIER-VERIFICATION-REPORT.md` | `validate:release` |
| 3 | Authority & Approval Gate Structure | B10.10 | Complete | `docs/B10-OWNER-APPROVAL-REGISTER.md`, `OWNER_REMOTE_ACTIVATION_APPROVED` | Deploy refusal test |
| 4 | Official Company & Brand Baseline | All | Preserved | `src/config/site.ts`, `Suvra-Technologies-Brand-Assets/` immutable | `adminConsole.test.ts`, CI greps |
| 5 | Preservation of Existing Baseline | All | Preserved | B01–B09-R2 intact; B04–B09 E2E re-executed | All E2E & unit tests |
| 6 | Mandatory Persistence & Checkpoint | All | Complete | `docs/B10-IMPLEMENTATION-REQUIREMENTS.md`, `docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md` | Verified 80/80 sections |
| 7 | B10 Architecture Decomposition | All | Complete | `docs/B10-PRODUCTION-ARCHITECTURE.md` | Architecture & CI |
| 8 | Two-Phase Execution Model (B10-A / B10-B) | All | Complete | Strictly stopped at B10-A boundary | Section 79 stop audit |
| 9 | Production Hostname Architecture | B10.2 | Prepared | `docs/B10-PRODUCTION-ARCHITECTURE.md`, `docs/B10-DOMAIN-DNS-TLS-GUIDE.md` | Zero unpurchased domain hardcoding |
| 10 | Non-Interactive Environment Safety | All | Complete | Sanitized `.env.*.example`, `.dev.vars.*.example`, `wrangler.jsonc` | `validate:release` |
| 11 | B10 Workstream Inventory | All | Complete | Checkpoint Stages `B10.1`–`B10.10` | `B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md` |
| 12 | Baseline Readiness Thresholds | B10.10 | Complete | `docs/B10-FINAL-RELEASE-READINESS-REPORT.md` | `verify-b10-e2e.mjs` |
| 13 | B09 Reconciliation Ledger Hardening | B10.1 / R2.4 | Complete | `tools/backup/src/state.ts`, `tools/backup/src/restore.ts`, `tools/backup/src/types.ts` | `b10SecurityRegression.test.ts`, `b10R2AntiReplayAndCrashAccounting.test.ts` |
| 14 | Active Owner Reauthorization Verification | B10.1 / R2.2 | Complete | `tools/backup/src/reconcile.ts`, `tools/backup/src/restore.ts` | `b10R2AuthorizationAndCustody.test.ts`, B09 Scenario 29 |
| 15 | Separate Authorization Signing Authority | B10.1 / R2.3 | Complete | `tools/backup/src/keyManager.ts`, `tools/backup/src/reconcile.ts` | `b10R2AuthorizationAndCustody.test.ts` |
| 16 | Restore Assurance Level Protection | B10.1 / R2.8 | Complete | `tools/backup/src/appRecovery.ts`, `restore.ts`, `verify.ts` | `b10R2UsageCostAndAssurance.test.ts`, B09 Scenarios 27, 30 |
| 17 | Remote Budget & Capacity Authorization | B10.1 / R2.5–7 | Complete | `tools/backup/src/costPreflight.ts`, `state.ts`, `storageOci.ts`, `orchestrator.ts` | `b10R2AntiReplayAndCrashAccounting.test.ts`, `b10R2UsageCostAndAssurance.test.ts` |
| 18 | Repository Artifact Tracking Hygiene | B10.1 / R2.1 | Complete | `.gitignore`, `.github/workflows/ci.yml`, `scripts/validate-tracked-env-templates.mjs` | `ciEnvTemplateHygiene.test.ts`, `B10-OWNER-EXECUTION-CHECKLIST.md` |
| 19 | Admin Session Race & Stale-401 Isolation | B10.1 | Complete | `apps/admin/src/lib/sessionLifecycle.ts`, `apiClient.ts`, `authContext.tsx` | `sessionAndValidators.test.ts`, B08 E2E |
| 20 | Filesystem & Canonical Output Path Safety | B10.1 / R2.9 | Complete | `apps/admin/buildPathSafety.ts`, `scripts/guarded-deploy.mjs`, `scripts/lib/e2ePersistence.mjs` | `b10R2ReleaseGuard.test.ts`, `b10R2ProtectedState.test.ts` |
| 21 | Dependency Supply-Chain Security Review | B10.1 / R2.12 | Complete | Root/Admin/Worker `bun audit --prod`, `tools/backup` zero-deps | `B10-FINAL-SECURITY-ACCEPTANCE-REPORT.md` |
| 22 | Production Release State Model | B10.10 | Complete | `scripts/validate-production-release.mjs` (`PRODUCTION_RELEASE_STATES`) | `b10ReleaseAndSeo.test.ts` |
| 23 | Official Domain Selection & Ownership | B10.2 | Prepared / Awaiting Owner | `docs/B10-DOMAIN-DNS-TLS-GUIDE.md`, `docs/B10-OWNER-APPROVAL-REGISTER.md` | No domain purchased in B10-A |
| 24 | Cloudflare DNS Architecture | B10.2 | Prepared / Awaiting Owner | `docs/B10-DOMAIN-DNS-TLS-GUIDE.md` | DNS unmodified in B10-A |
| 25 | TLS, HSTS & Origin Protection | B10.2 | Prepared / Awaiting Owner | `docs/B10-DOMAIN-DNS-TLS-GUIDE.md`, `public/_headers` | CSP/HSTS docs |
| 26 | Security Headers Architecture | B10.9 | Complete | `public/_headers`, `apps/admin/public/_headers` | `b10ReleaseAndSeo.test.ts`, `verify-b08-e2e.mjs` |
| 27 | Content Security Policy Hardening | B10.9 | Complete | `public/theme-init.js`, `index.html`, `public/_headers` | `b10ReleaseAndSeo.test.ts` |
| 28 | Canonical Hostname & Preview Exclusion | B10.9 | Complete | `src/components/ui/SeoHead.tsx`, `vite.config.ts` | `b10ReleaseAndSeo.test.ts`, `verify-browser.mjs` |
| 29 | Sanitized Environment Templates | B10.3 | Complete | `.env.{staging,production}.example`, `apps/admin/.env.*.example`, `workers/suvra-api/.dev.vars.*.example` | `validate:release`, `verify-b10-e2e.mjs` |
| 30 | Automated Pre-Deploy Release Validator | B10.1 | Complete | `scripts/validate-production-release.mjs` (14 checks + deploy refusal) | `b10ReleaseAndSeo.test.ts` |
| 31 | Cloudflare D1 Environment Isolation | B10.3 | Prepared / Awaiting Owner | `docs/B10-D1-PROVISIONING-AND-MIGRATION-GUIDE.md`, `workers/suvra-api/wrangler.jsonc` | Sentinel preserved |
| 32 | D1 Migration & Schema Readiness | B10.3 | Complete | `workers/suvra-api/migrations/0000`–`0005` (22 tables) | CI & B09 E2E isolated D1 migrations |
| 33 | Baseline Production Seed & Non-Leak | B10.3 | Complete | `workers/suvra-api/scripts/seed-local.ts` + clean prod baseline guide | `B10-D1-PROVISIONING-AND-MIGRATION-GUIDE.md` |
| 34 | Worker Secret Management Architecture | B10.3 | Prepared / Awaiting Owner | `docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md`, `.dev.vars.*.example` | CI grep zero secret literals |
| 35 | Worker Readiness & Dependency Probing | B10.3 | Complete | `workers/suvra-api/src/routes/ready.ts` | `b10-release-security.test.ts` |
| 36 | Worker Version Consistency | B10.3 | Complete | `0.10.0-b10` synchronized across `env.ts`, `wrangler.jsonc`, `.dev.vars.example`, `api.test.ts`, `worker-configuration.d.ts` | `cf-typegen`, `typecheck`, `vitest` |
| 37 | Staging API Smoke Verification Plan | B10.3 | Prepared / Awaiting Owner | `docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md` | Dry-runs green |
| 38 | D1 Free-Tier Limits & Guardrails | B10.3 | Complete | `docs/B10-FREE-TIER-VERIFICATION-REPORT.md` | Query pagination & ceilings |
| 39 | R2 Provisioning & Environment Separation | B10.4 | Prepared / Awaiting Owner | `docs/B10-R2-SCREENING-AND-ACTIVATION-GUIDE.md`, `wrangler.jsonc` | Disabled by default |
| 40 | Malware Screening & Quarantine Readiness | B10.4 | Prepared / Awaiting Owner | `MEDIA_SCREENING_MODE=fail_closed_unconfigured` enforced in staging/prod | `b10-release-security.test.ts` |
| 41 | Media Delivery & Signed Vault Controls | B10.4 | Complete | `workers/suvra-api/src/routes/{adminMedia,publicMedia}.ts` | `b06-*.test.ts`, `verify-b06-e2e.mjs` |
| 42 | Isolated Admin Hosting Architecture | B10.5 | Complete | `apps/admin` -> `dist-admin/` separate asset build | `verify-b08-e2e.mjs` |
| 43 | Cloudflare Zero Trust Access Policy | B10.5 | Prepared / Awaiting Owner | `docs/B10-ZERO-TRUST-ADMIN-DEPLOYMENT-GUIDE.md` | Policy & seat limit `<=50` |
| 44 | Admin JWT Verification & RBAC Enforcement | B10.5 | Complete | `workers/suvra-api/src/middleware/{zeroTrustAuth,rbac}.ts` | `b10-release-security.test.ts` |
| 45 | Production Dev-Bypass & Build Prevention | B10.5 | Complete | `apps/admin/vite.config.ts`, `buildPathSafety.ts`, `workers/suvra-api/src/config/env.ts` | Negative build test (`exit 1`) |
| 46 | Admin CORS & CSRF Isolation | B10.5 | Complete | `ADMIN_ALLOWED_ORIGINS` separated from `ALLOWED_ORIGINS`; `Sec-Fetch-Site` check | `b10-release-security.test.ts` |
| 47 | Turnstile Site & Secret Preparation | B10.6 | Prepared / Awaiting Owner | `docs/B10-TURNSTILE-AND-ENQUIRY-ACTIVATION-GUIDE.md` | Bypass forbidden in prod |
| 48 | Server-Side Enquiry Security & Rate Limit | B10.6 | Complete | `workers/suvra-api/src/routes/enquiries.ts` | `verify-b04-e2e.mjs` |
| 49 | Notification & Webhook Activation Gate | B10.6 | Prepared / Awaiting Owner | `docs/B10-TURNSTILE-AND-ENQUIRY-ACTIVATION-GUIDE.md` | Outbox fail-safe |
| 50 | Enquiry Retention & DPDP Erasure Readiness | B10.6 | Complete | `workers/suvra-api/src/routes/adminEnquiries.ts`, `tools/backup/src/reconcile.ts` | B04 & B09 E2E |
| 51 | CMS Public API Staged Activation | B10.6 | Prepared / Awaiting Owner | `ENABLE_PUBLIC_CMS_API=false`, `VITE_ENABLE_CMS_API=false` | `verify-b05-e2e.mjs` |
| 52 | INR Pricing Publication Gate | B10.6 | Complete | `ENABLE_PRICING_PUBLICATION=false`, exclusive INR formatting | `adminConsole.test.ts`, `verify-b05-e2e.mjs` |
| 53 | OCI Tenancy & Always Free Verification | B10.7 | Prepared / Awaiting Owner | `docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md` | Home region & billing alert plan |
| 54 | OCI Customer Secret Key & Bucket Security | B10.7 | Prepared / Awaiting Owner | `docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md` | Separate creds & no public access |
| 55 | Master Encryption & Signing Key Custody | B10.7 | Complete | `tools/backup` separate keystore + signing authority custody | `B10-OCI-BACKUP-ACTIVATION-GUIDE.md` |
| 56 | First Authorized Remote Backup Plan | B10.7 | Prepared / Awaiting Owner | `docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md` (16-step sequence) | B09 HTTP simulation |
| 57 | Production Disaster Recovery Authorization | B10.7 | Complete | `docs/DISASTER-RECOVERY-RUNBOOK.md`, `tools/backup/src/restore.ts` | `b10SecurityRegression.test.ts` |
| 58 | Backup Monitoring & Retention Activation | B10.7 | Prepared / Awaiting Owner | `BACKUP_SCHEDULE_ENABLED=false`, `BACKUP_RETENTION_ENABLED=false` | `validate:release` |
| 59 | Workers AI Model & Cost Verification | B10.8 | Prepared / Awaiting Owner | `docs/B10-AI-PRODUCTION-ACTIVATION-GUIDE.md` (`@cf/meta/llama-3.1-8b-instruct-fp8-fast`) | Model limits documented |
| 60 | AI Hard Budget & Circuit-Breaker Acceptance | B10.8 | Complete | `500` reqs/day, `8000` Neurons/day (`chat.ts`, `validate-production-release.mjs`) | `b07-*.test.ts` |
| 61 | AI Privacy & Commercial Accuracy | B10.8 | Complete | Grounded assistant + FAQ offline fallback + zero localStorage transcripts | `assistantHardening.test.ts`, B07 E2E |
| 62 | AI Staged Activation Procedure | B10.8 | Prepared / Awaiting Owner | All AI flags `false`/`disabled`/`0`; 10-step rollout in `B10-AI-PRODUCTION-ACTIVATION-GUIDE.md` | `validate:release` |
| 63 | Legal & Commercial Owner Approval | B10.9 | Prepared / Awaiting Owner | `docs/B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`, `docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md` | Zero invented CIN/GSTIN/dates |
| 64 | Privacy & Incident Response Compliance | B10.9 | Complete | `docs/B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`, `docs/B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md` | DPDP/CERT-In scope split |
| 65 | Cookie, Analytics & Consent Boundary | B10.9 | Complete | Only `suvra-theme` (`suvra-admin-theme` in Admin); 0 trackers/pixels | `verify-browser.mjs`, `verify-b08-e2e.mjs` |
| 66 | Production SEO Architecture | B10.9 | Complete | `src/config/seoRoutes.ts`, `src/config/prerenderCatalog.ts`, `SeoHead.tsx` | 53 indexable + 4 noindex routes |
| 67 | Static Prerendering & Crawler Access | B10.9 | Complete | `vite.config.ts` build-time prerendering (57 route HTMLs + `404.html`) | `b10ReleaseAndSeo.test.ts`, `verify-browser.mjs` |
| 68 | Robots, Sitemap & Hostname Indexing | B10.9 | Complete | Preview hosts strictly `noindex, nofollow` & no canonical; `sitemap.xml` = 53 | `b10ReleaseAndSeo.test.ts` |
| 69 | HTTP Status & URL Normalization | B10.9 | Complete | Prerendered 200 on 57 routes, normalized trailing slash, zero `_redirects`, documented optional future 404 Worker edge handler | `verify-browser.mjs`, `verify-b10-e2e.mjs` |
| 70 | Website Performance & Free-Tier Efficiency | B10.9 | Complete | `docs/B10-ACCESSIBILITY-AND-PERFORMANCE-REPORT.md` (local lab metrics, no fabricated Lighthouse scores) | `verify-browser.mjs` (`routeMetrics9`) |
| 71 | Accessibility Acceptance (`WCAG 2.2 AA`) | B10.9 / R2.11 | Complete (Automated `13` targets `0` violations) / AT Manual Notes | `docs/B10-ACCESSIBILITY-AND-PERFORMANCE-REPORT.md`, `scripts/verify-b10r2-accessibility.ts` | `b10R2Accessibility.test.ts` (`0` violations) |
| 72 | Operational Monitoring & Alerting | B10.10 | Prepared | `docs/B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md` | Sanitized logs, `₹0` baseline |
| 73 | Staging & Production Approval Sequence | B10.10 | Complete | 15-step ordered activation matrix across `B10-OWNER-APPROVAL-REGISTER.md` & runbooks | `validate:release` |
| 74 | Rollback & Emergency Disable Procedures | B10.10 | Complete | `docs/B10-ROLLBACK-RUNBOOK.md` covering all 12 rollback targets | Local kill-switch & flag checks |
| 75 | B10 Automated Testing & Regression | B10.1/10 | Complete | `tools/backup/tests/*.test.ts` (`31`), `workers/suvra-api/tests/*.test.ts` (`98`), `src/__tests__` (`26`), `apps/admin/src/__tests__` (`22`) | 100% executed & passed (`2026-12-13`) |
| 76 | Complete Cross-Phase Verification | B10.10 | Complete | All B04–B10 E2Es (`B09` `34/34`, `B10` `7/7`), `verify-browser.mjs` (`58/58`), audits, dry-runs, synthetic Git CI check | `docs/B10-TEST-EXECUTION-REPORT.md` |
| 77 | Required B10 Documentation | B10.10 | Complete | All `24` Section 77 docs + `14` Section 17 B10-R2 docs + `5` Backup/DR guides complete | Excluded from `dist/` and `dist-admin/` |
| 78 | B10-A / B10-R2 Completion Report | B10.10 | Complete (20/20) | 32-point consolidated B10-R2 report delivered to Owner (`READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION — B10-R2 COMPLETE`) | Verified `2026-12-13` |
| 79 | Strict Stop Conditions | All | Enforced | Zero remote mutations, domain purchases, migrations, AI inference, or auto-push | `validate:release` & Sentinel |
| 80 | Spec Consolidation & Execution Flow | All | Complete | 80/80 sections (`B10-IMPLEMENTATION-REQUIREMENTS.md`) + 20/20 B10-R2 sections (`B10-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`) | Verified continuous checkpoint |

---

## B10-R2 Section 15 — 22 Targeted Security Regression Groups Traceability (`2026-12-13`)

| # | Required Group | Stage(s) | Source Modules Enforcing Control | Verified Regression Proof (`2026-12-13`) |
|---|---|---|---|---|
| **1** | Valid environment template allowlisting | B10-R2.1 | `scripts/validate-tracked-env-templates.mjs`, `.github/workflows/ci.yml` | `src/__tests__/ciEnvTemplateHygiene.test.ts` (`8 pass`), `validate-tracked-env-templates.mjs --json`, synthetic Git repo pass (`exit 0`, `13` paths) |
| **2** | Real secret-file rejection | B10-R2.1 | `scripts/validate-tracked-env-templates.mjs`, `.gitignore` | `ciEnvTemplateHygiene.test.ts` (`8 pass`) + synthetic Git repo force-add reject (`exit 1` for `.dev.vars`, `.dev.vars.production`, `.dev.vars.custom.example`, `dist/`, `reconciliation-anti-replay.json`) |
| **3** | Mandatory current Owner evidence | B10-R2.2 | `tools/backup/src/{reconcile,restore,cli,types}.ts` | `tools/backup/tests/b10R2AuthorizationAndCustody.test.ts` (Scenarios 1–10 + CLI `--trusted-current-roster`), `verify-b09-e2e.mjs` (Scenario 29) |
| **4** | Untrusted roster rejection | B10-R2.2 | `tools/backup/src/{reconcile,restore,cli}.ts` | `b10R2AuthorizationAndCustody.test.ts` (`UNAUTHENTICATED_CURRENT_ROSTER_REJECTED`, `ROSTER_TAMPER_DETECTED`, CLI unsigned roster failure) |
| **5** | Revoked or inactive Owner rejection | B10-R2.2 | `tools/backup/src/{reconcile,restore}.ts` | `b10R2AuthorizationAndCustody.test.ts` (`OWNER_REVOKED_OR_INACTIVE_IN_CURRENT_ROSTER`, `HISTORICAL_ROLE_MISMATCH`, `EXPLICIT_RECOVERY_AUTHORIZATION_REQUIRED`), `b10SecurityRegression.test.ts` |
| **6** | Independent authorization key material | B10-R2.3 | `tools/backup/src/keyManager.ts`, `config.ts`, `reconcile.ts` | `b10R2AuthorizationAndCustody.test.ts` (`KEY_MATERIAL_REUSE_REJECTED`, Ed25519 `verify-only` keystore without private key, `0o644`/hardlink/symlink/prod autogen bans) |
| **7** | Durable reconciliation ledger consumption | B10-R2.4 | `tools/backup/src/{state,restore}.ts` | `b10R2AntiReplayAndCrashAccounting.test.ts` (pre-receipt simulated crash & `SIGKILL` subprocess block replay, concurrent lock rejection, reset/corrupt/rollback detection) |
| **8** | Crash-safe request accounting | B10-R2.5 | `tools/backup/src/{state,storageOci,d1RemoteExport,r2Source,orchestrator,verify,restore,retention}.ts` | `b10R2AntiReplayAndCrashAccounting.test.ts` (mid-upload `SIGKILL` survival, separated `cloudflare_d1`/`cloudflare_r2`/`oci` counters, retries/verify/restore/retention + UTC rollover) |
| **9** | CLI provider evidence integration | B10-R2.6 | `tools/backup/src/{cli,costPreflight}.ts` | `tools/backup/tests/b10R2UsageCostAndAssurance.test.ts` (`B10-R2.6` Scenario 16 across `preflight`, `backup`, `verify`, `restore`, `prune`) |
| **10** | Invalid or expired provider evidence | B10-R2.6 | `tools/backup/src/{costPreflight,keyManager}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`B10-R2.6` missing/unsigned/tampered/wrong-purpose/expired/future/`>6h`/invalid-number/unverified/unapproved rejections) |
| **11** | Account and destination binding | B10-R2.6 | `tools/backup/src/costPreflight.ts` | `b10R2UsageCostAndAssurance.test.ts` (`PROVIDER_EVIDENCE_MISMATCH`, `ACCOUNT_IDENTITY_MISMATCH`, `REGION_IDENTITY_MISMATCH`, `NAMESPACE_IDENTITY_MISMATCH`, `DESTINATION_IDENTITY_MISMATCH`) |
| **12** | Per-attempt network budget enforcement | B10-R2.7 | `tools/backup/src/{costPreflight,state,orchestrator,verify,restore,retention}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`B10-R2.7` Part A & B pre-dispatch halt with `0` over-budget HTTP calls & mid-run expiration abort) |
| **13** | Retry and pagination budget exhaustion | B10-R2.7 | `tools/backup/src/{storageOci,r2Source,costPreflight}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`B10-R2.7` Part A 5 OCI 503 retries -> 6th pre-dispatch halt + `skipped_budget`; Part D R2 page 3 halted pre-fetch) |
| **14** | Actual encrypted upload byte ceilings | B10-R2.7 | `tools/backup/src/{orchestrator,costPreflight,state}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`B10-R2.7` Part C oversized ciphertext blocked pre-vault commit + Part E corrupt dedupe repair `STORAGE_BUDGET_CEILING_EXCEEDED`) |
| **15** | Forensic restore assurance | B10-R2.8 | `tools/backup/src/{restore,verify,status}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`B10-R2.8`), `b10SecurityRegression.test.ts` (`Sec 16`), `verify-b09-e2e.mjs` (`Scenarios 18, 27`) |
| **16** | Missing application recovery evidence | B10-R2.8 | `tools/backup/src/{appRecovery,restore,cli}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`REOPENING_BLOCKED_WITHOUT_APP_RECOVERY`, tampered/wrong-purpose/mismatched/expired/failed probe rejections), `verify-b09-e2e.mjs` (`Scenario 30`) |
| **17** | Independent production reopening approval | B10-R2.8 | `tools/backup/src/{appRecovery,restore,cli}.ts` | `b10R2UsageCostAndAssurance.test.ts` (`verifyReopeningAuthorization`, `authorizeProductionReopening`), `b10SecurityRegression.test.ts` |
| **18** | Mandatory deployment validation | B10-R2.9 | `scripts/{validate-production-release,guarded-deploy}.mjs`, `package.json` | `src/__tests__/b10R2ReleaseGuard.test.ts` (Tests 2–4: `0` executor invocations across D1/peer/wrangler/approval/TOCTOU swaps) |
| **19** | Invalid numeric configuration rejection | B10-R2.7/9 | `scripts/validate-production-release.mjs`, `tools/backup/src/{config,costPreflight}.ts` | `src/__tests__/b10R2ReleaseGuard.test.ts` (Test 1: `NaN`, `Infinity`, negative, float, empty numeric limits), `b10R2UsageCostAndAssurance.test.ts` (`INVALID_COST_ESTIMATE`) |
| **20** | Real HTTP 404 and preview indexing checks | B10-R2.10 | `wrangler.jsonc`, `vite.config.ts`, `src/config/{site,seoRoutes,prerenderCatalog}.ts`, `SeoHead.tsx` | `src/__tests__/b10ReleaseAndSeo.test.ts` (`8 pass`), `verify-b10-e2e.mjs` (`7/7`), `verify-browser.mjs` (`58/58` routes, `53` sitemap URLs) |
| **21** | Populated protected-state preservation | B10-R2.11 | `scripts/lib/e2ePersistence.mjs`, `tools/backup/src/pathSafety.ts` | `src/__tests__/b10R2ProtectedState.test.ts` (`1 pass` bit-identical SQLite/R2 invariant), `verify-b09-e2e.mjs` (`Scenario 28`), `test ! -e workers/suvra-api/.wrangler/state` |
| **22** | Existing functionality and confidentiality regression | All (`B01–R2.12`) | `src/`, `apps/admin/`, `workers/suvra-api/`, `tools/backup/` | Worker (`98/98`), Admin (`22/22` + negative dev-auth `exit 1`), Root (`26/26` + `13`-target `axe-core` `0` violations), Backup (`31/31`), `B04–B10` E2Es, bundle scans (`77` + `7` clean), audits (`0` prod) |

