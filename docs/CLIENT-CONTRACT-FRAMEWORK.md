# Client Contract Framework & Internal Templates — Suvra Technologies

**Storage & Security Boundary**: This document resides strictly in `/docs/` and is **never** imported into `src/`, compiled into `dist/`, or copied into `public/`.  
**Status**: `INTERNAL STRUCTURAL TEMPLATES — PENDING LEGAL COUNSEL REVIEW BEFORE EXECUTION`  
**Owner**: Ravi Ranjan (Founder & CEO, Suvra Technologies · Ramdyalu, Muzaffarpur, Bihar, India – 842002)

> **Usage Rule**: Do not copy-paste placeholders without completing bracketed fields (`[...]`): exact legal entity status, INR milestone schedule, SAC/GST details (if registered), scope deliverables, IP schedule, and counsel-approved court jurisdiction.

---

## 1. Master Service Agreement (MSA)

**When to Use**: Multi-phase engineering engagements, ongoing product builds, or recurring client relationships spanning multiple Statements of Work (SOWs).

**Core Structure**:
1. **Parties & Effective Date**: `[Suvra Technologies legal entity name]`, HQ Ramdyalu, Muzaffarpur, Bihar – 842002 (`"Service Provider"`) and `[Client Legal Name, Registered Address, Authorized Signatory]` (`"Client"`).
2. **Scope & Order of Precedence**: Master governance under MSA; project-specific deliverables, milestones, fees, and timelines defined in written **SOWs**. If conflict arises regarding specific deliverables or fees, the executed **SOW** governs.
3. **Fees, INR Billing & Taxes**: All domestic pricing denominated in **INR (`₹`)** (`en-IN`). Tax invoices follow applicable GST/SAC rules once registered. Late-payment suspension rights (`[e.g., 15 days notice after due date]`).
4. **Change Control Process**: No material scope expansion takes effect without a signed **Change Request**.
5. **Intellectual Property Ownership (*Copyright Act, 1957* Sec. 17–19 Compliance)**:
   - *Client Custom Deliverables*: Expressly assigned in writing to Client upon full receipt of settled fees for the relevant milestone/final deliverable.
   - *Service Provider Core Tools (`Pre-Existing IP`)*: Reusable libraries, UI foundations, deployment scripts, and internal architecture remain Suvra Technologies' property; Client receives a non-exclusive, perpetual, royalty-free license solely to operate the delivered system.
   - *Third-Party / Open-Source Licenses*: Disclosed clearly; governed by respective vendor/OSS terms.
6. **Mutual Confidentiality & Portfolio Rights**: Minimum `[3–5 years]` confidentiality survival; public portfolio mention strictly contingent on Client's written approval.
7. **Warranties, Acceptance & Limitation of Liability**: `[30-day]` defect-remediation window post-acceptance; liability cap `[to be finalized with counsel, subject to non-excludable Indian statutory/consumer liabilities, fraud, willful misconduct, and third-party IP indemnity]`.
8. **Term, Termination & Wind-Down**: Termination for convenience with `[15–30 days]` notice and equitable settlement of completed milestones + verified pass-through costs; cure period (`[14 days]`) for material breach.
9. **Governing Law & Dispute Resolution**: Laws of India; good-faith executive resolution (`[15 days]`) -> `[Mediation / Arbitration seat in India under Arbitration & Conciliation Act, 1996]` -> `[Confirmed Exclusive Jurisdiction Courts]`.

---

## 2. Statement of Work (SOW)

**When to Use**: Every individual website, mobile app, custom software, AI automation, e-commerce, SEO/growth, or cloud project (attached under MSA or used standalone with Public Terms incorporated by reference for smaller builds).

