# Technical SEO, GEO & AEO Architecture — Suvra Technologies

**Objective**: Maximize accurate discoverability across search engines (Google, Bing) and generative answer engines (Search AI Overviews, Perplexity, ChatGPT Search, Claude) using verifiable corporate facts, semantic architecture, and zero deceptive claims.  
**Current Indexing State**: `PREVIEW PROTECTED` (`noindex, nofollow` and `Disallow: /` enforced until official production domain + `ALLOW_INDEXING=true`).

---

## 1. Technical SEO Foundation (Implemented Today)

1. **Authoritative Route & Sitemap Registry (`src/config/seoRoutes.ts`)**:
   - Derives `53` indexable URLs directly from `SERVICES_DATA`, `INDUSTRIES_DATA`, `LOCATIONS_DATA`, `CONCEPT_PROJECTS`, `BLOG_ARTICLES`, and approved policies from `LEGAL_POLICY_LIST`.
   - Excludes draft legal pages cleanly while keeping them unblocked in production `robots.txt` so crawlers evaluate `<meta name="robots" content="noindex, nofollow" />` directly.
   - Eliminates `<changefreq>` and `<priority>` noise and omits `<lastmod>` unless genuine per-route update tracking exists.
2. **Per-Route Metadata (`src/components/ui/SeoHead.tsx`)**:
   - Dynamically maintains unique `<title>`, `<meta name="description">` (`<= 160` chars), Open Graph (`og:title`, `og:description`, `og:type`, `og:image`, `og:url`), Twitter Card tags, and canonical `<link rel="canonical">` across all routes.
3. **Structured Data Graph (`Schema.org` JSON-LD)**:
   - Global `Organization` entity (verified HQ `Ramdyalu, Muzaffarpur, Bihar, India – 842002`, `+91 7281921311`, `ofclsuvratech@gmail.com`, `Founder & CEO Ravi Ranjan`, `sameAs` Founder LinkedIn).
   - Homepage `WebSite` entity (without unimplemented `SearchAction` spoofing).
   - `BreadcrumbList` JSON-LD dynamically maintained across nested pages via `src/components/ui/Breadcrumbs.tsx`.
   - `Service` schema across `/services/:slug`, `Article` schema across `/blog/:slug`, and `FAQPage` schema on `/faq`.
4. **Clean URL Taxonomy & Doorway Prevention**:
   - Dedicated indexable pages exist strictly for genuinely distinct coverage tiers (`/locations/muzaffarpur`, `/locations/patna`, `/locations/bihar`, `/locations/india`, `/locations/international-services`).
   - 17 additional Indian cities anchor cleanly onto `/locations#<slug>` rather than spawning boilerplate doorway pages.

---

## 2. Generative Engine Optimization (GEO) & Answer Engine Optimization (AEO)

1. **Clear Entity Attribution & Fact Consistency**:
   - Consistent naming across headings, `Footer.tsx`, `AboutOverviewSection`, `FounderLeadershipSection`, `/founder`, and JSON-LD avoids entity confusion between `Suvra Technologies` (commercial Technology & Innovation Company) and `SUVRIXA` (Founder's independent local second-hand book initiative).
2. **Direct-Answer Formatting**:
   - Service detail pages, `/faq`, `/refund-policy`, `/privacy-policy`, and `/blog/*` lead immediately with concise plain-language definitions, structured checklists, challenges/approaches matrices, and semantic `<section>` / `<h2>` hierarchies—avoiding fluff intros that dilute AI summarization.
3. **Strict Anti-Fabrication Trust Signals**:
   - Zero fake client testimonials, invented review scores (`AggregateRating` is intentionally omitted), fabricated partner badges, or premature pricing promises (`Custom Pricing` / `INR ₹` until owner-approved).

---

## 3. Honest SPA Crawler-Readiness Evaluation & Next Architecture Upgrade

**Current Reality (Vite Client SPA)**:
- Root `wrangler.jsonc` configures Workers Static Assets (`"not_found_handling": "single-page-application"`) to serve `/index.html` for navigation routes, and `SeoHead.tsx` updates route-specific `<title>`, `<meta>`, `<link rel="canonical">`, and JSON-LD client-side on hydration.
- **Limitation**: Crawlers or social unfurlers (`WhatsApp`, `LinkedIn`, `Slack`, certain AI fetchers) that do **not** execute client JavaScript see the root `index.html` meta tags rather than route-specific `<title>` / `og:title` / `og:description` on inner URLs (e.g., `/services/custom-software-development` or `/locations/muzaffarpur`).

**Recommended Production Upgrade Prior to Indexing Launch (Cloudflare-First)**:
1. **Option A — Cloudflare Pages Function / Worker `HTMLRewriter` Edge Meta Injector**: Intercept HTML requests for known routes from a lightweight generated route-metadata map at the edge and rewrite `<title>`, `<meta name="description">`, `og:*`, `<link rel="canonical">`, and `<meta name="robots">` directly in initial HTML TTFB—preserving zero server costs on Cloudflare free tier.
2. **Option B — Static Prerendering (`dist/<route>/index.html`)**: Pre-render each of the `53` indexable routes at Vite build completion using headless Chromium/Playwright or lightweight SSR pass so static edge hosting emits full semantic HTML `<main>` content and unique `<head>` metadata on first byte.
3. **Optional Post-Domain `llms.txt`**: Only evaluate adding a minimal curated `/llms.txt` pointing to verified services, founder overview, and documentation **after** custom domain launch and HTML prerendering/edge metadata injection are active.
