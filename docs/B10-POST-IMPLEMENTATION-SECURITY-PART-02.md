# SUVRA TECHNOLOGIES — B10-R2 PART 2 OF 3

## SECTIONS 8–14 — ACTIVE SECURITY IMPLEMENTATION

**Date:** 11 December 2026  
**Policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL  

## 8. B10-R2.6 — AUTHENTICATED ACCOUNT-WIDE PROVIDER USAGE EVIDENCE

Inspect actual source:

- tools/backup/src/costPreflight.ts
- tools/backup/src/types.ts
- tools/backup/src/cli.ts
- tools/backup/src/config.ts
- tools/backup/src/state.ts
- tools/backup/src/orchestrator.ts

The independent audit of commit f079fba3ebbb5b3458565030507304eb136a95fb identified that RemoteProviderUsageEvidence validation existed, but the actual CLI did not consistently supply authenticated usage evidence into remote operations.

Implement complete fail-closed CLI evidence integration.

### Required controls

- Authenticated provider usage evidence.
- Verified provider identity.
- Exact account identity.
- Exact region and namespace where applicable.
- Exact source and destination resource identity.
- Verified free-tier eligibility.
- Explicit Owner authorization.
- Valid captured-at timestamp.
- Valid expiration timestamp.
- Bounded maximum evidence validity.
- Current account-wide storage usage.
- Current account-wide operation usage.
- Verified provider allowances.
- Conservative post-capture reservations.
- Explicit authorized operation scope.

Do not accept an unauthenticated self-declared JSON document as proof of account eligibility or consumption.

Use an authenticated evidence format or a clearly defined trusted Owner/provider evidence workflow.

Where appropriate, reuse the existing verification-only Ed25519 architecture implemented during B10-R2.3, with separate trust purposes for different evidence types.

Do not reuse backup encryption or manifest authentication material.

Integrate actual CLI operations:

- preflight
- backup
- verify
- restore
- prune

Validate evidence before any potentially billable remote request.

Remote preflight must not report local vault usage as actual remote account usage.

Bind evidence to the actual configured provider account, region, namespace and destination.

Separate Cloudflare D1, Cloudflare R2 and OCI destination usage.

Do not assume Math.max(localCounter, providerCounter) adequately accounts for consumption occurring after evidence capture.

Integrate the B10-R2.5 durable per-provider request accountant.

Conservatively account for post-capture reservations.

Document uncertainty from other account consumers operating after evidence capture.

Where sufficiently current trusted account-wide evidence cannot be established, fail closed.

Do not claim guaranteed zero billing without enforceable provider-level controls.

### Required regression cases

Test:

- Missing evidence.
- Invalid signature.
- Wrong signing purpose.
- Expired evidence.
- Future-dated evidence.
- Excessive evidence validity.
- Wrong provider.
- Wrong account.
- Wrong region or namespace.
- Wrong destination.
- Unauthorized operation scope.
- Invalid numeric fields.
- Unverified free-tier eligibility.
- Missing Owner approval.
- Post-capture accounting.
- Actual CLI evidence propagation.

Use synthetic evidence and local loopback simulations only.

No actual provider connection is authorized.

## 9. B10-R2.7 — EXECUTION-TIME REMOTE COST ENFORCEMENT

Preserve internal ceilings:

- OCI storage: 10,000,000,000 bytes.
- Monthly backup API operations: 25,000.
- Existing maximum run size.
- Existing object-count ceiling.
- Existing timeout controls.
- Existing retry limits.

Preserve the crash-safe durable accounting implemented during B10-R2.5.

Extend it with mandatory authenticated account-wide budget enforcement.

Apply a shared budget boundary before every potentially billable remote network attempt.

Cover:

- D1 export.
- D1 export polling.
- Signed export downloads.
- R2 listing and pagination.
- R2 object downloads.
- OCI uploads.
- OCI downloads.
- HEAD requests.
- Verification requests.
- Retention deletion.
- Retries.
- Failed network attempts.

Require:

- Account-wide request headroom.
- Account-wide storage headroom.
- Evidence freshness at actual execution time.
- Valid operation authorization.
- Durable pre-dispatch reservations.
- Actual encrypted upload byte accounting.
- Manifest and inventory overhead.
- Unexpected dedupe-miss accounting.
- Corrupted deduplicated object repair accounting.
- Unexpected retry expansion accounting.
- UTC billing-period handling.
- Lock ownership verification.
- Conservative interrupted-request accounting.

Preserve the documented 70% warning and 90% critical-blocking policy where applicable.

Do not confuse estimated cost with actual execution-time limits.

Do not permit evidence that has expired during execution to authorize additional requests.

Do not dispatch another network attempt after budget exhaustion.

Do not double-count operations already durably reserved.

### Required regression cases

Test:

- Request ceiling exhaustion.
- Storage ceiling exhaustion.
- Account-wide usage exceeding local assumptions.
- Evidence expiration during execution.
- Retry expansion.
- Pagination expansion.
- Dedupe corruption repair.
- Actual encrypted upload bytes exceeding estimates.
- Interrupted operation recovery.
- Zero additional network calls after budget rejection.

No real OCI or Cloudflare resource connection is authorized.

## 10. B10-R2.8 — ACCURATE RESTORE ASSURANCE AND CUTOVER AUTHORIZATION

Inspect:

- tools/backup/src/restore.ts
- tools/backup/src/verify.ts
- tools/backup/src/types.ts
- tools/backup/src/status.ts
- tools/backup/src/retention.ts
- tools/backup/src/reconcile.ts

The independent B10-A audit identified that restore.ts could assign assuranceLevel='fully_recoverable' while recording applicationRecoveryVerified=false.

Correct this inconsistency.

Maintain distinct evidence for:

1. Artifact integrity.
2. Isolated data restoration.
3. Security lockdown.
4. Trusted current authorization reconciliation.
5. Actual application-level recovery verification.
6. Independent production reopening authorization.

A successfully restored database alone is not evidence of complete application recovery.

A successful reconciliation operation is not production reopening permission.

A forensic restore must never become fully_recoverable solely through subsequent deep artifact verification.

Preserve legitimate forensic and isolated restoration evidence without incorrectly upgrading or deleting it.

Bind actual application recovery evidence to:

- Exact backup ID.
- Exact backup manifest digest.
- Exact restore run ID.
- Exact target environment.
- Verified application identity.
- Verification timestamp.
- Actual executed application recovery tests.
- Result integrity.

Reuse the existing isolated Wrangler application verification approach where feasible.

Verify applicable restored application behavior:

- API health.
- Database readiness.
- Published content availability.
- Withdrawn content denial.
- Public media integrity.
- Private media authorization.
- Administrator identity isolation.
- Deactivated identity rejection.
- AI disabled state.
- Historical notification replay suppression.

Do not accept an arbitrary caller-supplied Boolean as proof of application recovery.

Use a trusted evidence generation and verification workflow.

Production reopening authorization must remain a separate explicit gate after technical recovery verification.

Do not set productionReopeningAuthorized merely because a signed recovery ledger is accepted.

Preserve:

- B10-R2.2 mandatory current Owner authentication.
- B10-R2.3 independent signing authority.
- B10-R2.4 durable replay protection.

### Required regression cases

Test:

- Integrity-only verification.
- Forensic restoration.
- Lockdown-only reconciliation.
- Valid signed current reconciliation.
- Missing application evidence.
- Invalid application evidence.
- Mismatched backup manifest.
- Mismatched restore run.
- Mismatched target environment.
- Stale application evidence.
- Successful verified isolated application recovery.
- Missing independent reopening approval.
- Valid synthetic separate reopening authorization.

No actual production reopening is authorized.

## 11. B10-R2.9 — ENFORCED PRODUCTION RELEASE VALIDATION

Inspect:

- scripts/validate-production-release.mjs
- Root package.json
- workers/suvra-api/package.json
- apps/admin/package.json
- Actual Wrangler configuration files.
- Deployment runbooks.
- GitHub Actions workflows.

The independent B10-A audit identified that the release validator existed but was not consistently integrated into deployment execution.

Implement a safe Owner-controlled deployment entry point or equivalent mandatory project-level release guard.

Requirements:

- Validate actual deployment configuration.
- Validate exact target environment.
- Validate actual Wrangler environment bindings.
- Reject missing required D1 bindings.
- Reject placeholder identifiers.
- Reject local sentinel IDs.
- Validate actual account and resource identities.
- Require explicit Owner approval.
- Validate staging/production resource isolation.
- Reject missing required peer-environment evidence.
- Reject unsafe or missing security enforcement settings.
- Reject development bypass remotely.
- Reject unsafe CORS origins.
- Validate required Access configuration.
- Validate required Turnstile configuration.
- Reject unapproved activation flags.
- Require feature-specific approvals.
- Require necessary legal approvals.
- Validate backup activation dependencies.
- Validate indexing dependencies.

Strictly validate numeric limits.

Reject:

- NaN.
- Infinity.
- Negative values.
- Invalid integers where integers are required.
- Empty or malformed values.
- Values exceeding approved hard ceilings.

Reject unsupported AI provider modes and media screening modes.

An arbitrary screening mode must not pass validation merely because it differs from fail_closed_unconfigured.

Deployment execution must not continue after validation failure.

Validate the exact configuration that would actually be deployed.

Do not permit one safe configuration to be validated and a different unsafe configuration to be deployed.

Use mock executors, synthetic configurations and non-deploying dry-runs.

Test that the deployment executor is never invoked following validation failure.

