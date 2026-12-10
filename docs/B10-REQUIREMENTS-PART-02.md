## 31. CLOUDFLARE D1 ENVIRONMENT ISOLATION

Prepare separate remote D1 databases for staging and production.

Potential resource names:

- suvra-d1-staging
- suvra-d1-production

These names are proposals only.

Preserve the existing local-only D1 sentinel configuration.

Requirements:

- No local sentinel IDs in remote deployment.
- No staging/production database sharing.
- Explicit environment selection.
- Narrow deployment permissions.
- Migration inventory.
- Database readiness checks.
- Database access isolation.
- No real database provisioning during B10-A.

Document exact future configuration locations without inventing resource IDs.

## 32. DATABASE MIGRATION CUTOVER

Prepare a safe migration procedure for existing migrations 0000–0005 and any justified B10 migration.

Requirements:

- Verify migration checksums.
- Confirm target environment and database identity.
- Inspect pending migrations.
- Apply and verify against disposable local persistence first.
- Apply staging migrations only after authorization.
- Verify schema, indexes and foreign keys.
- Prepare pre-migration recovery points for populated databases.
- Document rollback and forward-fix procedures.

Do not assume a schema rollback is safe simply because a reverse SQL statement exists.

Never reset or delete a production database to obtain a clean baseline.

Do not execute remote migrations during B10-A.

## 33. PRODUCTION BASELINE SEEDING

Prepare an explicitly authorized, idempotent production baseline seeding procedure.

Preserve intended baseline:

- Fourteen unpublished INR pricing configurations.
- Numeric starting prices remain NULL unless approved.
- Four baseline articles.
- Four clearly labeled concept case studies.
- Twenty approved baseline knowledge entries where applicable.
- AI backend disabled.

Do not seed:

- Synthetic customer enquiries.
- Test attachments.
- Synthetic administrative identities.
- Fake testimonials.
- Fake clients.
- Fake commercial metrics.
- Unapproved prices.
- Unverified client authorizations.

Owner identity bootstrap must use a separate authorized procedure.

Verify seed repeatability and non-overwriting behavior.

## 34. D1 FREE-TIER AND QUERY PERFORMANCE

Inspect actual repository query patterns.

Evaluate:

- Indexed enquiry queries.
- Bounded pagination.
- CMS publication queries.
- Revision history queries.
- Media lookup queries.
- AI budget transactions.
- Admin overview aggregates.
- Audit filtering.
- Retention operations.

Estimate rows read and written under representative synthetic workloads.

Avoid unbounded scans.

Account for indexes and write amplification where applicable.

Prepare usage warning thresholds.

Do not promise zero cost based only on total HTTP request counts.

Document provider limits and remaining representative-load testing requirements.

## 35. API WORKER DEPLOYMENT PREPARATION

Preserve isolated backend Worker:

`workers/suvra-api/`

Prepare environment-specific deployment instructions for:

- Default local.
- Staging.
- Production.

Preserve:

- Hono.
- TypeScript.
- Zod validation.
- Existing response envelopes.
- PII-safe logging.
- Rate limiting.
- JWT verification.
- RBAC.
- Idempotency.
- Readiness endpoints.
- Existing feature flags.

Keep unintended workers.dev and preview routes disabled for protected backend surfaces.

Verify current provider preview URL behavior independently.

Do not expose the production API through an unprotected alternative hostname.

Do not deploy remotely during B10-A.

## 36. API NETWORK TRUST AND ORIGIN SECURITY

Define exact allowed public and Admin origins.

Requirements:

- Explicit allowlists.
- No wildcard credentialed CORS.
- Safe preflight handling.
- Server-side authorization independent of CORS.
- Correct Origin validation on state-changing requests.
- CSRF protections.
- HTTPS-only production API access.
- No development bypass outside local environments.
- Safe handling of missing or malformed Origin headers.

Do not rely on frontend hiding of privileged routes.

Ensure unauthenticated callers cannot access protected API data through direct requests.

Verify public and protected paths independently.

## 37. API HEALTH, VERSION AND READINESS

Review existing:

- GET /api/health
- GET /api/version
- GET /api/ready

Update release metadata consistently where justified.

