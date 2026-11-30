# Legal Trust, Commercial Protection & Long-Term Compliance Report — Suvra Technologies

**Phase**: Phase 4.2 — Final Legal Trust, Commercial Protection & Long-Term Compliance Framework  
**Company**: Suvra Technologies (`Technology & Innovation Company`, Est. 2026 · HQ: Ramdyalu, Muzaffarpur, Bihar, India – 842002)  
**Founder & CEO**: Ravi Ranjan  
**Publication Status**: `PRE-COUNSEL DRAFT REVIEW` (`draft_preview` · `effectiveDate: null` · `noindex, nofollow`)  
**Disclaimer**: This engineering and policy-drafting report summarizes technical protections, original company-specific draft policies, and primary Indian regulatory research. It does **not** constitute legal certification or formal Indian legal counsel sign-off.

---

## 1. Executive Summary of Risks Mitigated

1. **Pre-Publication Integrity & Honesty Risk**: Prevented false legal compliance claims by retaining all four policies (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`) in explicit `draft_preview` / `pending_counsel_review` governance status (`effectiveDate: null`, `isIndexable: false`) while keeping them readable in UI and discoverable in `/sitemap` without misleading users.
2. **Customer-Facing Jargon Risk**: Eliminated all SEO/engineering tokens (`noindex`, `robots.txt`, `Drizzle`, `Vite`, `Option 4`, `sessionStorage`) from customer-visible legal pages, policy status strips, and `/sitemap`—replacing internal labels with clean customer metadata (`Organization`, `Effective Date`, `Market Scope`, `Pending Legal Review`).
3. **Intellectual Property Ownership Trap (*Copyright Act, 1957* Sec. 17–19)**: Addressed the Indian statutory framework whereby Sec. 17(b) does **not** automatically vest commissioned software/literary copyright in a client, and Sec. 18–19 mandate an explicit written, signed assignment identifying scope, duration, and territory. Both `/terms-and-conditions` and `/docs/CLIENT-CONTRACT-FRAMEWORK.md` clearly distinguish Client Custom Deliverables (assigned in writing upon full settled milestone payment) from reusable Suvra core libraries (non-exclusive project license) and contractor IP assignment deeds.
4. **Fair Refund & Consumer Protection Risk (*Consumer Protection Act, 2019*)**: Grounded `/refund-policy` (`v0.2.0-draft`, `commercialApproval: milestone_principle_approved_details_pending`) around the owner-approved **milestone-based fairness principle** across 10 real scenarios (pre-start, post-start, accepted deliverables, undelivered scope, duplicate payment & prevention, failed bank reversals, company cancellation, verified defects, pass-through vendor costs, recurring retainers) without stripping non-excludable Indian statutory consumer rights.
5. **Sensitive Financial Data & Phishing Exposure**: Added prominent security warnings across `/refund-policy` instructing customers never to share OTPs, UPI PINs, bank passwords, CVV codes, or full payment card numbers via email, WhatsApp, phone, or forms.
6. **Staged Indian Privacy Compliance Gap (`2025–2027`)**: Mapped both active **IT Act, 2000 (Sec. 43A/72A & SPDI Rules, 2011 active until May 2027)** and phased **DPDP Act, 2023 & DPDP Rules, 2025 (Phase III May 13–14, 2027)** across customer Privacy disclosures, browser storage transparency (`suvra-theme` only), and mandatory `BACKEND-COMPLIANCE-GATES.md`.

---

## 2. Code & UI Deliverables Completed

| File | Scope Delivered |
|---|---|
| `src/types/legal.ts` | Centralized governance types (`policyId`, `version`, `commercialApproval`, `legalReviewStatus`, `publicationStatus`, `effectiveDate`, `lastSubstantiveUpdate`, `isIndexable`, `versionHistory`). |
| `src/data/legalPolicies.ts` | Original company-specific legal policies in plain customer-friendly language: **Privacy Policy** (`SUVRA-POL-PRIVACY`, `v0.2.0-draft`, 23 sections + 6 `mailto:` actions), **Terms & Conditions** (`SUVRA-POL-TERMS`, `v0.2.0-draft`, 32 sections), **Refund & Cancellation Policy** (`SUVRA-POL-REFUND`, `v0.2.0-draft`, 16 sections + 4 `mailto:` actions + credential security warning), **Cookie & Browser Storage Policy** (`SUVRA-POL-COOKIE`, `v0.2.0-draft`, 9 sections). |
| `src/components/legal/LegalPolicyLayout.tsx` | Clean editorial 2-column layout preserving Phase 4/4.1 design freeze; removed internal indexing strings; added `Market Scope`, discreet `Policy Review Notice`, interactive `suvra-theme` Light/Dark control, and pre-filled customer assistance actions. |
| `src/pages/SitemapPage.tsx` | Displays customer-safe `reviewStatusLabel` next to legal trust links without internal SEO tokens. |
| `scripts/verify-browser.mjs` | Automated verification across 58 routes, 17 viewports, updated legal section/action counts (`23/6`, `32`, `16/4`, `9`), Cookie Policy Light/Dark interactive state, zero jargon leak checks, XML Sitemap (`53` URLs), and Light/Dark screenshots (`phase-4.2-evidence`). |

---

## 3. Governance & Contract Documentation Suite (`/docs/`)

| Document | Core Coverage |
|---|---|
| `docs/LEGAL-COMPLIANCE-RESEARCH.md` | Verified citations from `indiacode.nic.in`, `meity.gov.in`, `consumeraffairs.gov.in`, `egazette.bihar.gov.in`, `labour.bihar.gov.in`, `gst.gov.in`, and `cbic.gov.in`, clearly separating active obligations from staged transitions (`2025–2027`). |
| `docs/COMMERCIAL-POLICY-DECISIONS.md` | Separates confirmed owner rules (including milestone refund principle), recommended defaults pending approval, and unresolved corporate/tax/court decisions. |
| `docs/CLIENT-CONTRACT-FRAMEWORK.md` | Internal editable frameworks for all 9 B2B/project documents: MSA, SOW, Mutual NDA, SLA, Proposal & Quotation, Change Request, Project Acceptance, DPA, and Software Maintenance Agreement. |
| `docs/PRIVACY-AND-DATA-GOVERNANCE-PLAN.md` | Active storage inventory (`suvra-theme` only), retention/erasure plans, international/AI limits, and complete 10-category Customer Assistance & Grievance SOP. |
| `docs/BACKEND-COMPLIANCE-GATES.md` | Non-negotiable legal/privacy/PCI-DSS gates before activating Cloudflare D1 enquiries, Workers AI (`VITE_ENABLE_ASSISTANT_AI`), analytics, online checkout, or R2/OCI storage. |
| `docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md` | Pre-launch checklist, version tracking standard, non-retroactive amendment rule, and publication switch procedure. |

---

## 4. Public Repository & Bundle Exposure Review

- **Production Bundle Boundary (`dist/`)**: Verified via filesystem audit and regex scans that `/docs/` (`CLIENT-CONTRACT-FRAMEWORK.md`, `PRIVACY-AND-DATA-GOVERNANCE-PLAN.md`, `BACKEND-COMPLIANCE-GATES.md`, etc.) is **never** imported by `src/` or copied into `public/` or `dist/`. Built assets contain zero unapproved INR figures, zero secrets, zero `"Option 4"` strings, and zero confidential internal SOPs.
- **Public GitHub Repository Caution (Owner Action Item)**: Because `https://github.com/SUVRATECHPVTLTD/suvra-technologies` may be configured as a public repository during frontend phases, **all Markdown documentation inside `/docs/` becomes publicly readable on GitHub once synced**. Current `/docs/` files contain **no passwords, secrets, private bank details, signed client names, or unapproved confidential pricing**, making them safe to store in docs—*however*, before signing real client NDAs/contracts, populating commercial rate tables, or writing internal incident/security keys, either switch the GitHub repository to **Private** or relocate sensitive internal legal/SOP playbooks to a private founder repository / encrypted cloud workspace.

---

## 5. QA Verification Evidence

- **`npm run lint` (`tsc --noEmit`)**: `PASS` (`0` errors).
- **`npm run build` (`compile_applet` / `vite build`)**: `PASS` (`dist/` compiled cleanly; `dist/sitemap.xml` = `53` URLs, `dist/robots.txt` = `Disallow: /`).
- **`node scripts/verify-browser.mjs` (Headless Chromium)**: `PASS` across all `58` runtime routes, `17` viewports (`320px–2560px`), Light & Dark modes, reduced-motion checks, interactive Cookie theme toggle, `23`/`6` Privacy, `32` Terms, `16`/`4` Refund, `9` Cookie, `7`-group HTML Sitemap, zero jargon leaks, and `0` console/page errors. Screenshots visually inspected via `view_file`.
- **External Audits Remaining Uninstalled in Container**: Lighthouse CLI and `axe-core` CLI remain `NOT TESTED` locally; domain purchase, Google Search Console, counsel review, and backend provisioning remain deferred.
