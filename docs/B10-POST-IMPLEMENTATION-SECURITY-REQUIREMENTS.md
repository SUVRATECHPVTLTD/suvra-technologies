# SUVRA TECHNOLOGIES — B10-R2 FINAL INDEPENDENT SECURITY AUDIT CORRECTION

## CONSOLIDATED SPECIFICATION — SECTIONS 1–20 (`B10-R2 Consolidated Edition`)

**Phase:** B10-A Final Release Security Correction  
**Date:** 11–13 December 2026  
**Policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL  
**Execution scope:** Targeted source corrections, regression tests, CI repair, documentation, and release acceptance.  
**Consolidated Sources:** `docs/B10-POST-IMPLEMENTATION-SECURITY-PART-01.md` (Sections 1–7), `docs/B10-POST-IMPLEMENTATION-SECURITY-PART-02.md` (Sections 8–14), `docs/B10-POST-IMPLEMENTATION-SECURITY-PART-03.md` (Sections 15–20).

---

## 1. VERIFIED GITHUB BASELINE

Official repository:

https://github.com/SUVRATECHPVTLTD/suvra-technologies

Latest independently synchronized B10-A commit:

`f079fba3ebbb5b3458565030507304eb136a95fb`

Commit message:

`feat(production): finalize security gates, deployment readiness and launch preparation`

Independently inspected CI run:

https://github.com/SUVRATECHPVTLTD/suvra-technologies/actions/runs/48555382651

Actual independently verified CI results:

- Backup tooling and security E2E: PASSED.
- Public frontend and confidentiality: PASSED.
- Enterprise Admin Console: PASSED.
- Worker security and tests: FAILED.

Failed step:

`Verify no secret .dev.vars files are tracked`

The repository tree contains zero tracked `dist/` or `dist-admin/` generated build artifacts.

All 24 required B10 documentation files and three original B10 specification part files are present in GitHub.

Do not restart B10-A. Preserve all existing valid B10 implementation changes. `B10-R2` refers to the second B10 security correction revision (distinct from Cloudflare R2 object storage and `docs/B10-R2-SCREENING-AND-ACTIVATION-GUIDE.md`).

---

## 2. MANDATORY REQUIREMENTS AND CHECKPOINT PERSISTENCE

Consolidate the complete 20-section specification into:

`docs/B10-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`

Maintain and update:

`docs/B10-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md`

Preserve and read:

- `docs/B10-IMPLEMENTATION-REQUIREMENTS.md`
- `docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md`
- `docs/B10-FINAL-SECURITY-ACCEPTANCE-REPORT.md`
- `docs/B10-FINAL-RELEASE-READINESS-REPORT.md`
- `docs/B10-REQUIREMENTS-TRACEABILITY-MATRIX.md`
- `docs/B09-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`

Required correction stages (`12`):

- `B10-R2.1` — CI environment template correction.
- `B10-R2.2` — Mandatory current Owner authorization.
- `B10-R2.3` — Authorization key material and custody.
- `B10-R2.4` — Durable replay and anti-rollback protection.
- `B10-R2.5` — Crash-safe provider request accounting.
- `B10-R2.6` — Authenticated provider usage evidence.
- `B10-R2.7` — Execution-time remote cost enforcement.
- `B10-R2.8` — Accurate restore assurance and cutover authorization.
- `B10-R2.9` — Enforced production release validation.
- `B10-R2.10` — HTTP status, SEO and preview acceptance.
- `B10-R2.11` — Accessibility and protected development state.
- `B10-R2.12` — Dependencies and secret hygiene.

Persist checkpoints continuously, recording actual source changes, tests, remaining blockers, and exact next executable task without depending on conversation memory.

---

## 3. B10-R2.1 — FIX CI ENVIRONMENT TEMPLATE FALSE POSITIVE

Inspect `.github/workflows/ci.yml`. Replace the legacy grep:

```bash
git ls-files | grep -E '(^|/)\.dev\.vars($|\.)' | grep -v '\.dev\.vars\.example$'
```

which falsely rejected `workers/suvra-api/.dev.vars.staging.example` and `workers/suvra-api/.dev.vars.production.example`.

