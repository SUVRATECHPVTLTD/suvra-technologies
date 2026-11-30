# Content & Discovery Roadmap — Suvra Technologies

**Purpose**: Ethical, phased growth plan for organic visibility, Answer Engine clarity, and domain authority once Suvra Technologies transitions to its official custom production domain.

---

## Phase A — Immediate Pre-Launch Gates (Before Switching `ALLOW_INDEXING=true`)

1. **Legal Trust Sign-Off**: Complete Indian legal review and founder sign-off per `docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md` so `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, and `/cookie-policy` transition cleanly from `pending_review` to `published`.
2. **Domain & Edge Metadata Readiness**: Connect official custom domain on Cloudflare Pages and implement route-level HTML meta injection (Cloudflare `HTMLRewriter` or static pre-rendering) so non-JS bots receive exact `<title>`, `<meta>`, canonical URLs, and Open Graph tags on first byte.
3. **Search Console & Bing Webmaster Setup**: Add verified `GOOGLE_SITE_VERIFICATION` token, confirm `robots.txt` permits crawling, and submit `https://<official-domain>/sitemap.xml`.

## Phase B — High-Value Original Technical Content (Month 1–3 Post-Launch)

Publish genuinely useful engineering guidance aligned to target customer problems without spam or fabricated metrics:
1. **Service-Specific Technical Guides (Blog Series)**:
   - Low-latency web architecture for regional Indian businesses & institutions (`Website Development`).
   - Designing practical WhatsApp + CRM/ERP workflows with human oversight (`AI & Business Automation`).
   - Cloudflare Workers + D1 vs traditional cloud hosting unit economics (`Cloud & DevOps` / `Custom Software`).
2. **Expanded Transparent FAQs**:
   - Milestone-based delivery governance, source code handover & ownership, post-launch SLA/maintenance expectations, and INR invoicing clarity.
3. **Authorized Client Case Studies (Only When Earned & Approved)**:
   - Transition from `Concept Demonstration` blueprints to real client case studies **strictly** after project completion and signed client publication authorization (`client_authorized = true` inside future Phase 2 Admin CMS).

## Phase C — Regional & B2B Authority Building (Month 3–6 Post-Launch)

1. **Headquarters Presence Verification**: Establish verified corporate business listing for `Ramdyalu, Muzaffarpur, Bihar, India – 842002` matching exact website NAP (`Name, Address, Phone`) details—without creating fake virtual branch listings in other cities.
2. **Regional Landing Depth**: Expand `/locations/muzaffarpur`, `/locations/patna`, and `/locations/bihar` with locally relevant industry guidance as genuine regional engagements accrue.
3. **Structured Performance Telemetry**: Once live traffic exists, analyze real-user Core Web Vitals and Search Console query impressions before expanding service taxonomy or adding multilingual Hindi landing routes.
