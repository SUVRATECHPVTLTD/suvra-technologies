# Legal & Regulatory Compliance Research — Suvra Technologies

**Document Class**: Internal Legal & Governance Reference (Pre-Counsel Review)  
**Target Entity**: Suvra Technologies (Est. 2026 · HQ: Ramdyalu, Muzaffarpur, Bihar, India – 842002)  
**Primary Markets**: India (Bihar & Pan-India) and International B2B / B2C Service Engagements  
**Disclaimer**: This memorandum synthesizes primary Indian statutory texts and official government portals verified during Phase 4.2 preparation. It is **not** formal legal advice or certified compliance sign-off. Qualified Indian legal counsel and chartered tax advisors must review all obligations before commercial activation, entity incorporation, hiring, or policy publication.

---

## 1. Executive Summary of Applicable Legal Frameworks

| Statutory / Regulatory Regime | Official Primary Reference | Operative Status (Verified) | Key Operational Impact on Suvra Technologies |
|---|---|---|---|
| **Indian Contract Act, 1872** + **IT Act, 2000 (E-Contracts)** | `indiacode.nic.in` | **Active Today** | Valid electronic offers, proposals, MSA/SOW acceptance, consideration, free consent, limitation boundaries, and termination rules. |
| **IT Act, 2000 (Sec. 43A, 72A & SPDI Rules, 2011)** | `meity.gov.in`, `indiacode.nic.in` | **Active Until May 2027** | Reasonable security practices & sensitive personal data handling remain enforced under Sec. 43A/SPDI until DPDP Sec. 44(2) repeal takes effect; Sec. 72A (breach of lawful contract confidentiality) remains permanently active. |
| **Digital Personal Data Protection Act, 2023 & DPDP Rules, 2025** | `meity.gov.in`, `egazette.gov.in` | **Staged Commencement (Nov 2025 – May 2027)** | Phase I (Nov 2025: DPBI setup), Phase II (Nov 2026: Consent Managers), Phase III (**May 13–14, 2027**: full Data Fiduciary notice, consent, security, breach reporting, children/guardian consent, retention/erasure, and Sec. 44(2) IT Act 43A repeal). Design backend/D1 schemas DPDP-ready immediately. |
| **Consumer Protection Act, 2019 & E-Commerce Rules, 2020** | `consumeraffairs.gov.in` | **Active Today** | Prohibits unfair trade practices (Sec. 2(47)) including withholding rightful refunds or hidden fees; requires honest pricing, grievance transparency, and cannot be waived by website disclaimers (consumers retain NCH / District Commission remedies). |
| **Copyright Act, 1957 (Sec. 2(o), 2(ffc), 17, 18, 19)** | `indiacode.nic.in` | **Active Today** | Computer programmes are protected as "literary works." **Sec. 17(b)** does NOT shift first ownership to commissioning clients for software/literary works, while **Sec. 18 & Sec. 19** mandate an explicit **written, signed assignment** specifying work, rights, duration, and territory. |
| **Bihar Establishment Regulations & OSHWC Code, 2020 Transition** | `labour.bihar.gov.in`, `egazette.bihar.gov.in` | **Active Regulatory Transition (2025–2026)** | Bihar transitioned from the *Bihar Shops & Establishments Act, 1953* -> *2025 Act* -> *Bihar Shops & Establishments (Repeal) Ordinance, 2026* aligning with the central *OSHWC Code, 2020*. Verify exact Bihar Labour portal registration before hiring salaried staff or leasing physical commercial offices. |
| **CGST / IGST Act, 2017 & Rules** | `gst.gov.in`, `cbic.gov.in` | **Active Today** | ₹20 Lakh aggregate turnover registration threshold for service providers (₹10L special-category states), subject to mandatory registration exceptions (e.g., non-exempt inter-state supply, RCM, or e-commerce triggers). Chapter 99 SAC invoicing & Export of Services LUT/zero-rating rules apply post-registration. |
| **International Privacy Touchpoints (GDPR / UK GDPR / CCPA-CPRA)** | Principle-based alignment | **Contextual Upon Cross-Border Processing** | Applies where Suvra Technologies targets or processes personal data of overseas clients/end-users; addressed truthfully via DPAs, purpose limitation, minimal browser storage (`suvra-theme` only today), and pre-script consent gates. |

---

## 2. Detailed Statutory Findings & Implementation Consequences

