# Backend Compliance Gates — Suvra Technologies

**Document Class**: Mandatory Engineering & Legal Release Gate  
**Applies To**: Any future activation of Cloudflare Workers + Hono, Cloudflare D1, Cloudflare R2, Cloudflare Turnstile, Cloudflare Web Analytics, Workers AI (`VITE_ENABLE_ASSISTANT_AI="true"`), Payment Gateways (e.g., Razorpay), or Oracle Cloud Infrastructure (OCI) backups.  
**Core Rule**: **Do NOT deploy any dynamic feature or tracking script to production until every corresponding compliance gate below is verified complete.**

---

## Gate 1 — Before Activating `POST /api/enquiries` (Cloudflare Workers + Hono + D1)

1. **Inline Notice & Explicit Consent Checkbox**:
   - Enquiry forms (`ContactPage.tsx`, `MultiStepEnquiryForm.tsx`) must present clear notice text linking to `/privacy-policy`, confirming exact collection purpose, recipient (`Suvra Technologies`), and withdrawal channel (`ofclsuvratech@gmail.com`).
   - Persist server-side `consentVersion`, `consentTimestampUtc`, and `sourceRoute` alongside enquiries in D1 (`dpdp`-aligned consent audit trail).
2. **Bot Protection & Rate Limiting**:
   - Enforce **Cloudflare Turnstile** verification server-side inside Hono prior to D1 writes; disclose Turnstile processing cleanly in Privacy Policy & Cookie/Storage Policy **before** launch.
3. **Data Minimization & Validation**:
   - Enforce strict Zod schemas rejecting oversize strings, malformed emails/phones, and unexpected extra JSON keys. Never log raw PII payloads (`name`, `email`, `phone`, `description`) in plaintext console/worker logs.
4. **Automated Retention Cron**:
   - Implement scheduled D1 purge/anonymization cron for unconverted enquiries past the approved retention period (`PROPOSED_RETENTION_DEFAULTS` in `src/db/repositories/retention.ts` defines a `365`-day engineering default pending formal Owner & Legal sign-off; see `docs/DATABASE-DATA-INTEGRITY-AND-RETENTION.md`).
5. **Sync Public Privacy Policy**:
   - Update `src/data/legalPolicies.ts` (`privacy-policy` Sections 02, 04, 08, 10, 13) prior to production deployment so visitors never read outdated "no server database" language once D1 is live. *(Note: Phase B04 implements the local D1 intake pipeline, inline Privacy Notice, separate `processing_consent` / `marketing_consent`, `enquiry_notifications` outbox, and bounded retention locally; public intake remains disabled by default via `ENABLE_ENQUIRY_INTAKE="false"` and `VITE_ENABLE_ENQUIRY_API="false"` until formal Founder & Legal Counsel sign-off.)*

---

## Gate 2 — Before Enabling Live AI (`VITE_ENABLE_ASSISTANT_AI="true"` / `/api/chat`)

1. **Clear AI Disclosure**: Inform users visibly inside `SuvraAssistant.tsx` when responses originate from a live AI model rather than the offline FAQ engine.
2. **Pre-Request Privacy Boundary**: Instruct users never to submit passwords, financial credentials, Aadhaar/PAN, health records, or confidential client trade secrets in chat.
3. **Zero Silent Cross-Border Training**: Configure model provider / Workers AI settings to disable model training on customer chat inputs wherever available, and disclose exact inference providers + retention (`ephemeral vs logged`) in `/privacy-policy`.
4. **Hallucination & Commercial Guardrail**: Preserve server-side prompt isolation ensuring the assistant never invents unpublished INR prices, fake legal guarantees, or unauthorized SOW commitments.

---

## Gate 3 — Before Adding Any Analytics, Pixels, or Non-Essential Cookies

1. **Consent-Before-Execution**:
   - Non-essential analytics (e.g., GA4, Meta Pixel, behavioral session replay) must **not** load on initial page paint before user opt-in where consent is legally required.
   - Prefer cookie-free privacy-respecting metrics (or Cloudflare Web Analytics with transparent disclosure in `/cookie-policy`).
2. **Exact Cookie Inventory Table**:
   - Update `/cookie-policy` (`src/data/legalPolicies.ts`) with exact cookie/storage names, providers, purposes, and expiry windows prior to deployment.
3. **Zero Dark Patterns**: Provide balanced `Accept` / `Manage` / `Reject Optional` choices without pre-ticked optional boxes.

---

## Gate 4 — Before Integrating Online Payment Checkout or Client Portals

1. **Commercial & Entity Readiness**:
   - Confirm registered legal entity name, bank settlement account, `GSTIN` (if applicable), and counsel-signed `/refund-policy` & `/terms-and-conditions`.
2. **PCI-DSS Isolation**:
   - Never collect, transmit, store, or proxy raw card numbers, CVVs, net-banking credentials, or UPI PINs inside Suvra Technologies' Workers, React state, or D1 tables. Delegate 100% of card/UPI capture to PCI-DSS compliant hosted checkout/SDK flows and verify webhook HMAC signatures server-side.
3. **Duplicate Deduction & Failed-Payment Ledger**:
   - Implement idempotency keys on payment order creation, webhook-backed reconciliation in D1, and clear `/refund-policy` Section 09/10 disclosure showing exact gateway reversal channels & RBI/network settlement timelines.
4. **Update Refund Policy Disclosures**:
   - Replace pre-checkout disclosures in `src/data/legalPolicies.ts` (`refund-policy`) with live gateway name, accepted Indian payment methods (`UPI`, `NEFT/RTGS`, `Cards`, `NetBanking`), and invoice receipts.

---

## Gate 5 — Before Storing Client Files (`Cloudflare R2`) or Off-Site Backups (`OCI`) in Cloud

1. **Signed DPA & Access Isolation**: Execute the internal Data Processing Agreement addendum (`CLIENT-CONTRACT-FRAMEWORK.md`) whenever R2/OCI holds Client end-user personal data or `private_attachments` files.
2. **External Malware Screening & Metadata Handling**: Phase B06 implements local quarantine uploads, magic/dimension validation, `synthetic_local` testing, Owner-only `60s` private download tokens, and immediate public media withdrawal, while locking `staging`/`production` to `MEDIA_SCREENING_MODE="fail_closed_unconfigured"`. Before enabling `ENABLE_MEDIA_STORAGE="true"` outside local dev, integrate an approved external malware scanner, supply a >=32-char `MEDIA_SIGNING_SECRET`, and strip sensitive EXIF metadata prior to upload.
3. **Zero Public Buckets for Private Files**: Enforce private R2 bucket isolation (`PRIVATE_ATTACHMENTS_BUCKET`), short-TTL signed tokens (`120s` upload / `60s` download), strict MIME/byte limits (`standard_only` tier), and server-side Zero Trust Owner RBAC checks (`/api/admin/media*`).
4. **Encrypted Cross-Region Backups & Breach Runbook**: Encrypt OCI/D1 backup dumps at rest; document two distinct Indian incident reporting tracks: (a) **CERT-In Directions (2022, active today)** requiring **6-hour** reporting for covered cyber security incidents, and (b) **DPDP Act, 2023 Sec. 8(6) & DPDP Rules, 2025 Rule 7 (commencing May 13–14, 2027)** requiring intimation **"without delay"** to DPBI and affected Data Principals plus a **detailed report within 72 hours**, coordinated with legal counsel.
5. **Audit Verification**: Verify `bun run lint`, `bun run build`, Worker `test` + `typecheck`, automated security/CI checks, and `bun scripts/verify-browser.mjs` pass after updating both backend routes and legal policy disclosures.
