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

## 3. Hostname-Aware Robots, Canonical & HTTP Status Behavior (Sections 28, 68, 69)

- **Preview / Staging Protection**: `SeoHead.tsx` and `injectPrerenderedRouteHtml` allow `rel="canonical"`, `og:url`, and `index, follow` ONLY when `ALLOW_INDEXING === 'true'` AND the resolved origin is an approved non-preview host (explicitly excluding `localhost`, `127.0.0.1`, `*.workers.dev` including `https://www.suvratech.workers.dev`, and `*.pages.dev`). Preview builds emit `<meta name="robots" content="noindex, nofollow" />` and HTTP `X-Robots-Tag: noindex, nofollow`, and **omit** canonical URLs cleanly.
- **HTTP Status & Routing Hygiene**:
  - Root `wrangler.jsonc` retains `"not_found_handling": "single-page-application"` with **zero** obsolete `_redirects` file (`public/_redirects` absent, `dist/_redirects` verified absent).
  - Direct nested route hits on any of the `57` valid routes resolve directly to prebuilt `dist/<route>/index.html` (**HTTP 200**).
  - Trailing-slash canonicals normalize `/path/` -> `/path` (preserving `/`), preventing duplicate canonical variants.
  - Unknown routes render `NotFoundPage` (`<h1>Page not found</h1>`) with strict `<meta name="robots" content="noindex, nofollow" />` preventing soft-404 indexing, and `dist/404.html` is generated if an optional thin edge 404 filter Worker is later authorized.