### 2.1 Electronic Contracts & Commercial Enforceability
- **Indian Contract Act, 1872**: Section 10 requires free consent of competent parties, lawful consideration (Section 2(d)), and lawful object. Oral or vague website expectations create dispute risk when project scopes evolve.
- **Information Technology Act, 2000**:
  - **Section 4**: Grants legal recognition to electronic records accessible for subsequent reference.
  - **Section 5**: Recognizes valid electronic signatures.
  - **Section 10A**: Expressly validates contracts formed through electronic communication (proposal acceptance emails, click-accepted statements of work, or electronic sign-off records).
- **Operational Guardrail**: Every paid engagement must trace back to a written Proposal/Quotation + SOW (or MSA + SOW) explicitly recording scope boundaries, change-order mechanics, INR milestone schedule, and acceptance criteria—never relying solely on informal WhatsApp chats.

### 2.2 Privacy, Reasonable Security & Staged DPDP Act Transition (`2025–2027`)
- **Verified Timeline (`meity.gov.in` / Gazette notifications, Nov 2025)**:
  - **Phase I (Nov 13–14, 2025)**: Establishment of the Data Protection Board of India (DPBI).
  - **Phase II (Nov 2026)**: Registration and operational framework for Consent Managers.
  - **Phase III (May 13–14, 2027)**: Full enforcement of substantive Data Fiduciary duties (clear itemized notice, verifiable consent, security safeguards, mandatory breach intimation to DPBI & affected Data Principals, verifiable parental consent for children under 18, and deletion upon purpose completion unless retention is required by law). Concurrently, **Section 44(2) of the DPDP Act** repeals **Section 43A** of the IT Act, 2000 and the **SPDI Rules, 2011**.
- **Active Interim Legal Reality (Today through May 2027)**:
  - **Section 43A IT Act & SPDI Rules, 2011** remain active for body corporates handling sensitive personal data or information—requiring documented reasonable security practices, published privacy notices, and consent prior to collection/disclosure.
  - **Section 72A IT Act, 2000** is **not** repealed by the DPDP Act; it penalizes unlawful disclosure of personal information secured under a lawful contract with intent/knowledge to cause wrongful loss or wrongful gain.
- **Operational Guardrail**:
  - Publish truthful *today-state* disclosures: `localStorage` stores only `suvra-theme` (`'light' | 'dark'`), project enquiries currently build client-side `mailto:` / WhatsApp drafts in React memory without server DB storage, and Suvra AI Assistant operates in local Automated FAQ mode (`VITE_ENABLE_ASSISTANT_AI="false"`).
  - Pre-architect Cloudflare D1/Workers (`BACKEND-COMPLIANCE-GATES.md`) for full DPDP Phase III compliance from Day 1 (consent timestamp logging, erasure triggers, breach escalation runbook).

### 2.3 Consumer Protection Act, 2019 & Fair Refund Practices
- **Section 2(47) Unfair Trade Practices**: Prohibits misleading representations regarding service quality/pricing, hidden post-commitment surcharges, and arbitrary refusal to refund consideration for undelivered or deficient services.
- **E-Commerce / Digital Services Standards**: Where B2C or covered digital transactions apply, complaint acknowledgement targets (`48 hours`) and timely resolution (`~1 month` statutory benchmark) apply.
- **Statutory Remedies Cannot Be Waived**: Private website terms cannot strip Indian consumers of their statutory rights to approach the National Consumer Helpline (NCH) or District/State/National Consumer Disputes Redressal Commissions. Suvra Technologies' public Terms (`src/data/legalPolicies.ts`) explicitly preserve non-excludable mandatory statutory rights rather than using overbroad disclaimer language.

### 2.4 Intellectual Property & Custom Software Ownership (`Copyright Act, 1957`)
- Under **Sections 2(o) and 2(ffc)** of the *Copyright Act, 1957*, computer programmes, source code, databases, and tables qualify as **literary works**.
- **Critical Legal Distinction (Sections 17, 18 & 19)**:
  - Under **Section 17(c)**, an employer owns work created by a salaried employee in the course of employment (absent contrary agreement).
  - Under **Section 17(b)**, the statutory rule shifting first ownership to the commissioning party covers *photographs, paintings, portraits, engravings, and cinematograph films*—**NOT literary works or software code**.
  - Under **Sections 18 and 19** (*Assignment of copyright* and *Mode of assignment*), no assignment of copyright is valid unless it is **in writing and signed by the assignor** (or authorized agent), identifying the specific work, rights assigned, duration, and territorial extent (otherwise statutory defaults such as a 5-year term and India-only territory apply under Sec. 19).
