# Privacy, Data Governance & Customer Grievance Plan — Suvra Technologies

**Document Class**: Internal Privacy Governance & Customer Assistance SOP  
**Applies To**: Public Website (`dist/`), Future Backend APIs, Customer Assistance (`ofclsuvratech@gmail.com`, `+91 7281921311`), and Leadership Escalations  
**Legal Alignment**: IT Act, 2000 (Sec. 43A/SPDI Rules active until May 2027 + Sec. 72A), Digital Personal Data Protection (DPDP) Act, 2023 & DPDP Rules, 2025 (phased to May 2027), Consumer Protection Act, 2019  
**Note**: Policies and SLA targets noted as *Recommended* remain pending final owner/counsel confirmation before commercial publication.

---

## 1. Current Verified Data Processing Inventory (Static Frontend Phase)

| System / Touchpoint | Active Data Handling Today | Browser Persistence | Server / Third-Party Storage Today |
|---|---|---|---|
| **Theme Preference (`ThemeContext.tsx`)** | Stores `'light' \| 'dark'` choice locally in browser | `localStorage` key `suvra-theme` only (non-cookie, zero PII) | None |
| **Enquiry Forms (`ContactPage.tsx`, `MultiStepEnquiryForm.tsx`)** | Validates inputs in React memory and constructs user-triggered `mailto:` or `wa.me` drafts | **None** (`0` PII in `localStorage` or `sessionStorage`) | None until user explicitly clicks Send in their own email/WhatsApp app |
| **Suvra AI Assistant (`SuvraAssistant.tsx`)** | Matches local EN/HI/Hinglish intents against static FAQ catalog (`VITE_ENABLE_ASSISTANT_AI="false"` default). B07 `POST /api/chat` implements zero-transcript privacy (salted session hashes + aggregate daily Neuron counts only) | **None** (strictly in-memory session; cleared on reload/Reset) | None in default configuration (`ENABLE_ASSISTANT_AI="false"`, `ai_backend_enabled = 0`) |
| **Policy Action Cards (`LegalPolicyLayout.tsx`)** | Pre-fills structured `mailto:ofclsuvratech@gmail.com?subject=...` drafts for Privacy & Refund assistance | **None** | Direct email inbox (`ofclsuvratech@gmail.com`) only once user sends email |
| **Analytics / Tracking Pixels / Online Checkout** | **Inactive** (zero tracking scripts, zero ad pixels, zero checkout SDKs loaded) | **None** | None |

---

## 2. Data Minimization, Retention & Erasure Principles (Today & Planned Backend)

1. **Purpose Limitation**: Data sent via email/WhatsApp or future enquiry endpoints is collected strictly to evaluate project requests, respond to enquiries, execute SOWs, satisfy statutory invoicing/tax duties, or process privacy/refund requests.
2. **Retention Schedule Targets** *(finalize before Cloudflare D1 launch)*:
   - **Unconverted Sales Enquiries**: `[Recommended target: 12 months]` from last meaningful communication, then purged unless active dialogue continues.
   - **Executed Contracts, Tax Invoices & Refund Records**: Retained for statutory limitation / Indian tax-audit periods (`[typically 6–8 financial years under GST/Income Tax rules — verify with Chartered Accountant]`).
   - **Temporary Security / Rate-Limit Logs**: Minimal short-lived technical metadata (`[e.g., 30–90 days]`) strictly for abuse prevention.
   - **Support / Privacy Request Audit Trails**: Retained as concise minimal proof of compliance and resolution (`[verify duration with counsel]`).
3. **Verifiable Deletion Workflow**:
   - Upon validated user deletion request (where no statutory or active contractual retention overrides erasure): remove personal contact records from active CRM/D1 tables, strip non-essential inbox attachments where feasible, and log minimal timestamped confirmation of erasure completion.

---

## 3. International Transfers & AI Governance Rules

- **Cross-Border Infrastructure**: Global edge hosting (e.g., Cloudflare Pages/Workers) routes requests through distributed network points of presence; cross-border client work transfers necessary communications strictly for contractual delivery under appropriate safeguards.
- **No Unauthorized Public AI Training**:
  - Client source code, credentials, proprietary datasets, financial records, or confidential specifications must **never** be pasted into public free-tier AI chatbots that train on user prompts.
  - When future Cloudflare Workers AI or client-approved LLM endpoints are enabled, prompt minimization, PII redaction where feasible, explicit disclosure in Privacy Policy, and opt-out controls must precede activation.
- **Children's Data Guardrail**: Suvra Technologies' corporate B2B/B2C technology services are directed toward adult decision-makers and businesses (`18+`). Knowingly collecting children's personal data requires verifiable parental/guardian consent compliant with DPDP Act Sec. 9 & DPDP Rules, 2025 once applicable.

