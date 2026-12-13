# Suvra Technologies — B10 Final Security Acceptance Report

**Phase**: `B10-A / B10-R2` (**Complete Consolidated Local Acceptance Verified Across All 20 Sections & 22 Regression Groups; Stopped Strictly Prior to `B10-B`**)  
**Latest Verified Date**: `2026-12-13` (Prior baselines `e35a0ca6de2556915be30bf5e645aae0f618defc` -> `f079fba3ebbb5b3458565030507304eb136a95fb`)  
**Audit Authority**: B10 Sections 13–21, 26–30, 42–52, 60–65, 75 + B10-R2 Consolidated Sections 1–20 (`docs/B10-POST-IMPLEMENTATION-SECURITY-AUDIT-REPORT.md`)

---

## 1. Executive Security Acceptance Summary (`B10.1` + `B10-R2.1`–`R2.12`)

All targeted `B10.1` and consolidated `B10-R2` (`Sections 1–20`) security corrections across all **22 regression groups** are implemented, verified with unit/integration/browser/E2E regression suites on `2026-12-13`, and locked behind fail-closed runtime and CI checks.

| Section / Stage | Control Domain | Implementation Evidence | Automated Regression Proof (`2026-12-13`) |
|---|---|---|---|
| **Sec 13, 14 / B10-R2.2, R2.4** | Reconciliation Ledger Integrity, Anti-Replay & Active Owner Reauthorization | `tools/backup/src/types.ts`, `reconcile.ts`, `restore.ts`, `state.ts`, `cli.ts` | Rejects unsigned current rosters (`UNAUTHENTICATED_CURRENT_ROSTER_REJECTED`), expired/future/wrong-env ledgers, and anti-replay rollbacks (`reconciliation-anti-replay.json` committed atomically before receipt; crash & `SIGKILL` subprocess replay blocked). Enforces active non-revoked Owner with `explicitRecoveryAuthorized === true`. Verified by `b10SecurityRegression.test.ts`, `b10R2AuthorizationAndCustody.test.ts`, `b10R2AntiReplayAndCrashAccounting.test.ts`, `B09 Scenario 29`. |
| **Sec 15 / B10-R2.3** | Separate Ed25519 Authorization Key Material & Custody | `tools/backup/src/keyManager.ts`, `config.ts`, `reconcile.ts` | Enforces `verify-only` Ed25519 public keystores across 4 isolated purposes (`reconciliation_authorization`, `provider_usage_evidence`, `application_recovery_evidence`, `reopening_authorization`), blocks raw & HKDF key reuse (`KEY_MATERIAL_REUSE_REJECTED`), enforces `0o600`/`0o400`, symlink/hardlink (`nlink === 1`) & `1 MiB` limits, and disables auto-gen in `production`. |
| **Sec 16 / B10-R2.8** | Restore Assurance Preservation & Cutover Gate | `tools/backup/src/restore.ts`, `verify.ts`, `appRecovery.ts`, `status.ts`, `cli.ts` | Enforces 6-state assurance (`unverified` .. `fully_recoverable`). Forensic restores stay capped (`forensic_restored_unreconciled`); `verify` cannot promote forensic runs. Promotion requires 10-check isolated `verify-app` probe digest (`SignedApplicationRecoveryEvidence`) + separate Owner-signed `authorize-reopening`. Verified by `b10R2UsageCostAndAssurance.test.ts` & `B09 Scenarios 18, 27, 30`. |
| **Sec 17 / B10-R2.5, R2.6, R2.7** | Crash-Safe Request Accounting, Usage Evidence & Execution-Time Cost Guards | `tools/backup/src/costPreflight.ts`, `state.ts`, `storageOci.ts`, `d1RemoteExport.ts`, `r2Source.ts`, `orchestrator.ts` | Pre-dispatch separated provider counters (`cloudflare_d1`, `cloudflare_r2`, `oci`, `local_sim`) survive `SIGKILL` & track retries/pagination/UTC rollover without double-counting; Ed25519-signed `SignedRemoteProviderUsageEvidence` (`<=6h` TTL) bound across all 5 CLI commands; execution-time cost guards enforce `10 GB` (`90%` halt) & `25,000` req/mo prior to every attempt & upload (including corrupt dedupe repairs). |
| **Sec 18 / B10-R2.1** | Tracked Env Templates & Secret Hygiene | `scripts/validate-tracked-env-templates.mjs`, `.gitignore`, `.github/workflows/ci.yml` | Validates all `10` `.env*.example` / `.dev.vars*.example` templates (`0` issues), rejects legacy/secret files (`ciEnvTemplateHygiene.test.ts`, `8 pass`), and confirmed cleanly via disposable synthetic Git repo (`git ls-files` pass `0` / secret reject `1`). |
| **Sec 19** | Admin Console Session Race & Stale-401 Isolation | `apps/admin/src/lib/sessionLifecycle.ts`, `apiClient.ts`, `authContext.tsx` | Monotonic `sessionGeneration` aborts stale fetches on role switch/init/logout, ignores stale `401` responses, detects Access HTML redirects, preserves active UI requests on background revalidate, and syncs logouts across tabs (`22` Admin tests pass). |
| **Sec 20 / B10-R2.9, R2.11** | Canonical Paths, Guarded Release Validation & Protected State | `apps/admin/buildPathSafety.ts`, `scripts/validate-production-release.mjs`, `scripts/guarded-deploy.mjs`, `scripts/lib/e2ePersistence.mjs` | Package deploy scripts enforce numeric configs, mode allowlists, Wrangler parity, peer staging isolation & TOCTOU SHA-256 config lock with `0` executor calls on violations (`b10R2ReleaseGuard.test.ts`, `4 pass`). `b10R2ProtectedState.test.ts` proves bit-identical SQLite/R2 fixture invariance and absent `.wrangler/state`. |
| **Sec 21 / B10-R2.12** | Dependency Supply-Chain Security Review | Root `bun audit`, `apps/admin` audit, `workers/suvra-api` audit, `tools/backup` zero-deps | **0** production runtime vulnerabilities across all 4 packages (`Root 0/182`, `Admin 0/109`, `Backup 0`, `Worker 0/4 prod`). Upstream `ws` HIGH CVE resolved via `wrangler@^4.173.1` & `@cloudflare/vitest-plugin@^1.11.3`; only `1` moderate dev-only `esbuild <=0.24.2` advisory remains in Worker dev tooling (`drizzle-kit`/`@cloudflare/vitest-plugin`). |

