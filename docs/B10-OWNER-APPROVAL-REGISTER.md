# Suvra Technologies — B10 Owner Approval Register

**Policy**: Every production resource, billing-impacting action, legal transition, and feature activation requires explicit **Owner (`Ravi Ranjan`) authorization** before moving from local readiness into remote `B10-B` execution. General approval never bypasses incomplete prerequisite gates.

**B10-B.4 Owner Decision Recorded (`2026-12-15`)**:
- The Owner explicitly decided to **defer purchasing a custom domain** under the `ZERO-COST FIRST` policy and continue temporarily on the verified Cloudflare `suvratech.workers.dev` subdomain (`Account ID: 98f006bee4385d7eb9111708b291723f`).
- **Scope Boundary**: Deferring a custom domain does **NOT** waive `GATE-03` (Zero Trust Access application binding), `GATE-04` (Turnstile verification), `GATE-05` (Legal & Privacy counsel approval), `GATE-06` (production D1/Worker isolation), `GATE-07`/`08`/`09`/`10`/`11`/`12`, or `GATE-13`. A temporary `workers.dev` production deployment (`restricted_workers_dev_deployment`) is **not** equivalent to an unrestricted custom-domain production launch (`production_custom_domain_activation`).
- **Live Public Website Preserved**: `www` (`https://www.suvratech.workers.dev`) remains deployed and untouched via its existing GitHub-connected Cloudflare pipeline.

**B10-B.4-R1 Remediation Recorded (`2026-12-16`)**:
- Hardened staging bootstrap (`workers/bootstrap/inert-worker.ts` + `scripts/guarded-staging-bootstrap.mjs`) to enforce fail-closed HTTP `503` inert slots until Access (`Suvra-Owner-Only`) and staging secrets are verified.
- Hardened production D1 migration (`scripts/guarded-d1-migrate.mjs`) and initialization (`workers/suvra-api/scripts/init-db.ts`) to require verified Ed25519 signatures, bound account/database/migration hashes, operation-specific authorization, and anti-replay protection (no boolean flags accepted).
- Hardened `workers/suvra-api/wrangler.jsonc` (`RATE_LIMITER` binding + explicit remote staging non-secret `vars`), `apps/admin/worker/index.ts` (fail-closed `x-dev-auth-email` stripping even when env unset, `Referrer-Policy: no-referrer`, HTML `Cache-Control: no-store`), and `scripts/validate-production-release.mjs` / `scripts/guarded-deploy.mjs` (`--api-env-file` split secret boundary enforcement).

---

## Verified Remote Cloud Resource State (`2026-12-16`)

| Resource | Exact Verified Value / State | Current Cutover Status |
|---|---|---|
| **Cloudflare Account** | `98f006bee4385d7eb9111708b291723f` (`suvratech.workers.dev`, Workers Free, Durable Objects Free, Zero Trust Free active; Account-wide Access OFF) | `VERIFIED (KEEP ACCOUNT-WIDE ACCESS OFF)` |
| **Live Public Website** | Worker `www` (`https://www.suvratech.workers.dev`, GitHub-connected) | `DEPLOYED — DO NOT ALTER` |
| **Staging D1** | `suvra-d1-staging` (`03a93673-b1ba-4b0e-8c64-c45e8660e2ac`, binding `DB`) | `MIGRATED & INITIALIZED REMOTELY` (`6` migrations, `22` app tables, `14` unpublished INR pricing rows, `ai_backend_enabled = 0`, `0` enquiries, `0` Admin identities — **do NOT reset or re-apply**) |
| **Production D1** | `suvra-d1-production` (`5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`, binding `DB`) | `PROVISIONED EMPTY (UNMIGRATED)` — gated behind staging verification, OCI backup readiness & signed Ed25519 evidence |
| **Zero Trust Team & Policy** | Team `https://suvratech.cloudflareaccess.com`; Reusable policy `Suvra-Owner-Only` (`58d30394-d397-4823-9043-a063ef716c15`, Allow `thedreamjob11@gmail.com`, 24h) | `POLICY PROVISIONED — NOT YET ATTACHED TO ANY ACCESS APP` |
| **Turnstile** | Production widget `suvra-turnstile-production` for `www.suvratech.workers.dev` (Managed, Pre-clearance Disabled; secret rotated). Staging widget not yet created. | `PROD WIDGET PROVISIONED; STAGING WIDGET PENDING` |
| **Isolated Staging & Admin/API Workers** | `suvra-staging`, `suvra-api-staging`, `suvra-admin-staging`, `suvra-api-prod`, `suvra-admin-prod` | `CONFIGURED LOCALLY ONLY — NOT YET DEPLOYED OR ACCESS-ATTACHED` |

---

## Governance & Gate Matrix

