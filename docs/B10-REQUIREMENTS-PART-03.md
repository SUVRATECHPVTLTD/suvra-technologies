# SUVRA TECHNOLOGIES — B10-R1 MASTER IMPLEMENTATION SPECIFICATION

## PART 3 OF 3 — SECTIONS 56–80

**Phase:** B10 — Production Infrastructure, Final Security Acceptance & Official Website Launch  
**Policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL  
**Verified starting commit:** e35a0ca6de2556915be30bf5e645aae0f618defc

## 56. FIRST AUTHORIZED REMOTE BACKUP ACCEPTANCE PLAN

Prepare a staging-only first backup procedure for future Owner approval.

Required sequence:

1. Verify account eligibility.
2. Verify account-wide usage.
3. Verify source and destination identities.
4. Verify narrowly scoped credentials.
5. Verify encryption-key custody.
6. Verify current authorization ledger requirements.
7. Execute approved budget preflight.
8. Export synthetic staging database.
9. Inventory synthetic staging media.
10. Encrypt artifacts before destination transfer.
11. Upload to private approved storage.
12. Verify all required encrypted artifacts.
13. Verify authenticated manifest.
14. Execute isolated restoration.
15. Verify actual application recovery.
16. Record measured costs and recovery duration.

Do not classify simulated provider integration as remote acceptance.

No real remote backup is authorized during B10-A.

## 57. PRODUCTION DISASTER RECOVERY AUTHORIZATION

Preserve B09-R2 disaster recovery safeguards and all B10.1 corrections.

A production recovery runbook must require:

- Incident identification.
- Owner authorization.
- Current-state preservation.
- Approved recovery point.
- Manifest integrity verification.
- Encryption-key availability.
- Current trusted authorization evidence.
- Current deletion and legal hold reconciliation.
- Isolated restoration.
- Actual application verification.
- Independent production reopening approval.

Never restore directly over production as a default operation.

Never replay historical administrator authorization or customer notifications automatically.

Keep restored AI disabled.

Distinguish:

- Artifact recovery.
- Application recovery.
- Security reconciliation.
- Production cutover.

## 58. BACKUP MONITORING AND RETENTION ACTIVATION

Prepare authenticated operational monitoring for future remote backups.

Include:

- Last attempted backup.
- Last verified backup.
- Last restore drill.
- Backup age.
- Recovery point count.
- Current usage evidence.
- Budget warnings.
- Recent sanitized failures.
- Scheduling state.
- Alert delivery state.

Maintain Owner-only Admin visibility.

Keep unconfigured status honest until an authenticated telemetry source exists.

Do not expose backup archives, raw manifests or signing keys through browsers.

Remote pruning requires separately approved policy, authenticated references and exact deletion-plan authorization.

Do not enable remote retention automatically.

## 59. WORKERS AI MODEL AND COST VERIFICATION

Review the existing selected model:

`@cf/meta/llama-3.1-8b-instruct-fp8-fast`

Verify current:

- Model availability.
- Free-plan eligibility.
- Model deprecation status.
- Input and output Neuron rates.
- Context limitations.
- Multilingual support.
- Provider request limitations.
- Data handling terms.

Do not assume historical model pricing remains accurate.

If the current model is unavailable or paid-only, evaluate an appropriate eligible free alternative.

Do not change the active model without documented compatibility tests and Owner approval.

Keep the real provider disabled during B10-A.

## 60. AI HARD BUDGET AND CIRCUIT-BREAKER ACCEPTANCE

Preserve absolute application ceilings:

- 500 AI invocations per day.
- 8,000 conservatively accounted Neurons per day.

Preserve applicable session limits, input limits, output limits, timeouts and atomic budget reservations.

Verify:

- Conservative token estimation.
- Concurrent reservations.
- Daily reset boundary.
- Unknown usage handling.
- Provider failures.
- Budget overshoot detection.
- Circuit-breaker ownership.
- Stale lease recovery.
- Recovery probe exclusivity.
- Kill-switch enforcement.

Do not increase limits to make a test pass.

Account for all other AI consumption within the same provider account.

Free-tier ceilings are not guaranteed provider billing caps.