- **Operational Guardrail**: Without an explicit written copyright assignment agreement, an independent software agency or freelance contractor legally retains first copyright ownership even after getting paid! Therefore:
  1. Both our public **Terms & Conditions** and internal **MSA / SOW / Contractor agreements** explicitly separate **Client Custom Deliverables** (assigned in writing to the client upon full settled milestone payment) from **Suvra Pre-Existing Reusable Frameworks/Utilities** (retained by Suvra Technologies, with a non-exclusive perpetual license granted to the client for their project).
  2. Contractor / freelancer onboarding requires an upfront written IP assignment & confidentiality deed before accessing client repositories.

### 2.5 Bihar Regional Compliance & GST Thresholds
- **Bihar Shops & Establishments Regulatory Evolution (`labour.bihar.gov.in` / `egazette.bihar.gov.in`)**:
  - Historically governed by the *Bihar Shops and Establishments Act, 1953*, Bihar enacted updated 2025 establishment provisions (covering establishments with 10+ workers) followed by the **Bihar Shops and Establishments (Repeal) Ordinance, 2026** aligning state establishment regulation with the central **Occupational Safety, Health and Working Conditions (OSHWC) Code, 2020**.
  - *Action Before Premises / Hiring*: Confirm active registration requirements via the Bihar Labour Department portal (`labour.bihar.gov.in`) once Suvra Technologies incorporates, hires employees, or leases dedicated office premises in Ramdyalu, Muzaffarpur or elsewhere in Bihar.
- **GST Registration & Invoicing (`gst.gov.in` / `cbic.gov.in`)**:
  - Service providers generally cross mandatory registration at **₹20 Lakh** aggregate annual turnover across India (₹10 Lakh in specified special-category states), unless triggered earlier by compulsory registration provisions (Section 24 CGST Act—e.g., non-exempt inter-state taxable supplies where threshold exemptions do not apply, reverse-charge liabilities, or e-commerce operator rules).
  - Once GST-registered, Suvra Technologies must emit compliant **Tax Invoices** quoting **Chapter 99 SAC codes** (e.g., `998313`/`998314` IT design & development services, `998315` hosting/cloud, `99836` digital marketing) exclusively in INR (`₹`) for domestic B2B/B2C billing, or follow Zero-Rated Supply / Letter of Undertaking (LUT) procedures for qualifying foreign-currency software exports where permitted by RBI/GST rules.

---

## 3. Structural Industry Benchmarking (Original Drafting Only)

During preparation, reference websites (`webfloratechnologies.com`, `redntechnologies.com`) were reviewed strictly for high-level corporate trust organization (e.g., separating general Privacy, Terms, and Refund/Cancellation pages from footer trust links). **Zero text, wording, clauses, or legal templates were copied.**

**Key Original Enhancements Engineered for Suvra Technologies**:
1. **Truthful Pre-Launch Transparency**: Unlike agencies displaying generic boilerplate claiming live cookies, active checkout gateways, and fabricated 24/7 desks, Suvra Technologies discloses its exact current engineering reality (`suvra-theme` storage only, no active online payment processor today, Automated FAQ assistant mode, and pending formal counsel review).
2. **Milestone-First Commercial Clarity**: Dedicated **Refund & Cancellation Policy** structured around 10 explicit real-world software, mobile, AI, consulting, recurring retainer, duplicate-payment, and failed-transaction scenarios grounded in the owner-approved milestone principle.
3. **Zero Unlawful Consumer Waivers**: Explicit preservation of non-excludable consumer and statutory protections instead of aggressive US-style "AS-IS / ZERO LIABILITY" boilerplate incompatible with Indian law.

---

## 4. Open Questions Requiring Counsel & Tax Advisor Input

1. Final legal entity classification at commercial launch (Sole Proprietorship vs. Partnership vs. LLP vs. Private Limited Company) and associated statutory disclosures (`GSTIN`, `CIN`/`LLPIN`, `Udyam MSME`).
2. Whether initial cross-state B2B remote services trigger early Section 24 CGST registration prior to reaching ₹20 Lakh aggregate turnover.
3. Exact Bihar Labour / OSHWC Code registration obligations for a remote-first or small-team office in Muzaffarpur.
4. Verification of enforceable limitation-of-liability cap formula (e.g., aggregate fees paid under the specific SOW in the preceding 6 or 12 months) and carved-out statutory/confidentiality/IP exceptions.
5. Designation and public contact publication of a formal **Grievance Officer** (name/title/address) as required when covered SPDI/E-Commerce/DPDP workflows go live.
6. Final choice of dispute resolution sequence (amicable executive negotiation -> mediation/arbitration under *Arbitration and Conciliation Act, 1996* -> exclusive courts in Muzaffarpur/Patna or neutral venue).
