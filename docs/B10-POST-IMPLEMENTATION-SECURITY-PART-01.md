# SUVRA TECHNOLOGIES — B10-R2 FINAL INDEPENDENT SECURITY AUDIT CORRECTION

## PART 1 OF 3 — SECTIONS 1–7

**Phase:** B10-A Final Release Security Correction  
**Policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL  
**Execution scope:** Targeted source corrections, regression tests, CI repair and release acceptance.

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

The repository tree contains zero tracked dist/ or dist-admin/ generated build artifacts.

All 24 required B10 documentation files and three original B10 specification part files are present in GitHub.

Do not restart B10-A.

Preserve all existing valid B10 implementation changes.

B10-R2 refers to the second B10 security correction revision.

Do not confuse it with Cloudflare R2 object storage or the existing B10-R2-SCREENING-AND-ACTIVATION-GUIDE.md document.

## 2. MANDATORY REQUIREMENTS AND CHECKPOINT PERSISTENCE

After receiving all three parts, consolidate the complete 20-section specification into:

`docs/B10-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`

Create:

`docs/B10-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md`

Preserve and read:

- docs/B10-IMPLEMENTATION-REQUIREMENTS.md
- docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md
- docs/B10-FINAL-SECURITY-ACCEPTANCE-REPORT.md
- docs/B10-FINAL-RELEASE-READINESS-REPORT.md
- docs/B10-REQUIREMENTS-TRACEABILITY-MATRIX.md
- docs/B09-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md

Track all correction stages and actual test evidence.

Required correction stages:

- B10-R2.1 — CI environment template correction.
- B10-R2.2 — Mandatory current Owner authorization.
- B10-R2.3 — Authorization key material and custody.
- B10-R2.4 — Durable replay and anti-rollback protection.
- B10-R2.5 — Crash-safe provider request accounting.
- B10-R2.6 — Authenticated provider usage evidence.
- B10-R2.7 — Execution-time remote cost enforcement.
- B10-R2.8 — Accurate restore assurance and cutover authorization.
- B10-R2.9 — Enforced production release validation.
- B10-R2.10 — HTTP status, SEO and preview acceptance.
- B10-R2.11 — Accessibility and protected development state.
- B10-R2.12 — Dependencies and secret hygiene.

Persist the checkpoint after each meaningful subtask.

Record actual source changes, tests, remaining blockers and the exact next executable task.

If interrupted by a usage limit, resume from the first incomplete or unverified correction.

Do not depend on conversation memory.

## 3. B10-R2.1 — FIX CI ENVIRONMENT TEMPLATE FALSE POSITIVE

Inspect:

`.github/workflows/ci.yml`

Independent inspection identified this check:

```bash
git ls-files | grep -E '(^|/)\.dev\.vars($|\.)' | grep -v '\.dev\.vars\.example$'
```

This incorrectly rejects legitimate sanitized templates:

- workers/suvra-api/.dev.vars.staging.example
- workers/suvra-api/.dev.vars.production.example

Correct the check using an explicit approved-template allowlist.

Allow the actual approved sanitized templates.

Continue rejecting real secret files, including:

- .dev.vars
- .dev.vars.local
- .dev.vars.staging
- .dev.vars.production
- Unapproved secret-file variants.
- Unapproved nested secret files.

Do not remove the security check.

Do not broadly exclude every filename ending in .example without validating the approved template policy.

Verify template contents contain only safe placeholders, intentionally public identifiers, disabled activation flags and sanitized examples.

Add positive and negative regression fixtures for the tracked-file validation logic.

Review corresponding .env template checks and repository hygiene rules for consistency.

Preserve zero tracked dist/ and dist-admin/ artifacts.

## 4. B10-R2.2 — MANDATORY CURRENT OWNER AUTHORIZATION

Inspect:

- tools/backup/src/reconcile.ts
- tools/backup/src/restore.ts
- tools/backup/src/cli.ts
- tools/backup/src/types.ts

Independent source inspection found that reconcile.ts approximately lines 549–565 treats trustedCurrentAdminRoster as optional.

When the roster is absent, the existing fallback can set canRemainActiveOwner=true based on the historical identity and signed ledger alone.

The production restore CLI currently does not supply trustedCurrentAdminRoster.

Correct this inconsistency.

Production reauthorization must require independently trusted, current, authenticated authorization evidence.

The evidence must establish:

- Exact administrator ID.
- Verified identity email.
- Current Owner role.
- Active status.
- Non-revoked status.
- Approved target environment.
- Explicit recovery authorization.
- Validity period.
- Trusted current roster revision or equivalent freshness evidence.

