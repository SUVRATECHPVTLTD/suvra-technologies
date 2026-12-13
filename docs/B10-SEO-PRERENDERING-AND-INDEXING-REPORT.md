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

## 3. Hostname-Aware Robots, Canonical & HTTP Status Behavior (Sections 28, 68, 69, B10-R2.10 & GSC Fix)

- **Approved Public Origin Allowlist (`https://www.suvratech.workers.dev`)**:
  - `src/config/site.ts` (`isNonIndexablePreviewOrigin`, `isApprovedPublicOrigin`), `src/config/seoRoutes.ts`, `src/config/prerenderCatalog.ts`, `vite.config.ts`, and `scripts/validate-production-release.mjs` (`APPROVED_PUBLIC_WORKERS_DEV_HOSTNAMES`) explicitly allowlist **only** exact `https://www.suvratech.workers.dev` (HTTPS, no custom port) for public website indexing when built with `SITE_URL=https://www.suvratech.workers.dev`, `VITE_SITE_URL=https://www.suvratech.workers.dev`, `ALLOW_INDEXING=true`, and `VITE_ALLOW_INDEXING=true` (and for `validate-production-release.mjs` when `OWNER_INDEXING_APPROVED=true` and `LEGAL_PRIVACY_APPROVED=true`).
  - Arbitrary `*.workers.dev` previews (e.g., `preview-unapproved.workers.dev`), `*.pages.dev`, `*.run.app`, `localhost`, `127.0.0.1`, staging, Admin apps (`ADMIN_ALLOWED_ORIGINS`), and private API surfaces remain strictly `noindex, nofollow` and emit `Disallow: /` in `robots.txt`.
  - Tracked `.env*.example` templates and default local builds keep indexing **disabled** (`ALLOW_INDEXING="false"`, `VITE_ALLOW_INDEXING="false"`, `SITE_URL=""`).
- **Approved Public Indexing Build Output (`robots.txt`, `sitemap.xml`, `_headers`, GSC Verification)**:
  - `robots.txt`: Emits `User-agent: *`, `Allow: /`, `Disallow: /admin/`, `Disallow: /api/`, and `Sitemap: https://www.suvratech.workers.dev/sitemap.xml` (removing the blanket `Disallow: /` rule that blocked Google Search Console on 13 Dec 2026).
  - `sitemap.xml`: Emits `53` SEO-eligible canonical URLs on `https://www.suvratech.workers.dev`, excluding `/admin`, `/api`, `404`, and the `4` draft legal policy pages (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`).
  - `index.html` & Prerendered HTML: Preserves `<meta name="google-site-verification" content="AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I" />` when supplied via `GOOGLE_SITE_VERIFICATION` / `VITE_GSC_VERIFICATION`, emits `<meta name="robots" content="index, follow" />` and self-referential `<link rel="canonical" ...>` across the `53` indexable routes (plus `Organization` + `WebSite` JSON-LD on `/`), and retains `<meta name="robots" content="noindex, nofollow" />` with canonical omitted on the `4` legal draft routes and `404.html`.
  - `_headers`: Omits global `X-Robots-Tag: noindex, nofollow` on `/*` when `ALLOW_INDEXING=true` for an approved public origin, while preserving explicit `X-Robots-Tag: noindex, nofollow` on `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`, `/404`, `/404.html`, `/admin`, `/admin/*`, and `/api/*`.
- **Native True-404 & Trailing-Slash Strategy (`B10-R2.10`)**:
  - Root `wrangler.jsonc` uses `"not_found_handling": "404-page"` and `"html_handling": "drop-trailing-slash"`, preserving zero `_redirects` files (`public/_redirects` absent, `dist/_redirects` verified absent) and zero dynamic Worker SSR CPU overhead.
  - Empirical isolated local `wrangler dev --config wrangler.jsonc --local` verification confirms both the default disabled build (`dist/`) and an isolated approved `https://www.suvratech.workers.dev` build return direct HTTP `200` on all `57` baseline routes, true HTTP `404` on unknown routes and `/admin` / missing assets, single-hop `307` on trailing slash, and exact expected `X-Robots-Tag` / `robots.txt` / `sitemap.xml` / GSC verification headers and bodies.

## 4. Provider-Specific & Remote Behaviors Pending Verification

Local Vite builds and isolated `wrangler dev --local` emulation verify static asset routing and header rules locally, but **do not perform remote deployment or confirm live Google Search Console crawling**. The following remain pending Owner action:

- **Cloudflare Build Environment Configuration & Deployment**: Configure `SITE_URL=https://www.suvratech.workers.dev`, `VITE_SITE_URL=https://www.suvratech.workers.dev`, `ALLOW_INDEXING=true`, `VITE_ALLOW_INDEXING=true`, `GOOGLE_SITE_VERIFICATION=AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I`, and `VITE_GSC_VERIFICATION=AAxEv8BquZkn2MCAoYteoEOKPDz1GRzHgTyb0H2yv-I` in the approved public Cloudflare build/deployment environment before deploying `www`.
- **Outstanding Formal Release & Legal Approvals**: `src/data/legalPolicies.ts` policies remain `draft_preview` (`LEGAL_PRIVACY_APPROVED` / `OWNER_INDEXING_APPROVED` remain required in `validate-production-release.mjs` for full backend/legal production launch acceptance).
- **Live Google Search Console Re-Crawl & Sitemap Submission**: After Owner deploys the updated build to `https://www.suvratech.workers.dev`, run Live URL Inspection and submit `https://www.suvratech.workers.dev/sitemap.xml` in Google Search Console to confirm live Googlebot crawlability and indexing.
- **Custom Domain DNS/TLS (`B10-B`)**: Apex/www custom domain DNS, HSTS (`ENABLE_HSTS`), and edge CDN purge remain pending custom domain purchase and Owner launch sign-off.
