# Suvra Technologies — B10 Owner Approval Register

**Policy**: Every production resource, billing-impacting action, legal transition, and feature activation requires explicit **Owner (`Ravi Ranjan`) authorization** before moving from `B10-A` (complete locally) into `B10-B`. General approval never bypasses incomplete prerequisite gates.

| Gate ID | Capability / Action | Prerequisites | Required Owner Env / Ledger Proof | Current B10-A State |
|---|---|---|---|---|
| **GATE-01** | B10-A Code Review & GitHub Synchronization | Clean `lint`, `build`, `test`, `audit`, E2Es, dry-runs | Owner reviews diff & manually pushes | `READY FOR OWNER REVIEW` |
| **GATE-02** | Custom Domain Purchase & Cloudflare DNS Onboarding | Legal entity confirmation, registrar selection | Domain DNS zone active + DNSSEC/TLS Strict | `AWAITING OWNER` |
| **GATE-03** | Staging Cloudflare Infrastructure (`suvra-d1-staging`, Staging API, Staging Access) | Account verification + Cloudflare API scopes | `OWNER_REMOTE_ACTIVATION_APPROVED=true` | `AWAITING OWNER` |
| **GATE-04** | Staging Turnstile & Synthetic Enquiry Verification | GATE-03 + Turnstile test widget | Confirmed staging `/api/enquiries` + `/admin` triage | `AWAITING OWNER` |
| **GATE-05** | Legal & Privacy Policy Approval (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`) | Indian legal counsel review + confirmed legal entity/CIN/GSTIN (if any) | Signed-off dates + `LEGAL_PRIVACY_APPROVED=true` | `PENDING COUNSEL & OWNER` |
| **GATE-06** | Production D1, API Worker & Zero Trust Admin Cutover | GATE-02, GATE-03, clean `validate:release` | Distinct prod UUIDs + `OWNER_REMOTE_ACTIVATION_APPROVED=true` | `AWAITING OWNER` |
| **GATE-07** | Public Enquiry Processing (`ENABLE_ENQUIRY_INTAKE=true`) | GATE-05 (Privacy Notice) + GATE-04 (Turnstile) + Founder notification verified | `ENABLE_ENQUIRY_INTAKE=true`, `VITE_ENABLE_ENQUIRY_API=true` | `DISABLED (FAIL-CLOSED)` |
| **GATE-08** | Public CMS & INR Pricing Publication (`ENABLE_PUBLIC_CMS_API`, `ENABLE_PRICING_PUBLICATION`) | Approved editorial/INR records in D1 (`isPublished=true`) | Explicit Owner pricing & article approval | `DISABLED (FAIL-CLOSED)` |
| **GATE-09** | R2 Storage & Malware Screening Activation (`ENABLE_MEDIA_STORAGE=true`) | Cloud R2 account verification + external webhook screening service verified | `MEDIA_SCREENING_MODE=external_webhook` + verified secrets | `DISABLED (FAIL-CLOSED)` |
| **GATE-10** | OCI Backup Tenancy & Remote Staging Backup (`BACKUP_REMOTE_ENABLED=true`) | Always Free home region + ₹1 budget alert + separate signing key custody + ledger export | `BACKUP_REMOTE_PROVIDER_APPROVED=true` | `DISABLED (LOCAL ONLY)` |
| **GATE-11** | Scheduled Backups & Retention Pruning (`BACKUP_SCHEDULE_ENABLED`, `BACKUP_RETENTION_ENABLED`) | Passing staging remote backup + isolated restore drill + 14-day audit | Separate explicit Owner sign-off per flag | `DISABLED (LOCAL ONLY)` |
| **GATE-12** | Controlled Live Workers AI (`ENABLE_ASSISTANT_AI=true`) | GATE-05 (AI disclosure) + Model cost check (`@cf/meta/llama-3.1-8b-instruct-fp8-fast`) + staging Neuron verification | `OWNER_AI_ACTIVATION_APPROVED=true` + `LEGAL_AI_DISCLOSURE_APPROVED=true` | `DISABLED (FAQ ONLY)` |
| **GATE-13** | Public Indexing & Search Console (`ALLOW_INDEXING=true`) | GATE-02 + GATE-05 + live domain verification | `OWNER_INDEXING_APPROVED=true` on custom domain (note: `https://www.suvratech.workers.dev` GSC ownership & robots fix deployed; external indexing pending) | `GSC ALLOWLIST READY / DOMAIN CUTOVER PENDING` |