Do not accept an unauthenticated arbitrary JSON roster.

An independently signed authoritative current roster or equivalently authenticated complete current authorization evidence is acceptable if it satisfies all requirements.

Do not rely solely on historical snapshot role or activity state.

Reject production reauthorization when mandatory current authorization evidence is absent.

Ensure the actual CLI can securely accept and validate the required evidence.

Preserve ordinary isolated forensic restoration without enabling administrator access.

Test:

- Missing current roster.
- Unauthenticated roster.
- Expired current roster.
- Editor-only roster.
- Revoked Owner.
- Inactive Owner.
- Historical role mismatch.
- Wrong identity email.
- Wrong environment.
- Valid explicitly approved active Owner.

## 5. B10-R2.3 — AUTHORIZATION KEY MATERIAL AND CUSTODY

Inspect:

- tools/backup/src/keyManager.ts
- tools/backup/src/crypto.ts
- tools/backup/src/config.ts
- tools/backup/src/reconcile.ts

Existing separate-custody validation checks keystore paths.

Different filenames alone do not establish independent cryptographic key custody.

Verify and enforce:

- Separate authorization key material.
- Rejection of reused backup encryption master key material.
- Rejection of reused manifest authentication key material.
- Separate authorization trust purpose.
- Environment-specific authorization trust.
- Key rotation and revocation.
- Secure key-file permissions.
- Hard-link and symlink protection.
- Bounded keystore reads.
- No accidental key disclosure.

Prefer a verification-only trust boundary using established asymmetric signing primitives where appropriate, or document and enforce independently controlled HMAC signing custody.

Do not expose authorization signing capability to an ordinary backup runner unnecessarily.

Do not generate production keys.

Use synthetic local test keys exclusively.

Add tests proving that different file paths containing prohibited reused key material are rejected.

## 6. B10-R2.4 — DURABLE REPLAY AND ANTI-ROLLBACK PROTECTION

Inspect:

- tools/backup/src/state.ts
- tools/backup/src/restore.ts
- tools/backup/src/reconcile.ts

Preserve ledger expiration, environment binding, manifest binding and revision validation.

Strengthen the replay prevention lifecycle.

Requirements:

- Production ledger consumption must be durably recorded before a reusable authorization receipt or activation-ready output is issued.
- Process termination must not permit an already consumed ledger to be replayed.
- Concurrent restores must not consume the same ledger independently.
- Missing, corrupt, reset or rolled-back anti-replay state must not silently establish production authorization.
- Fresh trusted recovery authorization must be required when authoritative anti-replay state cannot be established.

Use established atomic persistence and appropriate locking.

Document the limits of single-host local anti-replay storage.

Do not claim distributed rollback resistance unless actually implemented and tested.

Add interruption, stale-state and concurrent-consumption tests.

## 7. B10-R2.5 — CRASH-SAFE PROVIDER REQUEST ACCOUNTING

Inspect:

- tools/backup/src/orchestrator.ts
- tools/backup/src/state.ts
- tools/backup/src/storageOci.ts
- tools/backup/src/d1RemoteExport.ts
- tools/backup/src/r2Source.ts
- tools/backup/src/verify.ts
- tools/backup/src/restore.ts
- tools/backup/src/retention.ts

Independent inspection confirmed that recordAttempt() in orchestrator.ts approximately lines 245–252 increments an in-memory counter.

Monthly request accounting is subsequently persisted during completion or handled failure.

A hard process termination may therefore lose already dispatched request attempts.

Implement durable pre-dispatch accounting.

Every potentially billable provider network request must reserve or record its attempt before dispatch.

Include:

- Initial discovery requests.
- D1 export requests.
- D1 export polling.
- Signed export download requests.
- R2 listing.
- R2 object reads.
- OCI uploads.
- OCI downloads.
- HEAD requests.
- Verification reads.
- Pagination.
- Retries.
- Retention deletion.
- Failed network attempts.

Use atomic crash-safe persistence under appropriate lock ownership.

Do not double-count durable pre-dispatch reservations at final completion.

Do not undercount mixed source and destination operations.

Separate provider-specific counters where necessary.

Use actual provider accounting boundaries and UTC billing periods.

Handle month rollover safely.

Conservatively count ambiguous or interrupted dispatches.

Test hard termination or equivalent reproducible abrupt-interruption scenarios.

Verify previously persisted operation counts survive restart.
