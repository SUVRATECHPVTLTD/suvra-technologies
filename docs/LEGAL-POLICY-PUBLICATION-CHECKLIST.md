# Legal Policy Publication Checklist — Suvra Technologies

**Status**: `PRE-PUBLICATION DRAFT GATE (PENDING COUNSEL & FOUNDER SIGN-OFF)`  
**Applies To**:
- `/privacy-policy` (`SUVRA-POL-PRIVACY` · `v0.2.0-draft` · 23 sections + 6 `mailto:` actions)
- `/terms-and-conditions` (`SUVRA-POL-TERMS` · `v0.2.0-draft` · 32 sections)
- `/refund-policy` (`SUVRA-POL-REFUND` · `v0.2.0-draft` · 16 sections + 4 `mailto:` actions · `commercialApproval: milestone_principle_approved_details_pending`)
- `/cookie-policy` (`SUVRA-POL-COOKIE` · `v0.2.0-draft` · 9 sections + interactive `suvra-theme` toggle)

Do **not** switch any legal document from `reviewStatus: 'pending_review'` (`publicationStatus: 'draft_preview'`, `isIndexable: false`, `effectiveDate: null`) to `'published'` (`isIndexable: true`) until every corresponding gate below is verified and signed off by Ravi Ranjan (Founder & CEO) and qualified Indian legal counsel.

---

## 1. Centralized Policy Governance Schema (`src/types/legal.ts` & `src/data/legalPolicies.ts`)

Every policy object centrally enforces governance fields (kept in TypeScript governance metadata without leaking SEO/engineering jargon onto public policy pages):
- `policyId`: Stable identifier (`SUVRA-POL-PRIVACY`, `SUVRA-POL-TERMS`, `SUVRA-POL-REFUND`, `SUVRA-POL-COOKIE`).
- `version`: Semantic version (`0.2.0-draft` pre-launch -> `1.0.0` upon first approved effective release).
- `commercialApproval`: `'pending_confirmation' | 'milestone_principle_approved_details_pending' | 'approved'`.
- `legalReviewStatus`: `'pending_counsel_review' | 'reviewed_with_notes' | 'approved'`.
- `publicationStatus`: `'draft_preview' | 'published'`.
- `effectiveDate`: `null` while in draft; explicit `'YYYY-MM-DD'` only after approval.
- `lastSubstantiveUpdate`: `null` pre-launch; explicit `'YYYY-MM-DD'` on substantive post-launch updates.
- `isIndexable`: `false` while draft (`noindex, nofollow` rendered by `SeoHead.tsx`); switches to `true` only upon publication approval (`isPolicyPublished()`).
- `versionHistory`: Immutable array tracking every milestone (`0.1.0-draft` initial creation -> `0.2.0-draft` legal risk-reduction rewrite -> future `1.0.0` effective launch).

---

## 2. Corporate & Statutory Entity Verification

- [ ] Confirm launch legal entity structure (Sole Proprietorship, Partnership, LLP, or Private Limited Company) and update entity descriptions consistently across all four legal documents (`COMMERCIAL-POLICY-DECISIONS.md`).
- [ ] Add verified statutory identifiers (`GSTIN`, `CIN` / `LLPIN` / `Udyam`) strictly after official certificates are issued.
- [ ] Designate and publish official Grievance Officer / Privacy Officer contact details (`ofclsuvratech@gmail.com`, `+91 7281921311`, `Ramdyalu, Muzaffarpur, Bihar, India – 842002`, or dedicated domain email).
- [ ] Confirm SUVRIXA remains explicitly separated from Suvra Technologies commercial services, liabilities, and client data governance.

---

## 3. Policy-Specific Pre-Publication Gates

### Privacy Policy (`SUVRA-POL-PRIVACY`)
- [ ] Complete Indian counsel review against **IT Act, 2000 (Sec. 43A, 72A, SPDI Rules 2011 active until May 2027)** and phased **DPDP Act, 2023 & DPDP Rules, 2025** requirements (`LEGAL-COMPLIANCE-RESEARCH.md`).
- [ ] Verify data retention schedule and erasure workflow match actual operational tooling (`PRIVACY-AND-DATA-GOVERNANCE-PLAN.md`).
- [ ] Confirm Privacy Request handling response targets (`<= 48h` acknowledgement) and statutory grievance contact details.
- [ ] Sync Sections 03–06 immediately whenever Cloudflare Workers/D1/R2/Turnstile or live AI (`VITE_ENABLE_ASSISTANT_AI="true"`) are enabled (`BACKEND-COMPLIANCE-GATES.md`).

### Terms & Conditions (`SUVRA-POL-TERMS`)
- [ ] Have Indian commercial counsel finalize Limitation of Liability caps, indemnity triggers, and exclusive court jurisdiction / arbitration seat.
- [ ] Verify written Copyright Act Sec. 17–19 IP assignment terms (identifying work, rights, duration, territory, and signed transfer) match internal MSA/SOW/Contractor deeds (`CLIENT-CONTRACT-FRAMEWORK.md`).
- [ ] Ensure non-excludable Indian statutory & consumer protections remain preserved without overbroad void disclaimers.
- [ ] Align exclusive INR (`₹`) invoicing and tax clauses with GST registration status (`LEGAL-COMPLIANCE-RESEARCH.md`).

### Refund & Cancellation Policy (`SUVRA-POL-REFUND`)
- [ ] Obtain owner confirmation on exact advance percentage, mid-milestone calculation formula, and cancellation notice periods alongside the already-approved **milestone-based refund principle**.
- [ ] Confirm pass-through vendor exclusions (domains, cloud credits, third-party SaaS/AI/ad spend) match SOW templates cleanly.
- [ ] Confirm timeline standards (`<= 48h` acknowledgement, `~7 working days` review, `~7–14 working days` approved settlement).
- [ ] Update payment-channel sections prior to activating any online payment gateway (never invent gateway mechanics beforehand).

### Cookie & Storage Policy (`SUVRA-POL-COOKIE`)
- [ ] Re-audit browser cookies and `localStorage` (`suvra-theme` only today) prior to launch.
- [ ] Deploy pre-execution consent gating and update exact storage/cookie tables before enabling Turnstile, analytics, or marketing tags.

---

## 4. Non-Retroactive Amendment & Publication Procedure

- **Non-Retroactive Rule**: Material post-launch updates to Terms or Refund Policy apply prospectively to new proposals, new engagements, and renewals—never rewriting completed milestones or signed active SOW terms unless mutually agreed in writing.
- **Technical Transition Steps (`src/data/legalPolicies.ts`)**:
  1. Update `commercialApproval: 'approved'`, `legalReviewStatus: 'approved'`, `publicationStatus: 'published'`, `reviewStatus: 'published'`, `reviewStatusLabel: 'Approved & Effective'`, `effectiveDate`, `lastSubstantiveUpdate`, `lastModifiedIso`, `isIndexable: true`, `version: '1.0.0'`, and append `versionHistory`.
  2. Re-run `npm run lint`, `npm run build`, and `node scripts/verify-browser.mjs`:
     - Verify `dist/sitemap.xml` includes approved legal URLs automatically (`isPolicyPublished()`).
     - Verify `ALLOW_INDEXING="true"` + custom `SITE_URL` emits `<meta name="robots" content="index, follow" />` and allows indexing cleanly in `dist/robots.txt`.