---

## 2. Public & API Confidentiality, CSP & Indexing Controls

- **Zero Inline Executable Script (`Sec 27`)**: `index.html` theme bootstrap externalized to `/public/theme-init.js`. `public/_headers` enforces strict `script-src 'self' https://challenges.cloudflare.com`.
- **Documented CSS Exception (`Sec 27`)**: `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` explicitly documented; zero inline executable script.
- **Zero Trust & CORS Fail-Closed (`Sec 30, 42–46`)**: `workers/suvra-api/tests/b10-release-security.test.ts` confirms unapproved CORS (`403`), missing/invalid Zero Trust JWT (`401`), unauthorized identity (`403`), Editor on Owner route (`403`), and disabled dev bypass in staging/prod.
- **Admin Build Safety**: `VITE_ENABLE_LOCAL_DEV_AUTH=true NODE_ENV=production bun run --cwd apps/admin build` exits `1`; `dist-admin` (`7` text files) verified clean.
- **Indexing Lock & Approved Public Allowlist (`B10-R2.10` + GSC Fix)**: Default `dist/` and arbitrary `*.workers.dev`/staging previews emit `noindex, nofollow` and `Disallow: /`; only exact `https://www.suvratech.workers.dev` is explicitly allowlisted when built with approved flags (`verify-b10-e2e.mjs` `7/7`, `verify-browser.mjs` `58/58` routes).

---

## 3. Honest Residual Limitations Disclosed

1. Single-host anti-replay & advisory lock scope (`reconciliation-anti-replay.json` + `backup.lock`).
2. Whole-host VM/disk snapshot rollback would restore prior anti-replay state alongside `backup-state.json`.
3. External provider usage occurring outside this tool after `capturedAtUtc` cannot be directly observed locally.
4. Real OCI Always Free & Cloudflare account eligibility depend on external tenancy verification (`alwaysFreeEligibleVerified`).
5. Independent Ed25519 private signing custody relies operationally on offline key isolation (cannot block local disk admin bypasses with raw keys).
6. Actual remote Cloudflare Access edge enforcement runs only after `B10-B` deployment.
7. Headless JSDOM/`axe-core` does not substitute for human contrast, NVDA/VoiceOver, and zoom AT checks in `B10-B`.
8. Upstream dev-only `esbuild <=0.24.2` moderate advisory remains confined to Worker dev dependencies (`0` bundled runtime risk).
9. Container workspace lacks real `.git` metadata (`NO_GIT_METADATA`), though CI hygiene was reproduced cleanly in a disposable synthetic Git repo; remote GitHub Actions awaits Owner push.
10. External legal counsel, domain acquisition, DNS/TLS, D1/R2/Turnstile/OCI provisioning, Workers AI approval, and Google Search Console sitemap processing/indexing remain outside local execution.