**Mandatory Fields**:
- **SOW Reference & Linked MSA/Proposal ID**: `[SUVRA-SOW-YYYY-NNN]`
- **Project Objective & Defined Architecture**: Specific modules, user roles, integrations, browser/device targets, and accessibility targets.
- **Explicit Out-of-Scope Exclusions**: Items excluded unless added via Change Request (e.g., copywriting, paid third-party SaaS subscriptions, ad media spend, custom hardware/ERP licensing).
- **Client Dependencies & Assumptions**: Timely supply of brand assets, domain DNS access, feedback within `[X working days]` (delays shift delivery schedule day-for-day).
- **Milestone Schedule & INR Payment Tranches** *(Milestone Principle)*:
  - *Milestone 1*: `[Discovery, IA & UI Architecture]` — `[INR ₹ ___]` — Sign-off criterion: `[Approved wireframe/design link]`
  - *Milestone 2*: `[Core Engineering & Integration]` — `[INR ₹ ___]` — Sign-off criterion: `[Staging deployment walkthrough]`
  - *Milestone 3*: `[QA, Performance & Production Launch]` — `[INR ₹ ___]` — Sign-off criterion: `[Signed Acceptance Document]`
- **Pass-Through Costs**: Domain registrars, Cloudflare/cloud overages, third-party AI APIs, SMS/email gateways paid directly by Client or pre-approved in writing.
- **Post-Launch Warranty & Handover**: `[e.g., 14–30 days]` bug-fix warranty strictly for defects against agreed SOW specs; clean handover of credentials/repositories upon final milestone settlement.

---

## 3. Mutual Non-Disclosure Agreement (NDA)

**When to Use**: Prior to reviewing sensitive client source code, proprietary datasets, pricing models, unreleased product specs, or investor/enterprise architecture audits.

**Core Structure**:
- **Purpose Limitation**: Confidential Information disclosed solely for evaluating or executing a business/technical engagement with Suvra Technologies.
- **Standard Exclusions**: Publicly available information (without breach), already lawfully known prior to disclosure, independently developed without reference, or compelled disclosure by court/regulatory order (with prompt prior notice where legally permitted).
- **Safeguards & Storage**: Reasonable technical and organizational protection; zero unauthorized uploads to public/unapproved AI training endpoints.
- **Return / Destruction**: Within `[15–30 days]` of written request or termination (excluding statutory backup archives protected under ongoing confidentiality).
- **Term**: Disclosure period `[e.g., 2 years]`; confidentiality survival `[e.g., 3–5 years]` (or indefinitely for trade secrets).

---

## 4. Service Level Agreement (SLA)

**When to Use**: Post-launch software maintenance, cloud DevOps management, production chatbots/workflows, or recurring support retainers.

**Core Structure**:
- **Covered Environment & Support Hours**: `[Business hours IST Mon–Sat, excluding Indian/Bihar public holidays unless 24x7 critical tier contracted]`.
- **Severity Matrix & Target Response Times** *(customize per retainer tier)*:
  - *P1 Critical (Production Outage / Security Incident)*: Acknowledgement `[<= 2 hours]`, active mitigation update cadence `[every 2–4 hours]`.
  - *P2 High (Major Feature Degraded, Workaround Exists)*: Acknowledgement `[<= 4 business hours]`.
  - *P3 Normal (Minor UI/Functional Bug)*: Acknowledgement `[<= 1 working day]`.
  - *P4 Enhancement / Request*: Triaged under standard Change Request / Retainer hours.
- **Third-Party Upstream Exclusions**: SLA response excludes outages originating inside upstream cloud, DNS, registrar, telecom, or third-party AI providers outside Suvra Technologies' operational control—though Suvra will coordinate recovery mitigation in good faith.
- **Backup & Restore Targets**: `[RPO / RTO aligned with provisioned Cloudflare D1/R2 or OCI backup schedule]`.

---

## 5. Project Proposal & Commercial Quotation

**When to Use**: Initial commercial response to qualified discovery enquiries (`/start-a-project`, `/contact`, email, or WhatsApp).

**Core Structure**:
- **Proposal Validity Window**: Valid for `[15 or 30 calendar days]` from issuance.
- **Executive Summary & Business Fit**: Restates client goals, regional/industry context, and recommended phased engineering roadmap.
- **Technical & UX Deliverables Summary**: Plain-language scope matched to recommended stack (without promising unapproved third-party pricing).
- **Transparent INR Investment Table**: Exact milestone-linked pricing in **INR (`₹`)**, clearly tagging GST applicability (`[Registered GSTIN or Exempt/Unregistered status disclosure]`), third-party license assumptions, and recurring maintenance options.
- **Next Steps**: Client written approval -> Formal SOW/MSA signature -> Milestone 1 initiation.