## 61. AI PRIVACY AND COMMERCIAL ACCURACY

Preserve the grounded AI Assistant.

Requirements:

- Visible live-AI disclosure.
- Clear instruction not to submit sensitive personal or business information.
- No raw transcript persistence.
- No fabricated service prices.
- No false contractual commitments.
- No unauthorized client evidence.
- No draft content leakage.
- Exact approved INR pricing references.
- Safe multilingual behavior.
- Prompt-injection protection.
- Bounded tool or action capabilities.
- Local FAQ fallback.

Verify provider retention and training-related terms before activation.

Do not claim unavailable provider privacy controls exist.

Obtain legal approval for live inference disclosures.

## 62. AI STAGED ACTIVATION PROCEDURE

Maintain:

- ENABLE_ASSISTANT_AI=false.
- VITE_ENABLE_ASSISTANT_AI=false.
- ASSISTANT_PROVIDER_MODE=disabled.
- assistant_config.ai_backend_enabled=0.

Future activation sequence must include:

- Approved legal disclosure.
- Verified model availability and cost.
- Approved provider binding.
- Synthetic staging inference.
- Verified actual Neuron accounting.
- Verified 429 handling.
- Verified FAQ fallback.
- Verified kill-switch.
- Owner authorization.
- Controlled production rollout.

Do not execute real inference during B10-A.

Do not activate AI automatically alongside enquiry or CMS features.

The website must remain useful with offline FAQ functionality.

## 63. LEGAL AND COMMERCIAL OWNER APPROVAL

Preserve four legal policy drafts:

- Privacy Policy.
- Terms and Conditions.
- Refund Policy.
- Cookie Policy.

Review existing:

`docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md`

Prepare an approval matrix covering:

- Actual legal entity identity.
- Business contact information.
- Applicable jurisdiction.
- Data processing purposes.
- Data processors.
- Cross-border processing.
- Retention.
- Consent.
- User rights.
- Refund and cancellation terms.
- AI disclosures.
- Turnstile disclosures.
- Backup storage disclosures.

Do not invent registration numbers, CIN, GSTIN, Udyam status or legal entity suffixes.

Do not mark draft policies legally approved.

Do not automatically assign effective dates.

Formal Owner and appropriate legal review remain external approval gates.

## 64. PRIVACY AND INCIDENT RESPONSE COMPLIANCE

Review current applicable Indian privacy and cybersecurity requirements using authoritative sources.

Distinguish:

- Requirements already in force.
- Future commencement dates.
- Requirements dependent on entity classification.
- Contractual obligations.
- Engineering recommendations.

Review relevant DPDP Act and Rules provisions and CERT-In directions where applicable.

Do not assert legal compliance solely from software behavior.

Prepare:

- Incident detection.
- Containment.
- Evidence preservation.
- Credential rotation.
- Owner escalation.
- Applicable reporting procedures.
- Customer communication assessment.
- Recovery verification.
- Post-incident review.

Legal counsel must confirm actual applicability, deadlines and reporting obligations before launch.

## 65. COOKIE, ANALYTICS AND CONSENT BOUNDARY

Inspect all scripts, cookies and browser storage.

Prepare an accurate inventory.

Include:

- Essential preferences.
- Theme storage.
- Session-related behavior.
- Cloudflare Access cookies.
- Turnstile behavior.
- Optional analytics if later approved.

Do not add analytics pixels, session replay, ad tracking or fingerprinting automatically.

Keep optional analytics disabled unless approved.

Where consent is required, ensure optional scripts do not execute before consent.

Provide balanced consent choices where applicable.

Do not claim the website is cookie-free without verification.

## 66. PRODUCTION SEO ARCHITECTURE

Preserve all 53 baseline SEO-eligible routes and existing route inventory.

Implement production-oriented SEO preparation without changing approved branding or content architecture.

Requirements:

- Unique page titles.
- Unique relevant descriptions.
- Canonical URLs.
- Hostname-aware indexability.
- Open Graph metadata.
- Social sharing metadata.
- Accurate structured data.
- Sitemap generation.
- Robots policy.
- Internal linking.
- Breadcrumbs where appropriate.
- Correct HTTP status handling.