Correct using an explicit approved-template allowlist while continuing to reject real secret files (`.dev.vars`, `.dev.vars.local`, `.dev.vars.staging`, `.dev.vars.production`, unapproved variants, nested files), never broadly excluding `*.example`, validating template contents (placeholders only, disabled activation flags, intentionally public metadata only), adding positive/negative regression fixtures, reviewing `.env` template checks/hygiene rules, and preserving zero tracked `dist/` and `dist-admin/` artifacts.

---

## 4. B10-R2.2 — MANDATORY CURRENT OWNER AUTHORIZATION

Inspect `tools/backup/src/{reconcile,restore,cli,types}.ts`. Eliminate the optional `trustedCurrentAdminRoster` fallback (`canRemainActiveOwner=true` from historical identity + ledger alone) and ensure CLI wires and validates current authorization evidence.

Production reauthorization requires independently trusted, current, authenticated authorization evidence establishing: exact administrator ID, verified identity email, current Owner role, active status, non-revoked status, approved target environment, explicit recovery authorization, bounded validity period, and trusted current roster revision / freshness. Reject unsigned JSON rosters and historical-only state; preserve ordinary isolated forensic restoration without enabling admin access. Test all 10 required authorization scenarios (missing roster, unauthenticated roster, expired roster, editor-only, revoked Owner, inactive Owner, historical role mismatch, wrong email, wrong environment, valid explicitly approved active Owner).

---

## 5. B10-R2.3 — AUTHORIZATION KEY MATERIAL AND CUSTODY

Inspect `tools/backup/src/{keyManager,crypto,config,reconcile}.ts`. Enforce independent cryptographic key custody beyond distinct filenames: separate authorization key material, rejection of reused backup encryption master keys and manifest authentication keys (including HKDF-derived keys), separate authorization trust purposes, environment-specific trust, key rotation/revocation, secure file permissions, hard-link (`nlink === 1`) and symlink protection, bounded keystore reads, zero accidental disclosure, verification-only asymmetric primitives (`Ed25519`), no auto-generated production keys, synthetic test keys only, and cross-path key-reuse rejection tests.

---

## 6. B10-R2.4 — DURABLE REPLAY AND ANTI-ROLLBACK PROTECTION

Inspect `tools/backup/src/{state,restore,reconcile}.ts`. Preserve ledger expiration, environment binding, manifest binding, and revision validation. Durably commit ledger consumption under lock before issuing receipts/activation outputs; survive hard crashes; block concurrent consumption; fail closed on missing, corrupt, reset, or rolled-back anti-replay state (`reconciliation-anti-replay.json`); require fresh trusted authorization on state loss; explicitly document single-host local anti-replay limitations without claiming unimplemented distributed rollback resistance; add interruption, stale-state, and concurrent-consumption tests.

---

## 7. B10-R2.5 — CRASH-SAFE PROVIDER REQUEST ACCOUNTING

Inspect `tools/backup/src/{orchestrator,state,storageOci,d1RemoteExport,r2Source,verify,restore,retention}.ts`. Replace post-completion memory-only counting with durable pre-dispatch accounting persisted under lock prior to every potentially billable network attempt (discovery, D1 export, D1 polling, signed export download, R2 listing, R2 object reads, OCI uploads/downloads, HEAD requests, verification reads, pagination, retries, retention deletion, and failed attempts). Avoid double-counting durable reservations at completion, separate per-provider counters cleanly, enforce UTC billing periods and safe month rollover, conservatively count interrupted dispatches, and verify persistence across crash/interruption tests.

---

## 8. B10-R2.6 — AUTHENTICATED ACCOUNT-WIDE PROVIDER USAGE EVIDENCE

Inspect `tools/backup/src/{costPreflight,types,cli,config,state,orchestrator}.ts`. Integrate complete fail-closed CLI provider usage evidence into `preflight`, `backup`, `verify`, `restore`, and `prune`. Require authenticated, signed evidence validating provider identity, exact account identity, exact region/namespace, exact source/destination resource identities, verified free-tier eligibility, explicit Owner approval, valid `capturedAt`/`expiresAt`/bounded max validity, current account-wide storage and operation usage, verified allowances, conservative post-capture reservations via the durable request accountant, and authorized operation scope. Reject self-declared unsigned JSON; verify using Ed25519 verify-only keys with distinct trust purpose (never backup encryption/manifest MAC material); document uncertainty from concurrent external account consumers; test all 16 required regression cases using synthetic local simulations only.