---

## 6. Change Request (CR) Agreement

**When to Use**: Any mid-project feature addition, architecture pivot, redesign after milestone sign-off, or third-party integration added after SOW execution.

**Mandatory Fields**:
- **CR ID & Parent SOW Reference**: `[SUVRA-CR-YYYY-NNN]`
- **Requested Modification Description** & Business Justification.
- **Schedule Impact**: Exact revised target dates (`+[X working days]`).
- **INR Commercial Impact**: Additional/adjusted INR fee (`₹`) and updated milestone trigger.
- **Dual Authorization**: Signed or electronically confirmed (`IT Act Sec. 10A`) by both Client Authorized Representative and Suvra Technologies **before** engineering execution begins.

---

## 7. Project Acceptance & Handover Document

**When to Use**: Formal closure of any major milestone or final production launch prior to warranty start and repository/asset transfer.

**Mandatory Fields**:
- **Delivered Scope Checklist**: Line-by-line confirmation against SOW deliverables, tested browsers/viewports, accessibility/performance checks, and credential rotation guidance.
- **Known Minor Exceptions (Punch List)**: Any agreed minor non-blocking items and target fix dates.
- **Inspection Window**: `[e.g., 5–7 working days]` for Client review and testing (`deemed acceptance rules only if agreed cleanly in SOW with written reminders`).
- **IP & Asset Handover Confirmation**: Confirms full milestone settlement, written IP assignment activation, and removal of temporary developer access tokens where requested.

---

## 8. Data Processing Agreement (DPA) Addendum

**When to Use**: Mandatory whenever Suvra Technologies processes **Client-controlled personal data** (customer records, student/patient/employee data, CRM leads, uploaded files) on a Client's behalf as a Data Processor / Service Provider under Indian law (**IT Act / DPDP Act, 2023 & DPDP Rules, 2025**) or international contracts (UK/EU GDPR contexts).

**Core Structure**:
- **Role Allocation**: Client acts as Data Fiduciary / Controller; Suvra Technologies acts solely on Client's documented lawful instructions as Data Processor.
- **Subject Matter, Duration, Categories & Data Subjects**: Explicit annex specifying data fields, purpose, and retention limit.
- **Technical & Organizational Safeguards**: Access least-privilege, TLS/encryption in transit, secret isolation, zero unapproved secondary monetization or public AI model training on Client datasets.
- **Sub-Processors**: Prior transparent disclosure (e.g., Cloudflare, Oracle Cloud Infrastructure, authorized LLM APIs where opted in) and right to object prior to material changes.
- **Data Subject Requests & Breach Notification**: Prompt cooperation on access/correction/erasure requests and breach notice without undue delay (`[<= 24–48 hours of confirmed awareness]`) to support Client's statutory reporting duties.
- **End-of-Engagement Deletion / Return**: Return or verifiable deletion of Client personal datasets within `[30 days]` of contract termination unless retention is legally mandated.

---

## 9. Software Maintenance & Support Agreement

**When to Use**: Ongoing monthly/quarterly/annual upkeep after the post-launch warranty window expires (`Website Maintenance & Support`, Cloud/DevOps monitoring, AI workflow tuning).

**Core Structure**:
- **Included Monthly Scope**: Dependency/security patching, uptime monitoring, backup verification, scheduled minor content/UI updates up to `[X retainer hours/month]`.
- **Non-Rollover vs. Carry-Forward Rule**: Explicit statement on whether unused monthly hours expire or partially roll over (`[recommend clear non-rollover or capped 1-month rollover to avoid surprise backlog]`).
- **Exclusions**: Major feature builds, full redesigns, emergency third-party hack recovery caused by Client credential sharing (billed via separate Change Request / hourly rate).
- **Renewal, Fee Revision & Cancellation**: Advance written notice `[15–30 days before next billing cycle]`, aligned transparently with `/refund-policy` recurring-retainer rules (`Section 13`).