Distinguish liveness from dependency readiness.

Public health responses must not disclose:

- Credentials.
- Database identifiers.
- Internal account IDs.
- Private bucket names.
- Administrative identities.
- Detailed internal errors.

Readiness must accurately identify unconfigured mandatory dependencies.

Feature-disabled services must remain distinguishable from failed services.

Do not report production readiness while required bindings are absent.

## 38. RATE LIMITING AND ABUSE PROTECTION

Review existing public and administrative rate limits.

Prepare actual provider binding configuration where appropriate.

Requirements:

- Enquiry abuse protection.
- Chat request limits.
- Admin request controls.
- Upload initialization limits.
- Export operation limits.
- Bounded body sizes.
- Safe client IP handling.
- No unnecessary raw IP storage.
- Sanitized rate-limit logging.
- Fail-closed behavior where security-sensitive dependencies are unavailable.

Do not assume a distributed provider rate limiter is globally precise unless documented.

Preserve D1-backed atomic AI budget controls.

Test burst traffic and bypass attempts using synthetic local requests.

## 39. R2 PRIVATE STORAGE PROVISIONING PLAN

Prepare separate staging and production bucket configuration for:

- Public CMS media.
- Private attachments.

Despite its logical name, the public CMS media bucket should remain privately managed, with approved public delivery mediated through application authorization rules.

Use Standard storage tier only unless separately approved.

Do not enable unrestricted public bucket URLs.

Require:

- Environment-specific bucket names.
- Narrow credential scopes.
- Documented lifecycle policies.
- Verified storage limits.
- Secure object naming.
- No public private-attachment listing.

No actual R2 provisioning during B10-A.

## 40. MEDIA SCREENING AND METADATA SECURITY

Preserve B06 quarantine-first media processing.

Remote media activation remains blocked until an approved scanner exists.

Requirements:

- Structural file validation.
- MIME and magic-byte verification.
- Byte-size limits.
- Malware screening.
- Image metadata handling.
- Sensitive EXIF removal where required.
- Safe image decoding or re-encoding where justified.
- Private PDF handling.
- Screening result authenticity.
- Fail-closed behavior on scanner timeout or failure.
- Approved publication workflow.

Do not treat file extensions or MIME checks as malware screening.

Do not send customer files to public malware-analysis services without privacy and contractual approval.

Evaluate free local or self-hosted screening options without provisioning compute.

If no safe feasible scanner is available, keep remote media uploads disabled.

## 41. MEDIA TOKEN AND DELIVERY VERIFICATION

Preserve:

- Upload token TTL: 120 seconds.
- Private download token TTL: 60 seconds.
- Images: maximum 5 MiB under the existing policy.
- Private documents: maximum 10 MiB under the existing policy.

Verify actual source limits.

Require strong production signing secrets.

Test:

- Token expiry.
- Signature tampering.
- Scope substitution.
- Object-key substitution.
- Owner authorization.
- Editor denial.
- Revoked media.
- Withdrawn media.
- Quarantine isolation.
- Public approved-media delivery.
- Private attachment confidentiality.

Never publish restored or uploaded media solely because the underlying R2 object exists.

## 42. ADMIN CONSOLE DEPLOYMENT ARCHITECTURE

Preserve:

`apps/admin/`

`dist-admin/`

Prepare an isolated Admin hosting configuration, separate from public www.

Requirements:

- Independent build.
- Independent deployment target.
- Protected hostname.
- No public Admin route leakage.
- No production development-auth code.
- No public source maps.
- No embedded private API credentials.
- Nonindexable responses.
- Restrictive cache policy.

Prefer protected same-origin API access through a narrowly designed gateway or equivalent architecture.

If cross-origin API access is used, verify actual Cloudflare Access cookie and audience behavior.

Do not assume that protecting the Admin frontend automatically protects the API.

Do not deploy the Admin Console remotely.

## 43. CLOUDFLARE ZERO TRUST ACCESS PREPARATION

Prepare an explicit Owner-executable Access configuration runbook.

Cover:

- Access organization/team configuration.
- Approved identity provider.
- Application hostname.
- Application audience.
- Allowed identity policies.
- Session duration.
- Multi-factor authentication where available.
- Logout behavior.
- Identity revocation.
- Emergency recovery.
- Service token handling where genuinely required.

