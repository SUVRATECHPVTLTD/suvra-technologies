# Route Inventory — Suvra Technologies

Total verified routes: **57 named/dynamic routes + 1 wildcard 404 route (`58` runtime routes)** (`53` indexable routes in `dist/sitemap.xml` + `4` non-indexed legal drafts + `1` wildcard 404).

## 1. Core Public Pages (16 Routes)

| Route | Component | Page Purpose | Indexing Policy |
|---|---|---|---|
| `/` | `HomePage` | Flagship landing experience (15 structured sections) | Conditional (`VITE_ALLOW_INDEXING`) |
| `/services` | `ServicesIndexPage` | Interactive filterable directory of all 14 services | Conditional |
| `/industries` | `IndustriesIndexPage` | Overview of all 10 target industries | Conditional |
| `/products` | `ProductsPage` | Product innovation R&D roadmap with honest status disclosures | Conditional |
| `/portfolio` | `PortfolioPage` | Filterable concept demonstrations & blueprints + honest client empty state | Conditional |
| `/case-studies` | `CaseStudiesIndexPage` | Technical case blueprints overview | Conditional |
| `/about` | `AboutPage` | Vision, mission, Services & Product Innovation model, Cloudflare-first philosophy | Conditional |
| `/founder` | `FounderPage` | Ravi Ranjan profile, verified LinkedIn link, honest SUVRIXA separation note | Conditional |
| `/team` | `TeamPage` | Leadership-first transparency without fabricated employees | Conditional |
| `/careers` | `CareersPage` | Honest talent/internship introduction pipeline | Conditional |
| `/locations` | `LocationsIndexPage` | Filterable 22-market geographic coverage directory (HQ vs. 21 remote/regional areas) | Conditional |
| `/blog` | `BlogIndexPage` | Filterable Technology Insights essays | Conditional |
| `/faq` | `FaqPage` | Accessible FAQ accordion + `FAQPage` JSON-LD schema | Conditional |
| `/contact` | `ContactPage` | Direct email, phone, WhatsApp, HQ + quick enquiry wizard | Conditional |
| `/start-a-project` | `StartProjectPage` | Guided 4-step project scoping wizard (`?service=` prefill supported) | Conditional |
| `/sitemap` | `SitemapPage` | Categorized HTML Sitemap directory with instant filter & XML link | Conditional |

## 2. Dynamic Service Detail Pages (`/services/:slug` — 14 Routes)

1. `/services/website-development` (Engineering)
2. `/services/mobile-app-development` (Engineering)
3. `/services/custom-software-development` (Engineering)
4. `/services/ecommerce-development` (Engineering)
5. `/services/api-development-integrations` (Engineering)
6. `/services/ai-business-automation` (Intelligence)
7. `/services/ai-chatbots-agents` (Intelligence)
8. `/services/crm-erp-solutions` (Intelligence)
9. `/services/ui-ux-design-branding` (Digital)
10. `/services/digital-marketing` (Digital)
11. `/services/seo-local-seo` (Digital)
12. `/services/cloud-devops` (Infrastructure)
13. `/services/it-consulting` (Infrastructure)
14. `/services/website-maintenance-support` (Infrastructure)

Each service detail route validates `slug` via `getServiceBySlug()`, renders `Service` JSON-LD structured data, a tailored `ServiceDiagram`, challenges, approach, capabilities, benefits, methodology, FAQs, and related services—falling back to `NotFoundPage` for unknown slugs.

## 3. Dynamic Industry Detail Pages (`/industries/:slug` — 10 Routes)

1. `/industries/education-edtech`
2. `/industries/healthcare`
3. `/industries/retail-ecommerce`
4. `/industries/real-estate`
5. `/industries/finance-fintech`
6. `/industries/logistics-supply-chain`
7. `/industries/manufacturing`
8. `/industries/hospitality`
9. `/industries/startups`
10. `/industries/enterprises`

## 4. Dynamic Location Coverage Pages & Anchored Directory (`/locations/:slug` — 5 Routes + 17 City Anchors)

1. `/locations/muzaffarpur` (Physical Headquarters: Ramdyalu, Muzaffarpur – 842002)
2. `/locations/patna` (Bihar Regional & Remote Coverage)
3. `/locations/bihar` (Statewide Coverage)
4. `/locations/india` (Pan-India Coverage)
5. `/locations/international-services` (Global Coverage)

The remaining 17 remote city markets (`Gaya`, `Bhagalpur`, `Darbhanga`, `Purnea`, `Delhi NCR`, `Noida`, `Gurugram`, `Jaipur`, `Mumbai`, `Pune`, `Ahmedabad`, `Bengaluru`, `Hyderabad`, `Chennai`, `Kochi`, `Kolkata`, `Bhubaneswar`) resolve to `/locations#<slug>` anchors on `/locations` rather than spawning boilerplate doorway URLs.

## 5. Dynamic Case Blueprints (`/case-studies/:slug` — 4 Routes)

1. `/case-studies/cloudflare-edge-saas-blueprint`
2. `/case-studies/grounded-intake-automation-concept`
3. `/case-studies/regional-commerce-mobile-concept`
4. `/case-studies/enterprise-corporate-web-system`

## 6. Dynamic Technology Insights (`/blog/:slug` — 4 Routes)

1. `/blog/why-cloudflare-first-architecture-suits-growing-enterprises`
2. `/blog/designing-backend-ready-frontends`
3. `/blog/practical-guardrails-for-business-ai-automation`
4. `/blog/accessible-dual-theme-design-systems`

Each article renders `og:type="article"`, reading progress indicator, and `Article` JSON-LD structured data.

## 7. Legal Trust Center Drafts & Fallback Routes (5 Routes)

| Route | Component | Policy |
|---|---|---|
| `/privacy-policy` | `PrivacyPolicyPage` (`LegalPolicyLayout`) | `noindex, nofollow` (`SUVRA-POL-PRIVACY` `v0.2.0-draft`) · 23 sections + 6 `mailto:` Privacy Request actions (`pending_review`) |
| `/terms-and-conditions` | `TermsConditionsPage` (`LegalPolicyLayout`) | `noindex, nofollow` (`SUVRA-POL-TERMS` `v0.2.0-draft`) · 32 sections (`pending_review`) |
| `/refund-policy` | `RefundPolicyPage` (`LegalPolicyLayout`) | `noindex, nofollow` (`SUVRA-POL-REFUND` `v0.2.0-draft`) · 16 sections + 4 `mailto:` Refund Assistance actions (`pending_review`) |
| `/cookie-policy` | `CookiePolicyPage` (`LegalPolicyLayout`) | `noindex, nofollow` (`SUVRA-POL-COOKIE` `v0.2.0-draft`) · 9 sections + interactive `suvra-theme` toggle (`pending_review`) |
| `*` | `NotFoundPage` | `noindex, nofollow` custom HTTP 404 recovery page with `BrandSymbol` & `/sitemap` link |