---

## 9. B10-R2.7 — EXECUTION-TIME REMOTE COST ENFORCEMENT

Preserve `10,000,000,000` bytes OCI storage ceiling, `25,000` monthly backup operations ceiling, run size/object caps, timeout/retry limits, `70%` warning, and `90%` critical-blocking thresholds. Enforce a shared execution-time budget boundary across D1 exports/polling/downloads, R2 listing/pagination/downloads, OCI uploads/downloads, HEAD requests, verification reads, retention deletions, retries, and failed attempts—checking account-wide request & storage headroom, evidence freshness at execution time, valid operation scope, durable pre-dispatch reservations, actual encrypted upload bytes, manifest/inventory overhead, unexpected dedupe-miss/corrupt-repair/retry expansion, UTC billing periods, and lock ownership before every attempt without dispatching after exhaustion or double-counting. Test all 10 budget-enforcement scenarios.

---

## 10. B10-R2.8 — ACCURATE RESTORE ASSURANCE AND CUTOVER AUTHORIZATION

Inspect `tools/backup/src/{restore,verify,types,status,retention,reconcile}.ts`. Eliminate assigning `fully_recoverable` when `applicationRecoveryVerified === false`. Maintain distinct evidence across: (1) artifact integrity, (2) isolated data restoration, (3) security lockdown, (4) trusted current authorization reconciliation, (5) verified isolated application recovery, and (6) independent production reopening authorization. Forensic restores never become `fully_recoverable` via subsequent deep artifact verification. Bind signed application recovery evidence to backup ID, manifest digest, restore run ID, target environment, verified app identity, timestamp, executed checks (API health, DB readiness, published content, withdrawn denial, public/private media, admin isolation, deactivated rejection, AI disabled state, notification replay suppression), and result digest. Enforce separate Owner-signed reopening authorization distinct from the recovery ledger; test all 13 assurance/reopening scenarios.

---

## 11. B10-R2.9 — ENFORCED PRODUCTION RELEASE VALIDATION

Inspect `scripts/validate-production-release.mjs`, `{.,workers/suvra-api,apps/admin}/package.json`, Wrangler configs, runbooks, and CI workflows. Wire mandatory release validation (`scripts/guarded-deploy.mjs`) into deploy entry points validating config, target environment, Wrangler D1/R2 bindings, account/resource identities, explicit Owner approval, staging/prod isolation + peer env evidence, Turnstile/Access/CORS/no-dev-bypass enforcement, strict finite non-negative integer/numeric bounds within hard ceilings, and strict AI/media screening allowlists. Prevent TOCTOU config swaps (`SHA-256` verification), test zero executor invocation on validation failure, preserve disabled-feature preview hosting distinction, update deployment runbooks, and explicitly document the external operator bypass boundary.

---

## 12. B10-R2.10 — HTTP STATUS, SEO AND PREVIEW ACCEPTANCE

Preserve all 58 baseline public routes (including not-found), 53 SEO-eligible URLs, static prerendering, brand design, `www` Worker, `workers.dev` preview availability, nested routing, and client functionality. Replace `single-page-application` `not_found_handling` with maintainable native true-404 asset serving (`not_found_handling = "404-page"`, `html_handling = "drop-trailing-slash"`), zero `_redirects` files, zero redirect loops, draft/revoked content `404` checks, preview `noindex, nofollow` / `X-Robots-Tag` checks, canonical/sitemap/header/cache validation via isolated local Wrangler HTTP testing, and documented provider-specific behaviors pending remote verification. Keep unapproved production indexing disabled (`ALLOW_INDEXING` preserved strictly for approved public builds per owner instructions).

---

## 13. B10-R2.11 — ACCESSIBILITY AND PROTECTED DEVELOPMENT STATE

