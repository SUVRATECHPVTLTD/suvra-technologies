# Commercial & Policy Decisions Register — Suvra Technologies

**Status**: `PRE-PUBLICATION DECISION MATRIX`  
**Owner**: Ravi Ranjan (Founder & CEO)  
**Purpose**: Clearly separate rules **already confirmed** by the project owner, **recommended enterprise defaults** reflected in draft policies/playbooks, and **pending legal/commercial decisions** that must not be assumed or hardcoded without explicit approval.

---

## 1. Confirmed Baseline Decisions (Owner-Approved — Locked)

| Item | Confirmed Value / Rule | Verification Source |
|---|---|---|
| **Corporate Name** | `Suvra Technologies` | `src/config/site.ts` / `AGENTS.md` |
| **Positioning & Tagline** | `Technology & Innovation Company` · `Engineering Tomorrow. Empowering Today.` | `src/config/site.ts` |
| **Founder & CEO** | `Ravi Ranjan` (`https://www.linkedin.com/in/ravimeranjan/`) | `src/config/site.ts` |
| **Founder Presentation Policy** | Photo-free typography-based executive presentation (permanent unless owner changes) | `AGENTS.md` / Phase 1–4 freeze |
| **Established Year & Physical HQ** | `2026` · `Ramdyalu, Muzaffarpur, Bihar, India – 842002` (sole physical office) | `src/config/site.ts` |
| **Verified Contact Channels** | Email: `ofclsuvratech@gmail.com` · Phone & WhatsApp: `+91 7281921311` | `src/config/site.ts` |
| **SUVRIXA Boundary** | Separate independent second-hand book local initiative by Ravi Ranjan; excluded from Suvra Technologies commercial services & liabilities | `AGENTS.md` / Terms & Privacy drafts |
| **Public Currency Standard** | Exclusive Indian Rupees (`INR` / `₹` / `en-IN` locale); unreleased pricing displays `Custom Pricing` / `Request a Quote` | `src/config/currency.ts` / `pricing.ts` |
| **Core Refund Governance Model** | **Milestone-based refund principle** (commercial rates/percentages subject to final confirmation & SOW) | Phase 4.2 Owner Direction (`commercialApproval: 'milestone_principle_approved_details_pending'`) |
| **Publication Integrity Rule** | Policies remain `draft_preview` / `pending_counsel_review` / `effectiveDate: null` / `noindex` until reviewed & approved | `src/data/legalPolicies.ts` |

---

## 2. Recommended Fair Commercial Defaults (Pending Owner Confirmation)

These balanced industry standards are incorporated safely as **recommended targets subject to confirmed SOW terms and applicable law**—never falsely stated as finalized statutory mandates:

| Policy Area | Recommended Standard | Rationale & Legal Alignment |
|---|---|---|
| **Request / Grievance Acknowledgement** | Within **48 hours** of email receipt (`ofclsuvratech@gmail.com`) | Aligns with Consumer Protection (E-Commerce) standards and signals responsive professionalism. |
| **Refund Eligibility Review Window** | **Up to 7 working days** after complete written request & supporting details | Allows honest verification of milestone logs, code commits, and pass-through vendor invoices. |
| **Approved Refund Settlement Window** | **7 to 14 working days** (subject to bank/payment channel rails) | Realistic settlement expectation once a payment processor or NEFT/UPI refund is approved; avoids unrealistic "instant refund" promises. |
| **Milestone Payment & Pause Control** | Work proceeds phase-by-phase (e.g., Discovery -> Design -> Core Build -> QA/Launch); next milestone starts upon written sign-off & clearance | Protects cash flow for Suvra Technologies while preventing clients from paying upfront for unstarted future phases. |
| **Written Change Order Discipline** | Out-of-scope additions require written Change Request quoting revised INR timeline/cost before build | Eliminates scope-creep disputes and billing surprises. |
| **Pre-Start Cancellation Protection** | Full/equitable refund of unutilized advance **less documented initial discovery/reservation or third-party out-of-pocket costs** if cancelled before work begins | Fair to sincere clients while protecting documented pre-project effort. |
| **Custom IP Transfer Trigger** | Client receives written IP assignment of custom deliverables **only upon full settlement of applicable milestone fees**; reusable core tooling licensed non-exclusively | Complies with *Copyright Act, 1957* Sec. 17–19 (first ownership & mandatory written, signed assignment) while protecting Suvra Technologies against unpaid delivery and safeguarding proprietary toolkits. |
| **Confidentiality & Portfolio Consent** | Mutual confidentiality; client brand names, logos, screenshots, or case metrics published **only with explicit written client authorization** | Prevents accidental NDA breaches and honors Suvra's zero-fabrication rule. |
| **Non-Retroactive Policy Updates** | Substantive Terms/Refund changes govern future proposals and renewals prospectively; active executed SOWs follow their signed versions unless mutually amended | Prevents unenforceable unilateral retroactive contract changes. |
| **Pre-Tracking Consent Gate** | Zero non-essential cookies, analytics pixels, or automated remote AI telemetry load until explicitly configured, disclosed, and consented where required | Ensures zero gap between public disclosures and browser behavior (`suvra-theme` only today). |

---

## 3. Pending Decisions Required Before Commercial Publication

The following decisions **MUST NOT** be guessed or hardcoded by engineers. Each item is tracked below and surfaced in the Owner Final Review list:

| # | Decision Item | Impacted Documents & Code | Recommended Options for Owner + Counsel |
|---:|---|---|---|
| **1** | **Legal Entity Form** | All 4 Policies (`src/data/legalPolicies.ts`), Footer, `seoHead` `Organization` JSON-LD, Invoices | Sole Proprietorship (Ravi Ranjan trading as Suvra Technologies) / Partnership / LLP / Private Limited Company |
| **2** | **Statutory Tax & Business IDs** | Invoices, Proposals, Footer/Contact legal disclosures | `GSTIN` (once turnover/mandatory trigger reached), `CIN`/`LLPIN` (if incorporated), `Udyam MSME` number (if registered) |
| **3** | **Exact Advance / Cancellation Formula** | `refund-policy` (`commercialApproval`), Proposal & SOW Templates | e.g., 30%–40% project initiation milestone; clear % or actual-hours deduction if cancelled mid-milestone |
| **4** | **Final Liability Cap Formula** | `terms-and-conditions` (`Limitation of Liability`), MSA Template | Typically 100% of fees actually paid under the disputed SOW (or preceding 6/12 months) with carve-outs for willful misconduct, fraud, IP infringement, and statutory liabilities |
| **5** | **Dispute Forum & Governing Courts** | `terms-and-conditions`, MSA, NDA, SOW | Neutral Indian law; confirm arbitration seat / exclusive jurisdiction courts (e.g., Muzaffarpur, Bihar or Patna High Court jurisdiction) |
| **6** | **Designated Grievance / Privacy Officer** | `privacy-policy`, `refund-policy`, `/contact` | Confirm official contact name/designation, email (`ofclsuvratech@gmail.com` or dedicated `privacy@` on official domain), and escalation SLA |
| **7** | **Payment Processor & Bank Rails** | `refund-policy`, `privacy-policy`, Future Backend Checkout | Confirm whether domestic invoicing runs via direct NEFT/RTGS/UPI bank transfer initially vs. integrating Razorpay/Cashfree later |
| **8** | **Official Production Domain** | `SITE_URL`, `ALLOW_INDEXING`, canonical emails (`privacy@` / `legal@`) | Confirm purchased domain and Search Console verification before enabling `ALLOW_INDEXING="true"` |