Keep the initial user population small and within verified free eligibility.

Do not create broad bypass policies.

Do not embed Access service token secrets in browsers.

Actual Access setup requires Owner authorization.

## 44. SERVER-SIDE JWT AND RBAC ACCEPTANCE

Preserve cryptographic JWT verification.

Verify:

- Trusted issuer.
- Expected audience.
- Signature validity.
- Expiration.
- Applicable not-before constraints.
- Trusted key retrieval.
- Persistent identity lookup.
- Active identity requirement.
- Exact role and permission checks.

Do not trust an email header without a valid authenticated assertion.

Preserve Owner/Editor boundaries.

Test:

- Missing token.
- Expired token.
- Wrong audience.
- Invalid signature.
- Unrecognized identity.
- Deactivated identity.
- Insufficient permission.
- Owner-only backup readiness.
- Owner-only private download.
- Editor draft restrictions.

Do not weaken JWT validation to simplify local recovery or remote deployment.

## 45. ADMINISTRATIVE IDENTITY BOOTSTRAP

Prepare a controlled initial Owner bootstrap procedure.

Use verified Owner identity evidence supplied through an approved secure deployment channel.

Do not hardcode a real Owner identity into development bypass logic.

Requirements:

- Explicit environment.
- Exact approved identity.
- Active status.
- Approved role.
- Audited creation.
- Duplicate identity handling.
- No default passwords.
- No universal superuser bypass.
- Separate Editor onboarding.
- Safe identity deactivation.
- Emergency recovery procedure.

Do not create real administrator identities during B10-A.

Maintain synthetic example identities for testing only.

## 46. ADMIN SESSION AND REMOTE ACCEPTANCE PLAN

Prepare staging verification for actual Cloudflare Access behavior.

Test:

- Successful authentication.
- Failed authentication.
- Owner and Editor permissions.
- Session expiration.
- Forced identity revocation.
- Role changes.
- Delayed API responses.
- Logout.
- Reload after logout.
- Focus revalidation.
- Direct unauthorized API requests.
- Alternative hostname access.
- Protected HTML and static assets.

Ensure protected responses are not cached publicly.

Distinguish local simulated authentication from real remote Access verification.

No production Admin activation before successful staging acceptance.

## 47. TURNSTILE INTEGRATION AND SECRET MANAGEMENT

Review existing Turnstile integration.

Prepare separate staging and production widgets.

Requirements:

- Approved hostnames.
- Public site key only in frontend.
- Secret key only in backend secret storage.
- Mandatory server-side Siteverify validation.
- Token expiry handling.
- Replay prevention according to provider semantics.
- Expected action and hostname checks where applicable.
- Fail-closed verification.
- Safe error handling.
- Development bypass disabled remotely.

Use test keys or controlled simulations during local testing.

Do not create actual Turnstile widgets during B10-A.

## 48. CUSTOMER ENQUIRY ACTIVATION GATE

Preserve existing intake pipeline.

Before actual activation, require:

- Approved Privacy Policy.
- Approved inline notice version.
- Explicit processing consent.
- Separate optional marketing consent.
- Verified legal basis.
- Active D1 binding.
- Turnstile verification.
- Rate limiting.
- Idempotency.
- Validated notification behavior.
- Approved retention policy.
- Verified Owner/Editor administration.

Preserve:

- ENABLE_ENQUIRY_INTAKE=false.
- VITE_ENABLE_ENQUIRY_API=false.

Do not collect real customer enquiries through the backend until every gate is approved.

Keep existing clearly explained preview contact methods functional.

## 49. ENQUIRY AND CONTACT END-TO-END ACCEPTANCE

Prepare staging tests for:

- Start Project flow.
- Contact page.
- Quick contact entry point.
- Invalid input.
- Missing consent.
- Failed Turnstile.
- Duplicate submission.
- Network timeout.
- Uncertain response.
- Confirmed receipt.
- Enquiry reference code.
- Owner/Editor triage.
- CSV export restrictions.
- Privacy request handling.

Do not display successful backend submission when no durable record exists.