Complete feasible local public and Admin accessibility checks across keyboard navigation, visible focus, dialog focus entry/restoration, form labels, accessible names, error identification, status announcements, color contrast notes, text zoom, reduced motion, small viewports, responsive navigation, Assistant accessibility, and Admin auth/error screens. Run `axe-core` dev-only checks cleanly without paid services, documenting manual assistive-technology & computed CSS checks as pending rather than claiming full WCAG 2.2 AA conformance from automation alone. Reproduce populated `.wrangler/state` (SQLite + R2) in an isolated disposable fixture and prove 100% unchanged inventory, byte sizes, SHA-256 digests, and zero unintended migrations/seeding/cleanup while preserving repository `.wrangler/state` untouched.

---

## 14. B10-R2.12 — DEPENDENCIES AND SECRET HYGIENE

Re-evaluate `esbuild` and `ws` development dependency advisories (installed versions, advisory IDs, ranges, transitive chains, patches, prod vs dev exposure, compatible updates). Apply compatible updates without forced overrides or removing security checks; report residual dev-only exposure accurately. Preserve zero tracked `dist/` / `dist-admin/` files, zero real secrets/snapshots/encrypted vaults/ledgers/keys/anti-replay/provider-accounting/usage-evidence/reopening-auth artifacts in repository tracking and build outputs, preserve approved sanitized env templates (`B10-R2.1`), never rewrite Git history, and disclose missing `.git` metadata accurately if unavailable.

---

## 15. REQUIRED TARGETED REGRESSION TESTS

Verify actual source implementation and regression evidence for all 22 required groups:

1. Valid environment template allowlisting.
2. Real secret-file rejection.
3. Mandatory current Owner evidence.
4. Untrusted roster rejection.
5. Revoked or inactive Owner rejection.
6. Independent authorization key material.
7. Durable reconciliation ledger consumption.
8. Crash-safe request accounting.
9. CLI provider evidence integration.
10. Invalid or expired provider evidence.
11. Account and destination binding.
12. Per-attempt network budget enforcement.
13. Retry and pagination budget exhaustion.
14. Actual encrypted upload byte ceilings.
15. Forensic restore assurance.
16. Missing application recovery evidence.
17. Independent production reopening approval.
18. Mandatory deployment validation.
19. Invalid numeric configuration rejection.
20. Real HTTP 404 and preview indexing checks.
21. Populated protected-state preservation.
22. Existing functionality and confidentiality regression.

Reuse reliable existing test evidence when source has not subsequently changed; execute missing/invalidated checks; correct any local defects; never fabricate results.

---

## 16. COMPLETE CROSS-PHASE REGRESSION

Verify recorded execution evidence for: Worker typegen & typecheck; Worker automated tests; Worker Wrangler dry-runs; Root typecheck & production build; Root automated tests; Admin typecheck, tests & production build; Negative production dev-auth build; Backup tooling typecheck & automated tests; B04–B10 E2E suites; Dedicated B10-R2 security regression tests; All 58 baseline public routes; HTTP status & SEO checks; Accessibility checks; Dependency security audits; Public & Admin confidentiality checks; Repository hygiene validation; Production activation flag checks; Release deployment refusal tests; Populated protected-development-state preservation.

Reproduce the previously failed CI secret-template guard using a disposable synthetic Git repository if actual `.git` metadata is unavailable. Never double-count overlapping Admin tests; never claim remote GitHub CI success prior to actual synchronization and CI execution.

---

## 17. REQUIRED DOCUMENTATION

Create or update all 14 required documents:

1. `docs/B10-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`
2. `docs/B10-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md`
3. `docs/B10-POST-IMPLEMENTATION-SECURITY-AUDIT-REPORT.md`
4. `docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md`
5. `docs/B10-FINAL-SECURITY-ACCEPTANCE-REPORT.md`
6. `docs/B10-FINAL-RELEASE-READINESS-REPORT.md`
7. `docs/B10-REQUIREMENTS-TRACEABILITY-MATRIX.md`
8. `docs/B10-TEST-EXECUTION-REPORT.md`
9. `docs/B10-OWNER-EXECUTION-CHECKLIST.md`
10. `docs/BACKUP-THREAT-MODEL.md`
11. `docs/BACKUP-RESTORE-VERIFICATION-REPORT.md`
12. `docs/BACKUP-RETENTION-AND-COST-CONTROL.md`
13. `docs/BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md`
14. `docs/DISASTER-RECOVERY-RUNBOOK.md`