Do not fabricate reviews, ratings, awards, clients or business statistics.

Do not expose private Admin pages or draft content to crawlers.

Keep production indexing disabled until explicitly approved.

## 67. STATIC PRERENDERING AND CRAWLER ACCESS

Evaluate a maintainable static prerendering strategy for approved public routes.

Prefer build-time generation where suitable to reduce recurring Worker CPU consumption.

Requirements:

- Real meaningful route content in initial HTML.
- Correct route-specific metadata.
- Hydration compatibility.
- No broken nested-route refresh.
- Stable canonical paths.
- No duplicate titles or descriptions.
- Accurate structured data.
- Accessible initial content.
- No hidden sensitive data.

Preserve existing React application functionality.

Do not introduce an expensive SSR architecture unnecessarily.

If runtime CMS rendering is required, document freshness and caching strategy.

Ensure draft and unapproved CMS content cannot enter prerendered output.

## 68. ROBOTS, SITEMAP AND HOSTNAME INDEXING

Prepare strict hostname-aware indexing behavior.

Preview and staging:

- noindex, nofollow.
- No production indexing authorization.
- No unintended preview canonical URLs.

Admin:

- noindex, nofollow.
- Access-protected.
- Excluded from public sitemap.

Approved public production:

- Indexable only after explicit launch approval.
- Approved canonical origin.
- Sitemap containing only eligible published URLs.

Do not rely on robots.txt as an authentication mechanism.

Do not block crawlers from reading noindex directives in a way that defeats intended deindexing.

Verify HTTP X-Robots-Tag and HTML robots metadata are consistent.

Do not submit Search Console verification or sitemap during B10-A.

## 69. HTTP STATUS AND URL NORMALIZATION

Preserve valid direct nested-route access.

Verify:

- Known public routes return appropriate success responses.
- Unknown routes return an actual HTTP 404 where feasible.
- Unpublished or revoked content does not return misleading success.
- Canonical hostname behavior.
- Trailing-slash normalization.
- Query-string handling.
- Safe redirect destinations.
- No redirect loops.
- No soft-404 inflation.

Do not reintroduce the obsolete SPA catch-all redirect file.

Implement any Worker routing changes cautiously.

Test the actual response behavior rather than relying only on rendered React content.

## 70. WEBSITE PERFORMANCE AND FREE-TIER EFFICIENCY

Preserve existing public design.

Optimize only justified issues involving:

- JavaScript bundle size.
- Lazy loading.
- Image optimization.
- Font loading.
- Layout stability.
- Cache behavior.
- Route transitions.
- Static rendering.
- API request efficiency.

Use representative mobile testing.

Measure available performance metrics.

Proposed quality targets:

- LCP at or below 2.5 seconds.
- INP at or below 200 milliseconds.
- CLS at or below 0.1.

Treat these as targets, not achieved production field metrics.

Separate Lighthouse laboratory measurements from real-user field data.

Do not fabricate Lighthouse scores.

## 71. ACCESSIBILITY ACCEPTANCE

Use WCAG 2.2 AA as the intended engineering accessibility target.

Verify applicable requirements for:

- Keyboard navigation.
- Visible focus.
- Accessible names.
- Form labels.
- Error identification.
- Dialog focus handling.
- Color contrast.
- Reduced motion.
- Screen-reader semantics.
- Responsive layout.
- Text resizing.
- Status announcements.
- Public and Admin navigation.

Test small mobile widths, including the existing 320px baseline where applicable.

Execute available automated accessibility tools and manual checks.

Do not claim complete WCAG conformance based solely on automated tests.

Record remaining manual assessment requirements.

## 72. OPERATIONAL MONITORING AND ALERTING

Prepare a zero-cost-first monitoring plan.

Monitor applicable:

- Public website availability.
- API health.
- Dependency readiness.
- Error rates.
- Request usage.
- D1 consumption.
- R2 consumption.
- AI budgets.
- Backup age.
- Restore drill status.
- Authentication failures.
- Notification failures.

Use sanitized structured logging.

Avoid raw customer PII in logs.

Review observability sampling and retention against provider limits.

Prepare warning thresholds and incident actions.