Do not automatically convert a failed backend request into an undisclosed third-party transmission.

Use synthetic data exclusively during B10-A.

## 50. NOTIFICATION DELIVERY PREPARATION

Inspect existing enquiry outbox and notification adapters.

Prepare a zero-cost-first notification strategy.

Requirements:

- No fake delivery success.
- Bounded retries.
- Idempotent notification processing.
- Safe destination configuration.
- Sanitized content.
- Minimal personal data.
- Operator visibility.
- Failed delivery recovery.
- Prevention of historical notification replay after restore.

Assess available approved email or other notification mechanisms.

Do not add a paid provider or send actual notifications during B10-A.

If no suitable provider exists, keep notifications honestly unconfigured and preserve secure Admin enquiry visibility.

Document whether notification availability is a mandatory launch requirement.

## 51. PRIVACY RETENTION AND DATA SUBJECT REQUESTS

Review existing privacy retention helpers and legal hold behavior.

Prepare operational procedures for:

- Access requests.
- Correction requests.
- Erasure requests.
- Consent withdrawal.
- Marketing opt-out.
- Legal holds.
- Secure deletion.
- Historical backup reconciliation.
- Retention review.

Existing 365-day enquiry retention proposal is an engineering default pending formal approval.

Do not treat it as a statutory requirement.

Scheduled retention must remain disabled until Owner and legal approval.

Do not automatically delete real records.

Ensure backup restoration cannot silently reintroduce erased personal data.

## 52. CMS AND PRICING PRODUCTION ACTIVATION

Prepare independent activation gates for:

- Public CMS API.
- Public pricing API.
- Approved media delivery.
- Article publication.
- Case-study publication.

Preserve immutable revision and approval workflows.

Maintain fourteen service categories.

Do not publish numeric service prices without Owner approval.

Use INR only under existing commercial requirements.

Do not expose unpublished drafts through:

- Public APIs.
- Prerendered HTML.
- Sitemap.
- Structured data.
- AI Assistant.
- Public frontend bundles.

Require verified client authorization before publishing actual client project evidence.

Keep all concept case studies clearly labeled.

## 53. OCI ACCOUNT AND BACKUP DESTINATION PLAN

Prepare the Owner-executable OCI onboarding procedure.

Potential future private bucket:

`suvra-encrypted-backups`

Verify:

- Actual account type.
- Always Free eligibility.
- Home-region restrictions.
- Service availability.
- Current storage allowance.
- Monthly request allowance.
- Existing account-wide usage.
- Trial expiration consequences.
- Billing and usage alerts.
- Credential recovery procedures.

Do not assume 20 GB is universally available across all account types.

Maintain internal 10 GB storage ceiling.

Do not create an OCI account, upgrade tenancy, provision compute or create a bucket during B10-A.

## 54. REMOTE BACKUP CREDENTIAL AND KEY CUSTODY

Prepare narrowly scoped source and destination permissions.

Separate where feasible:

- D1 export access.
- R2 read access.
- Backup artifact creation.
- Backup verification.
- Restore reads.
- Retention deletion.
- Recovery authorization signing.

Preserve AES-256-GCM authenticated encryption.

Preserve manifest authentication.

Keep encryption-key custody independent of backup storage.

Keep recovery authorization signing authority separate from backup encryption custody.

Require secure offline recovery-key handling.

Do not transmit real keys through AI chats.

Do not generate or commit production credentials.

## 55. BACKUP EXECUTION ENVIRONMENT AND SCHEDULING

Evaluate a suitable approved zero-cost-first execution environment.

Potential options:

- Owner-controlled local runner.
- Eligible OCI Always Free compute.
- Other explicitly approved free execution environments.

Do not assume Workers Free Cron can perform heavy export and encryption workloads.

Preserve proposed schedule:

- Daily backup at 02:00 IST.
- Equivalent 20:30 UTC on the previous date.
- Fourteen daily recovery points.
- Four weekly recovery points.
- Monthly isolated restore verification.

Preserve initial targets:

- RPO: no more than 24 hours.
- RTO: no more than four hours.

These remain targets until measured under representative remote conditions.

Keep scheduling, remote backups and remote pruning disabled.
