# Suvra Technologies — B10 Legal, Privacy, Cookie & Compliance Matrix

**Covered Sections**: 63–65  
**B10-A Status**: `ALL 4 POLICIES REMAIN DRAFT_PREVIEW (isIndexable: false, effectiveDate: null)`  
**Strict Rule**: No invented CIN, GSTIN, Udyam, corporate suffix, effective date, or counsel approval.

---

## 1. Four Legal Policy Approval Matrix (`src/data/legalPolicies.ts`)

| Document Route | Governance ID | Current Version | Outstanding External Legal / Owner Gate (`GATE-05`) |
|---|---|---|---|
| `/privacy-policy` | `SUVRA-POL-PRIVACY` | `0.2.0-draft` | Legal entity identity confirmation; IT Act 2000 (Sec 43A/SPDI Rules) & DPDP Act 2023 / Rules 2025 alignment; exact Turnstile + Cloudflare + OCI encrypted backup processor & cross-border disclosures; optional AI disclosure approval; effective date. |
| `/terms-and-conditions` | `SUVRA-POL-TERMS` | `0.2.0-draft` | Confirmed legal entity description; Indian governing law, court seat & dispute clause; Copyright Act Sec 17–19 written IP assignment alignment; liability cap review. |
| `/refund-policy` | `SUVRA-POL-REFUND` | `0.2.0-draft` | Commercial milestone principle already approved; Owner confirmation of advance %, pro-rata formula, cancellation notice window, and SOW pass-through exclusions. |
| `/cookie-policy` | `SUVRA-POL-COOKIE` | `0.2.0-draft` | Post-Turnstile/Access storage verification; pre-execution consent gate required if optional analytics are ever approved post-launch. |

- **SUVRIXA Separation**: Maintained strictly as Founder Ravi Ranjan's separate student-focused local second-hand book initiative—never represented as a Suvra Technologies subsidiary or client data processor.

## 2. Indian Privacy & Incident Compliance Boundary (Section 64)

- **Distinction Principle** (not legal advice; formal Indian legal counsel confirmation mandatory before launch):
  1. **Already in Force**: Information Technology Act, 2000 Section 43A & 72A + SPDI Rules 2011 (reasonable security practices, privacy notice, grievance officer, security incident handling; active until DPDP supersession commencement) and applicable **CERT-In Directions (28 April 2022)** (`6-hour` cyber incident reporting window for covered entities/incident categories + synchronized NTP/IST logs + 180-day ICT log retention where applicable).
  2. **Staged Commencement / Classification-Dependent**: **Digital Personal Data Protection (DPDP) Act, 2023 & DPDP Rules, 2025** staggered enforcement schedule, notice/consent rules, Data Protection Board reporting, and Significant Data Fiduciary classifications depending on commencement notifications and entity thresholds.
  3. **Engineering Controls Implemented Today (Not Sufficient Alone Without Counsel)**: Salted daily IP hashing (`IP_HASH_SALT`), zero `localStorage` PII/AI chat transcripts, consent checkbox + `ALLOWED_PRIVACY_NOTICE_VERSIONS` enforcement, Owner DPDP erasure endpoint honoring `legal_hold`, and B09 restore erasure reconciliation.

## 3. Cookie, Analytics & Browser Storage Inventory (Section 65)

| Surface | Key / Storage | Type | Purpose | Duration |
|---|---|---|---|---|
| Public Website (`www`) | `suvra-theme` | `localStorage` | Light / Dark theme preference | Persistent user UI preference |
| Public Website (`www`) | `sessionStorage` | `None` (`0` keys verified) | Not used | N/A |
| Public Website (`www`) | Cookies / Analytics / Pixels | `None` (`0` scripts verified) | Optional analytics disabled by default | N/A |
| Admin Console (`admin`) | `suvra-admin-theme` | `localStorage` | Admin light / dark theme preference | Persistent UI preference |
| Future Zero Trust (`B10-B`) | `CF_Authorization` | `HttpOnly` Access cookie | Issued by Cloudflare Access at edge on Admin login only | Access session TTL |
| Future Turnstile (`B10-B`) | Challenge token/state | Third-party challenge (`challenges.cloudflare.com`) | Strictly when enquiry form or live AI chat is enabled | Transient verification |