Preserve existing public preview GitHub deployment compatibility.

Distinguish existing disabled-feature preview hosting from actual production activation.

Update deployment runbooks to use the guarded release entry point.

Document that repository-level wrappers cannot prevent an externally privileged operator from deliberately bypassing them.

Provider credential restrictions and operational approvals remain additional controls.

No actual remote deployment is authorized.

## 12. B10-R2.10 — HTTP STATUS, SEO AND PREVIEW ACCEPTANCE

Preserve:

- All 58 baseline public routes, including the not-found route.
- All 53 baseline SEO-eligible URLs.
- Existing static prerendering.
- Existing website design and branding.
- Public Worker name www.
- Existing workers.dev preview availability.
- Valid nested-route navigation.
- Client-side application functionality.

The existing root Wrangler configuration uses:

assets.not_found_handling = "single-page-application"

A generated 404.html and React NotFoundPage alone do not establish an actual HTTP 404 response.

Test actual local Wrangler HTTP responses.

Implement a maintainable true-404 response strategy where feasible without breaking existing valid routes, static assets, prerendered HTML or client-side navigation.

Prefer supported native static asset behavior.

If routing configuration must change, document the rationale and update the release validator and applicable tests consistently.

Verify:

- All 57 valid baseline public paths return appropriate successful responses.
- Unknown paths return actual HTTP 404.
- Missing assets do not incorrectly return successful HTML.
- Draft and revoked dynamic content remains inaccessible.
- Correct route-specific metadata.
- Preview remains noindex, nofollow.
- Actual X-Robots-Tag response behavior.
- Canonical URL consistency.
- Sitemap consistency.
- Preview and production hostname separation.
- Static asset cache behavior.
- Security response headers.
- No redirect loops.
- No legacy _redirects file.
- No private Admin content in public output.

Prefer efficient static serving over unnecessary dynamic Worker execution.

Test actual responses through isolated local Wrangler.

Do not rely only on browser-rendered text.

Document provider-specific behavior requiring future remote verification.

Keep production indexing disabled.

Do not claim live production verification from local simulation.

## 13. B10-R2.11 — ACCESSIBILITY AND PROTECTED DEVELOPMENT STATE

Complete remaining feasible local public and Admin accessibility checks.

Review:

- Keyboard navigation.
- Visible focus.
- Dialog focus entry and restoration.
- Form labels.
- Accessible names.
- Error identification.
- Status announcements.
- Color contrast.
- Text zoom.
- Reduced motion.
- Small viewport behavior.
- Responsive navigation.
- Assistant accessibility.
- Admin authentication and resource-error states.

Execute axe-based checks if a compatible free development-only tool is available.

Document any dependency additions.

Do not activate a paid accessibility service.

Do not claim complete WCAG 2.2 AA conformance from automated checks alone.

Record unavailable manual assistive-technology verification as pending.

Preserve approved design and branding unless a narrowly justified accessibility correction is required.

### Protected development-state verification

Previous verification established that the default Wrangler persistence path was absent.

An absent directory does not prove preservation of populated development data.

Use an isolated disposable synthetic repository or equivalent safe fixture environment.

Populate representative protected synthetic development state.

Execute applicable build and E2E workflows.

Verify:

- Original file inventory unchanged.
- Original file sizes unchanged.
- Original SHA-256 digests unchanged.
- No unintended migrations.
- No unintended seeding.
- No unsafe cleanup.
- No actual production or user database modification.

Do not populate, overwrite or delete an actual user development database.

Preserve all B08-R3 filesystem and persistence isolation protections.

## 14. B10-R2.12 — DEPENDENCIES AND SECRET HYGIENE

Re-evaluate previously reported development dependency advisories involving esbuild and ws.

Verify:

- Actual installed versions.
- Advisory identifiers.
- Current affected version ranges.
- Actual transitive dependency chains.
- Patched versions.
- Production runtime exposure.
- Development environment exposure.
- Compatible update availability.

Use authoritative advisory sources where accessible.

If external research is unavailable, document the limitation.

Apply compatible tested updates where appropriate.

Do not introduce forced incompatible overrides.

Do not remove legitimate security checks merely to obtain passing tests.

Report residual development-only exposure and mitigations.

Preserve:

- Zero tracked dist/ files.
- Zero tracked dist-admin/ files.
- No real secret files.
- No private database snapshots.
- No encrypted backup artifacts.
- No production reconciliation ledgers.
- No production signing keys.
- No production encryption keys.
- Approved sanitized environment templates.

Preserve B10-R2.1 explicit approved-template allowlisting and content validation.

Ensure new anti-replay journals, provider accounting state, signed authorization evidence and provider usage evidence containing private account information are excluded from synchronization and public build output.

Do not rewrite Git history.

If actual Git metadata is unavailable, accurately report that limitation.

END OF GOVERNING SECTION 14.