---

## 4. Internal Customer Assistance & Grievance SOP (All 10 Request Categories)

**Intake Channel**: `ofclsuvratech@gmail.com` (supported by `/privacy-policy`, `/refund-policy`, `/contact`, and `+91 7281921311`).  
**Mandatory Security Rule**: Staff must immediately instruct customers **never** to email or WhatsApp debit/credit card numbers, CVV codes, bank PINs, OTPs, or login passwords. Only transaction reference IDs, invoice numbers, bank account holder name (if needed for manual NEFT check), and screenshots with sensitive digits masked are permitted.

### Category Triage Matrix

| # | Request Category | Intake Subject Prefix (`mailto:`) | Initial Verification Required | Target Handling Flow |
|---:|---|---|---|---|
| **1** | **General Enquiries** | `General Privacy or Policy Enquiry — Suvra Technologies` | Sender email & question context | Respond clearly in plain language within `48 hours`; escalate legal questions to Founder/Counsel before making binding commitments. |
| **2** | **Privacy Concerns** | `Privacy Concern or Grievance — Suvra Technologies` | Sender identity & specific concern summary | Acknowledge within `48 hours`; inspect internal logs/inbox records; pause affected outreach if needed; deliver written findings. |
| **3** | **Data Access Request** | `Data Access Request — Suvra Technologies` | Verify sender owns the email/phone on record before releasing data | Compile copy of personal data held directly (`email threads`, `enquiry summary`, `contract contacts`); exclude third-party confidential data; deliver securely. |
| **4** | **Data Correction Request** | `Data Correction Request — Suvra Technologies` | Verify requester identity & exact inaccurate fields | Update active records; confirm correction in writing; note any statutory tax invoice reissue requirements separately if GST/billing fields changed. |
| **5** | **Data Deletion Request** | `Data Deletion Request — Suvra Technologies` | Verify requester identity & check active SOW / statutory tax holds | Erase non-mandated personal data; if legal/tax/invoice retention applies, explain clearly which narrow records must stay archived and confirm purge of remaining marketing/enquiry copies. |
| **6** | **Consent Withdrawal** | `Withdraw Consent — Suvra Technologies` | Verify email/phone preference | Immediately stop consent-based updates/optional processing; clarify honestly if active SOW delivery or statutory tax duties remain unaffected. |
| **7** | **Refund Request** | `Refund Assessment Request — Suvra Technologies` | Invoice/SOW ref, date, amount (INR), milestone status, non-sensitive proof | Acknowledge `<= 48 hours`; cross-check signed SOW, milestone acceptance logs, work-started logs & verified third-party pass-through receipts within `~7 working days`; settle approved refunds within `~7–14 working days`. |
| **8** | **Cancellation / Pause Request** | `Project Cancellation or Pause Request — Suvra Technologies` | Authorized signatory email + SOW reference | Acknowledge `<= 48 hours`; freeze upcoming unstarted milestone work immediately to prevent unnecessary accrual; compute fair milestone reconciliation statement. |
| **9** | **Duplicate / Failed Payment Issue** | `Duplicate or Failed Payment Assistance — Suvra Technologies` | Date, INR amount, non-sensitive UTR/reference ID (NO CVV/OTP/PIN) | Acknowledge `<= 48 hours`; reconcile bank statement / future gateway settlement ledger; separate pending bank auto-reversal (`3–7 bank working days`) from confirmed duplicate settlement requiring refund. |
| **10** | **Service Complaint / Grievance** | `Service Complaint & Escalation — Suvra Technologies` | SOW/project details & specific delivery shortfall | Acknowledge `<= 48 hours`; Founder & CEO conducts root-cause review against SOW specs; offer remediation cure sprint, milestone adjustment, or partial/proportionate refund where warranted. |

### Escalation & Recordkeeping Standard
1. **Acknowledgement (`<= 48 Hours`)**: Confirm receipt with a ticket/reference date, summary of next steps, and reminder not to send card secrets/OTPs.
2. **Evidence Verification**: Verify requester authority so unauthorized third parties cannot access or delete someone else's data.
3. **Final Resolution & Escalation**: Complex legal, refund-dispute, or suspected security incidents escalate directly to **Ravi Ranjan (Founder & CEO)** and external Indian legal/tax advisors.
4. **Statutory Remedy Transparency**: Never discourage or attempt to block a customer from exercising statutory rights under Indian law (e.g., Data Protection Board of India once operational, or Consumer Commissions / National Consumer Helpline).
5. **Grievance Officer Readiness Gate**: Before publishing final approved policies or launching backend DB intake, confirm and insert the appointed Grievance Officer designation and working postal/electronic contact details into `/privacy-policy` and `/refund-policy`.