Preserve the original complete 80-section `B10-R1` specification (`docs/B10-IMPLEMENTATION-REQUIREMENTS.md`), maintain explicit traceability, honestly record remaining limitations (single-host anti-replay, whole-host rollback, external provider usage uncertainty, real provider account eligibility, independent authorization signing custody, remote Cloudflare Access behavior, manual accessibility assessment, remaining dev-only `esbuild` advisory, missing `.git` metadata if unavailable, external legal/infrastructure approvals), update affected guides, and keep internal documentation strictly outside `dist/` and `dist-admin/`.

---

## 18. STRICT STOP CONDITIONS

Preserve all B01–B10-A and B10-R2 source changes, `https://www.suvratech.workers.dev/`, 58 baseline public routes, 53 sitemap URLs, public `robots.txt`, Google verification metadata, public indexing configuration, true HTTP 404 behavior, website design/branding, default `noindex` dev/staging behavior, and Admin/private API isolation. Do not restart development, reset repo, discard valid source changes, redesign website, remove security controls, disable CI checks, fabricate evidence, provision remote resources, purchase domains, alter live DNS, execute remote migrations, deploy remotely, activate customer processing/live AI/remote backup/retention, publish unapproved policies/prices, activate paid services, auto-push/merge GitHub changes, or begin `B10-B` remote activation.

---

## 19. FINAL B10-R2 COMPLETION REPORT

Return a factual consolidated report covering these exact 32 points:
1. Starting GitHub baseline. 2. Recovered B10 specification. 3. Persisted B10-R2 requirements. 4. All twelve correction stages. 5. Exact original CI failure diagnosis. 6. Actual CI template-check correction. 7. Current Owner authorization correction. 8. Independent authorization key protection. 9. Durable replay protection. 10. Crash-safe request accounting. 11. Actual CLI provider evidence integration. 12. Account-wide provider usage enforcement. 13. Per-attempt remote budget enforcement. 14. Restore assurance correction. 15. Application recovery evidence requirements. 16. Independent production reopening authorization. 17. Deployment validation enforcement. 18. Actual HTTP status verification. 19. SEO and preview indexing preservation. 20. Accessibility verification. 21. Populated protected-state preservation. 22. Dependency security findings. 23. Repository hygiene. 24. Actual automated test counts. 25. Full cross-phase E2E results. 26. Actual dry-run results. 27. Remaining security limitations. 28. Documentation and checkpoint status. 29. Production activation flag status. 30. GitHub synchronization readiness. 31. Remaining external production approval gates. 32. Exact next Owner-authorized infrastructure activation task.

Verdict must be strictly `READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION — B10-R2 COMPLETE` or `NOT READY — REMAINING LOCAL RELEASE BLOCKERS`, without claiming remote CI acceptance prematurely. Suggested commit message: `fix(production): complete B10-R2 security acceptance and guarded infrastructure readiness`.

---

## 20. MANDATORY CONSOLIDATION AND FINAL EXECUTION

Read `docs/B10-POST-IMPLEMENTATION-SECURITY-PART-01.md` (Sections 1–7), `PART-02.md` (Sections 8–14), and `PART-03.md` (Sections 15–20); consolidate Sections 1–20 cleanly into `docs/B10-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`; verify exact 20 governing sections (1–20, zero duplicates/truncations, all 12 stages, 22 regression groups, 14 deliverables, 32 report points, stop conditions, and directive); update `docs/B10-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md` preserving full prior history (`Specification revision: B10-R2 Consolidated Edition`, `Requirements: 20/20`, remote/backend/paid authorizations `not granted`); recover any interrupted verification or documentation tasks without repeating completed work; execute remaining checks; and deliver the factual 32-point final report stopping strictly prior to `B10-B`.

**END OF GOVERNING SECTION 20 — COMPLETE CONSOLIDATED SPECIFICATION (20 / 20 SECTIONS VERIFIED).**