| Gate ID | Capability / Action | Prerequisites | Required Owner Env / Ledger Proof | Current State (`2026-12-15`) |
|---|---|---|---|---|
| **GATE-01** | Code Review & GitHub Synchronization | Clean `lint`, `build`, `test`, `audit`, E2Es, dry-runs | Owner reviews diff & manually pushes | `READY FOR OWNER REVIEW` |
| **GATE-02** | Custom Domain Purchase & Future Domain Migration | Legal entity confirmation, registrar selection | Custom DNS zone + DNSSEC + Strict TLS (`CUSTOM_DOMAIN_MIGRATION_APPROVED=true`) | `DEFERRED BY OWNER — TEMPORARY WORKERS.DEV APPROVED FOR ISOLATED INFRA` |
| **GATE-03** | Staging `workers.dev` Infrastructure (`suvra-staging`, `suvra-api-staging`, `suvra-admin-staging` + Access) | Provisioned `suvra-d1-staging` (done) + Access App attached to `Suvra-Owner-Only` (`58d30394-...`) | `OWNER_REMOTE_ACTIVATION_APPROVED=true` + `OWNER_WORKERS_DEV_DEFERRAL_APPROVED=true` + distinct Staging `CLOUDFLARE_ACCESS_AUD` | `D1 READY — WORKER DEPLOY & ACCESS APP ATTACHMENT AWAITING OWNER` |
| **GATE-04** | Staging Turnstile & Synthetic Enquiry Verification | GATE-03 + dedicated Staging Turnstile widget (`suvra-staging.suvratech.workers.dev`) | Confirmed staging `/api/enquiries` + `/api/admin/*` triage + synthetic cleanup | `STAGING TURNSTILE WIDGET PENDING OWNER` |
| **GATE-05** | Legal & Privacy Policy Approval (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`) | Indian legal counsel review + confirmed legal entity/CIN/GSTIN (if any) | Signed-off dates + `LEGAL_PRIVACY_APPROVED=true` | `PENDING COUNSEL & OWNER (NOT WAIVED BY WORKERS.DEV DEFERRAL)` |
| **GATE-06** | Production D1, `suvra-api-prod` & `suvra-admin-prod` Cutover (Restricted `workers.dev` or Custom Domain) | GATE-03, Staging verification, Backup readiness (`GATE-10`), Access App on `suvra-admin-prod` + `/api/admin/*` | Distinct prod UUID (`5cb0baf1-...`), distinct prod Access `AUD`, `OWNER_REMOTE_MIGRATION_APPROVED=true`, `OWNER_REMOTE_ACTIVATION_APPROVED=true` | `PROD D1 EMPTY — STAGING, BACKUP & ACCESS GATES PENDING` |
| **GATE-07** | Public Enquiry Processing (`ENABLE_ENQUIRY_INTAKE=true`) | GATE-05 (Privacy Notice) + GATE-04 (Turnstile) + Founder notification verified | `ENABLE_ENQUIRY_INTAKE=true`, `VITE_ENABLE_ENQUIRY_API=true`, `LEGAL_PRIVACY_APPROVED=true` | `DISABLED (FAIL-CLOSED)` |
| **GATE-08** | Public CMS & INR Pricing Publication (`ENABLE_PUBLIC_CMS_API`, `ENABLE_PRICING_PUBLICATION`) | Approved editorial/INR records in D1 (`isPublished=true`) | `OWNER_CMS_APPROVED=true`, `OWNER_PRICING_APPROVED=true` | `DISABLED (FAIL-CLOSED — 14 INR ROWS UNPUBLISHED)` |
| **GATE-09** | R2 Storage & Malware Screening Activation (`ENABLE_MEDIA_STORAGE=true`) | Cloud R2 account verification + external webhook screening service verified | `MEDIA_SCREENING_MODE=external_webhook` + `OWNER_MEDIA_ACTIVATION_APPROVED=true` | `DISABLED (FAIL-CLOSED)` |
| **GATE-10** | OCI Backup Tenancy & Remote Staging Backup (`BACKUP_REMOTE_ENABLED=true`) | Always Free home region + ₹1 budget alert + separate signing key custody + ledger export | `BACKUP_REMOTE_PROVIDER_APPROVED=true` | `DISABLED (LOCAL ONLY)` |
| **GATE-11** | Scheduled Backups & Retention Pruning (`BACKUP_SCHEDULE_ENABLED`, `BACKUP_RETENTION_ENABLED`) | Passing staging remote backup + isolated restore drill + 14-day audit | Separate explicit Owner sign-off per flag | `DISABLED (LOCAL ONLY)` |
| **GATE-12** | Controlled Live Workers AI (`ENABLE_ASSISTANT_AI=true`) | GATE-05 (AI disclosure) + Model cost check (`@cf/meta/llama-3.1-8b-instruct-fp8-fast`) + staging Neuron verification | `OWNER_AI_ACTIVATION_APPROVED=true` + `LEGAL_AI_DISCLOSURE_APPROVED=true` | `DISABLED (FAQ ONLY)` |
| **GATE-13** | Public Indexing & Custom-Domain Search Activation (`ALLOW_INDEXING=true`) | Live `www.suvratech.workers.dev` GSC allowlist preserved; custom-domain cutover requires GATE-02 + GATE-05 | `OWNER_INDEXING_APPROVED=true` + `LEGAL_PRIVACY_APPROVED=true` (staging stays strictly `noindex`) | `WWW GSC FIX ACTIVE; STAGING NOINDEX LOCKED; CUSTOM DOMAIN DEFERRED` |