Do not create a paid monitoring subscription.

Keep actual external alert delivery disabled until approved and verified.

## 73. STAGING AND PRODUCTION APPROVAL SEQUENCE

Create an explicit dependency-ordered activation matrix.

Suggested sequence:

1. Final local security acceptance.
2. Owner-approved domain and account decisions.
3. Staging D1 configuration.
4. Staging API deployment.
5. Staging Access and Admin verification.
6. Staging Turnstile and synthetic enquiry tests.
7. Approved staging media configuration.
8. Staging encrypted backup and restoration.
9. Legal and privacy approvals.
10. Production infrastructure configuration.
11. Production API and Admin verification.
12. Individual feature activation approvals.
13. AI activation approval if desired.
14. SEO and canonical origin approval.
15. Official public launch.

Allow optional capabilities to remain disabled if they are not safe, approved or operationally necessary.

Document dependencies clearly.

Do not make optional AI activation a mandatory condition for a basic website launch.

Do not allow incomplete gates to be hidden by a general launch approval.

## 74. ROLLBACK AND EMERGENCY DISABLE PROCEDURES

Prepare operational rollback procedures for:

- Public website deployment.
- Admin deployment.
- Backend deployment.
- Feature flags.
- DNS changes.
- Database migrations.
- R2 publication.
- Enquiry intake.
- AI provider activation.
- Backup scheduling.
- Retention operations.
- Search indexing.

Requirements:

- Preserve last known good configuration.
- Record deployment and source identifiers.
- Avoid destructive database rollback.
- Keep emergency disable controls.
- Document provider-specific rollback limitations.
- Verify rollback procedures using safe local simulations where possible.

Do not automatically perform remote rollback or production restoration.

## 75. B10 AUTOMATED TESTING AND SECURITY REGRESSION

Add targeted tests for all B10.1 security corrections.

Required coverage includes:

- Expired reconciliation ledger rejection.
- Future-dated ledger rejection.
- Wrong-environment ledger rejection.
- Replay and anti-rollback protection.
- Separate authorization signing trust.
- Inactive Owner rejection.
- Editor-only recovery rejection.
- Historical role mismatch.
- Forensic restore assurance protection.
- Missing provider usage evidence rejection.
- Execution-time budget ceilings.
- Unsafe build output path rejection.
- Dangling symlink and cleanup protection.
- Stale 401 response isolation.
- Cross-session data isolation.
- Generated artifact tracking checks.
- Production configuration validation.
- Remote deployment refusal when not approved.
- Unsafe CORS rejection.
- Development bypass rejection.
- Preview indexing protection.
- Correct route metadata and status codes.
- Secret and private artifact exclusion.

Execute real tests.

Do not count proposed or documentation-only tests as passed.

## 76. COMPLETE CROSS-PHASE VERIFICATION

Execute all applicable existing and new checks:

- Worker type generation.
- Worker typecheck.
- Worker automated tests.
- Admin typecheck.
- Admin automated tests.
- Admin production build.
- Negative production dev-auth build.
- Root typecheck.
- Root automated tests.
- Root production build.
- Backup tooling typecheck.
- Backup automated tests.
- B09 and B10 security regression tests.
- B04–B09 E2E suites.
- Dedicated B10 E2E suite or equivalent reproducible integration tests.
- All 58 baseline public routes.
- SEO verification.
- Accessibility verification.
- Performance audit.
- Dependency security audits.
- Public/Admin/backup confidentiality checks.
- Root and backend Wrangler dry-runs.
- Admin deployment configuration dry-run where implemented.
- Default populated development-state preservation.
- All production activation flag checks.

Preserve existing CI jobs and add justified B10 release validation.

Do not add unauthorized remote deployment steps to CI.

Report actual commands, counts, exit codes and limitations.

## 77. REQUIRED B10 DOCUMENTATION

Create or update the following 24 documents:

1. docs/B10-IMPLEMENTATION-REQUIREMENTS.md
2. docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md
3. docs/B10-FINAL-SECURITY-ACCEPTANCE-REPORT.md
4. docs/B10-REQUIREMENTS-TRACEABILITY-MATRIX.md
5. docs/B10-PRODUCTION-ARCHITECTURE.md
6. docs/B10-FREE-TIER-VERIFICATION-REPORT.md
7. docs/B10-OWNER-APPROVAL-REGISTER.md
8. docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md
9. docs/B10-PRODUCTION-DEPLOYMENT-RUNBOOK.md
10. docs/B10-DOMAIN-DNS-TLS-GUIDE.md
11. docs/B10-D1-PROVISIONING-AND-MIGRATION-GUIDE.md
12. docs/B10-R2-SCREENING-AND-ACTIVATION-GUIDE.md
13. docs/B10-ZERO-TRUST-ADMIN-DEPLOYMENT-GUIDE.md
14. docs/B10-TURNSTILE-AND-ENQUIRY-ACTIVATION-GUIDE.md
15. docs/B10-OCI-BACKUP-ACTIVATION-GUIDE.md
16. docs/B10-AI-PRODUCTION-ACTIVATION-GUIDE.md
17. docs/B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md
18. docs/B10-SEO-PRERENDERING-AND-INDEXING-REPORT.md
19. docs/B10-ACCESSIBILITY-AND-PERFORMANCE-REPORT.md
20. docs/B10-MONITORING-AND-INCIDENT-RESPONSE-GUIDE.md
21. docs/B10-ROLLBACK-RUNBOOK.md
22. docs/B10-TEST-EXECUTION-REPORT.md
23. docs/B10-OWNER-EXECUTION-CHECKLIST.md
24. docs/B10-FINAL-RELEASE-READINESS-REPORT.md

Update relevant existing documentation instead of maintaining contradictory policies.

Map all 80 specification sections to implementation evidence, tests, operational procedures or explicit external approval gates.

Keep all internal documentation outside public and Admin static build output.

## 78. B10-A FINAL COMPLETION REPORT

Return a consolidated factual report containing:

1. Verified starting repository baseline.
2. Full 80-section specification persistence.
3. B10.1–B10.10 local implementation status.
4. Separate remote activation status.
5. Final B09 reconciliation ledger corrections.
6. Actual Owner reauthorization protections.
7. Separate authorization signing authority.
8. Restore assurance corrections.
9. Remote backup budget authorization controls.
10. Generated artifact repository hygiene.
11. Admin session race corrections.
12. Filesystem and build output safeguards.
13. Dependency security results.
14. Production configuration validator.
15. Final hostname architecture.
16. Domain approval status.
17. DNS/TLS preparation.
18. D1 deployment preparation.
19. Migration and baseline seed verification.
20. R2 and malware screening readiness.
21. API deployment preparation.
22. Admin and Zero Trust preparation.
23. Turnstile integration readiness.
24. Enquiry activation prerequisites.
25. Notification delivery readiness.
26. CMS and pricing activation prerequisites.
27. OCI backup readiness.
28. Encryption and authorization key custody plan.
29. Restore and recovery activation requirements.
30. AI activation readiness.
31. Legal and privacy approval status.
32. Cookie and analytics inventory.
33. SEO and prerendering implementation.
34. HTTP response status verification.
35. Accessibility results.
36. Performance results.
37. Monitoring and alerting preparation.
38. Rollback procedures.
39. Actual security regression test counts.
40. Full cross-phase regression results.
41. Actual Wrangler dry-run results.
42. Public/Admin/backup confidentiality evidence.
43. Free-tier research and account-specific limitations.
44. Remaining external Owner actions.
45. Remaining production blockers.
46. Complete requirements traceability.
47. Documentation and checkpoint status.
48. GitHub synchronization readiness.
49. Exact next Owner-authorized remote activation task.

Use one of these verdicts:

`READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION — B10-A COMPLETE`

or:

`NOT READY — REMAINING LOCAL IMPLEMENTATION BLOCKERS`

Never use a production launch verdict when actual remote deployment and launch verification remain incomplete.

## 79. STRICT STOP CONDITIONS

During B10-A, do not:

- Restart B01–B09 unnecessarily.
- Redesign the approved public website.
- Change official branding.
- Invent company registration details.
- Invent an official domain.
- Purchase a domain.
- Modify actual DNS.
- Provision actual Cloudflare D1 resources.
- Provision actual Cloudflare R2 resources.
- Create actual Access applications.
- Create actual Turnstile widgets.
- Create an OCI account.
- Provision OCI compute or storage.
- Register actual production credentials.
- Execute remote database migrations.
- Deploy the backend remotely.
- Deploy the Admin Console remotely.
- Transfer real customer data.
- Execute real remote backups.
- Execute remote restoration.
- Activate customer enquiry processing.
- Activate public media upload services.
- Enable real AI inference.
- Publish unapproved prices.
- Publish draft legal policies.
- Activate tracking scripts.
- Enable production indexing.
- Submit Search Console verification.
- Activate scheduled remote backups.
- Activate automatic remote retention.
- Upgrade any paid plan.
- Automatically push or merge GitHub changes.
- Rewrite Git history.
- Automatically trigger B10-B.
- Fabricate test evidence.

Suggested commit message after verified B10-A completion:

`feat(production): finalize security gates, deployment readiness and launch preparation`

The Owner must review source changes and synchronization readiness before pushing.

## 80. MANDATORY SPECIFICATION CONSOLIDATION AND FINAL EXECUTION

This is the final continuation part of the B10-R1 master specification.

The actual workspace inspection confirmed that Sections 1–30 are already preserved in Part 1 and Sections 31–55 are already preserved in Part 2.

Read all three persisted files:

- docs/B10-REQUIREMENTS-PART-01.md — Sections 1–30.
- docs/B10-REQUIREMENTS-PART-02.md — Sections 31–55.
- docs/B10-REQUIREMENTS-PART-03.md — Sections 56–80.

Consolidate the actual complete specification into:

`docs/B10-IMPLEMENTATION-REQUIREMENTS.md`

Verify:

- Exactly 80 numbered requirements sections.
- No missing section numbers.
- No duplicate governing section numbers.
- No truncated Section 5.
- No truncated Section 80.
- No placeholder substitutes.
- No invented missing requirements.
- Complete final execution instructions.
- All stop conditions preserved.

Do not count numbered sublists as governing specification sections.

Do not claim the complete document exists unless it actually exists.

If any section is genuinely unavailable, identify its exact number rather than inventing its content.

Create:

`docs/B10-BACKEND-IMPLEMENTATION-CHECKPOINT.md`

Initialize:

- Requirements revision: B10-R1 Consolidated Edition.
- Total requirements: 80.
- Starting baseline: e35a0ca6de2556915be30bf5e645aae0f618defc.
- B09-R2 local engineering acceptance: complete.
- Latest verified baseline CI: successful.
- Current phase: B10-A.
- Current stage: B10.1.
- Remote activation authorization: not granted.
- Production launch authorization: not granted.
- Paid infrastructure authorization: not granted.
- Exact next executable local task.

Track all ten implementation stages:

- B10.1 — Final security corrections and release gates.
- B10.2 — Domain, DNS and TLS preparation.
- B10.3 — Production D1 architecture and deployment preparation.
- B10.4 — R2 and secure media activation preparation.
- B10.5 — Zero Trust and private Admin deployment preparation.
- B10.6 — Turnstile and enquiry activation preparation.
- B10.7 — OCI backup and disaster recovery activation preparation.
- B10.8 — Controlled live AI activation preparation.
- B10.9 — Legal, SEO, accessibility and performance acceptance.
- B10.10 — Release readiness, launch and operational monitoring.

Track local implementation separately from remote activation.

After successfully verifying the complete specification and checkpoint:

1. Begin B10.1 final security corrections.
2. Verify actual source changes.
3. Complete all authorized local B10-A preparation.
4. Prepare B10.2–B10.10 remote runbooks and approval gates.
5. Perform full local regression testing.
6. Persist checkpoints continuously.
7. Produce the consolidated 49-point B10-A completion report.
8. Stop before any actual remote activation.

Do not wait for remote resource credentials to complete independent local engineering tasks.

Do not repeatedly return acknowledgments instead of actual implementation after consolidation succeeds.

If interrupted by usage limits, recover from persisted files.

Do not restart completed phases.
