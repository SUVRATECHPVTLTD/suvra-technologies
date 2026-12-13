# Suvra Technologies — B10 SEO, Prerendering & Indexing Verification Report

**Covered Sections**: 28, 66–69  
**B10-A Status**: `VERIFIED LOCALLY ACROSS ALL 57 PRERENDERED ROUTES + 404.HTML (PREVIEW NOINDEX LOCKED)`

---

## 1. Route & Metadata Architecture (Section 66)

- **Baseline Inventory Preserved**:
  - `53` SEO-eligible indexable routes listed in `src/config/seoRoutes.ts` (`getAllSitemapRoutes()` -> `dist/sitemap.xml` = `53` URLs).
  - `4` legal policy routes (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`) forced strictly `noindex, nofollow` while `publicationStatus === 'draft_preview'`.
  - **Zero** Admin routes, API endpoints, or unpublished draft CMS/pricing records present in public HTML or `sitemap.xml`.

## 2. Build-Time Static Prerendering (Section 67)

- Implemented build-time prerendering inside `vite.config.ts` backed by `src/config/prerenderCatalog.ts`:
  - Emits **57 static HTML entry files** (`dist/index.html` + 56 `<route>/index.html` nested route documents) plus `dist/404.html`.
  - Zero runtime Worker SSR CPU cost per crawl or page load.
  - Each generated file injects:
    - Unique `<title>` and unique `<meta name="description" ...>` (0 duplicates across all 57 routes verified by `b10ReleaseAndSeo.test.ts` and `verify-browser.mjs`).
    - Open Graph & Twitter card metadata cleanly synced with environment indexability rules.
    - Clean escaped JSON-LD (`Organization` + `WebSite` on `/`, `BreadcrumbList` across nested routes).
    - Semantic initial `<header>`, `<main id="main-content">`, `<h1>`, and `<footer>` content inside `#root` that seamlessly hydrates with React 19 on load without flash of empty body.

## 3. Hostname-Aware Robots, Canonical & HTTP Status Behavior (Sections 28, 68, 69, B10-R2.10)

- **Preview / Staging Protection**: `SeoHead.tsx` and `injectPrerenderedRouteHtml` allow `rel="canonical"`, `og:url`, and `index, follow` ONLY when `ALLOW_INDEXING === 'true'` AND the resolved origin is an approved non-preview host (explicitly excluding `localhost`, `127.0.0.1`, `*.workers.dev` including `https://www.suvratech.workers.dev`, and `*.pages.dev`). Preview builds emit `<meta name="robots" content="noindex, nofollow" />` and HTTP `X-Robots-Tag: noindex, nofollow`, and **omit** canonical URLs cleanly.
- **Native True-404 & Trailing-Slash Strategy (`B10-R2.10`)**:
  - Updated root `wrangler.jsonc` from `"not_found_handling": "single-page-application"` (with default trailing-slash handling) to `"not_found_handling": "404-page"` and `"html_handling": "drop-trailing-slash"`, preserving zero `_redirects` files (`public/_redirects` absent, `dist/_redirects` verified absent) and zero dynamic Worker SSR CPU overhead.
  - Because `dist/` emits prebuilt `<route>/index.html` for all 57 public routes plus `dist/404.html`, empirical isolated local `wrangler dev --config wrangler.jsonc --local` verification confirms:
    - All **57** valid baseline public routes return **direct HTTP `200`** (no redirect hop) with strict CSP, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Cache-Control: public, max-age=0, must-revalidate`, single `X-Robots-Tag: noindex, nofollow` (duplicate header bug fixed in `vite.config.ts`), unique `<title>`, `<h1>`, and JSON-LD.
    - Trailing-slash variants (`/services/`) perform a single non-looping canonical `307` -> `/services` -> `200`.
    - Unknown routes (`/this-route-does-not-exist`, `/services/nonexistent-service-slug`), private Admin paths (`/admin`, `/admin/login`), and missing static assets (`/assets/nonexistent-chunk.js`) return **true HTTP `404`**.
    - Isolated `suvra-api` Wrangler verification confirms draft case studies, client-authorization-revoked case studies, and withdrawn media assets return **HTTP `404`** and do not leak into public list endpoints.
    - Built static JS assets return `200` with `Cache-Control: public, max-age=31536000, immutable`; `dist/sitemap.xml` returns `53` expected `<loc>` paths; `dist/robots.txt` disallows crawling in preview.

## 4. Provider-Specific & Remote Behaviors Pending Future Verification

Local `wrangler dev` emulation faithfully tests Cloudflare Workers Assets static routing and `_headers` parsing locally, but **does not prove live production verification** and leaves the following remote edge/provider behaviors pending future post-authorization verification:

- **Cloudflare Edge TLS / HSTS & Apex/WWW Hostname Routing**: Real custom domain DNS, `www` vs apex canonical redirects, and Cloudflare Universal/Edge SSL termination.
- **Live Edge `_headers` Evaluation on Static 404 Responses & Missing Assets**: Confirming live Cloudflare Workers Assets edge propagation of `X-Robots-Tag`, CSP, and `Cache-Control` headers on 404 and missing `/assets/*` responses.
- **Edge CDN Cache Behavior & Purging**: Real Cloudflare PoP cache hit/revalidation timing and deployment invalidation across PoPs.
- **Production Indexing Activation**: Remains **disabled** (`ALLOW_INDEXING=false`, `noindex, nofollow`). Live Search Engine / Google Search Console / Bing Webmaster behavior can only be verified after explicit Owner production release authorization.

