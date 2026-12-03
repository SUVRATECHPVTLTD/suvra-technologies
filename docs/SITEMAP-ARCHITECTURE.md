# Sitemap Architecture — Suvra Technologies

**Authoritative Registry**: `src/config/seoRoutes.ts`  
**Build & Dev Integration**: `vite.config.ts` (`suvra-dynamic-seo` plugin -> `/sitemap.xml` & `/robots.txt`)  
**Human Directory Route**: `/sitemap` (`src/pages/SitemapPage.tsx`)

---

## 1. Zero-Drift Single Source of Truth

All public discovery endpoints derive automatically from one central TypeScript module (`src/config/seoRoutes.ts`) importing verified domain datasets:

| Route Group | Source Module | Count | Included in `/sitemap` HTML | Included in `/sitemap.xml` |
|---|---|---:|---|---|
| Core Public Pages | `CORE_PUBLIC_ROUTES` in `seoRoutes.ts` | `16` | Yes (`Main Pages` + `/sitemap`) | Yes (`16` URLs) |
| Service Detail Pages (`/services/:slug`) | `SERVICES_DATA` (`src/data/services.ts`) | `14` | Yes (`Technology Services`) | Yes (`14` URLs) |
| Industry Detail Pages (`/industries/:slug`) | `INDUSTRIES_DATA` (`src/data/industries.ts`) | `10` | Yes (`Industries Served`) | Yes (`10` URLs) |
| Dedicated Location Pages (`/locations/:slug`) | `LOCATIONS_DATA` (`src/data/company.ts`) | `5` | Yes (`Locations & Coverage`) | Yes (`5` URLs) |
| Remote City Directory Anchors (`/locations#<slug>`) | `LOCATION_DIRECTORY_ENTRIES` (`directory_anchor`) | `17` | Yes (User-browsable anchors) | **Excluded** (Fragments forbidden in XML) |
| Case Blueprints (`/case-studies/:slug`) | `CONCEPT_PROJECTS` (`src/data/company.ts`) | `4` | Yes | Yes (`4` URLs) |
| Blog Articles (`/blog/:slug`) | `BLOG_ARTICLES` (`src/data/company.ts`) | `4` | Yes | Yes (`4` URLs) |
| Legal Policies (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`) | `LEGAL_POLICY_LIST` (`src/data/legalPolicies.ts`) | `4` | Yes (`reviewStatusLabel`, zero SEO jargon) | Conditional (`isPolicyPublished()` -> `0` today; auto-included once approved) |
| Wildcard 404 (`*`) & Admin/API (`/admin/*`, `/api/*`) | `App.tsx` / Future Backend | — | **Excluded** | **Excluded** |

**Total Indexable XML Sitemap URLs Today**: **`53`** (`16 + 14 + 10 + 5 + 4 + 4`).  
**Total Public Runtime Routes Verified**: **`58`** (`53` indexable + `4` non-indexed legal drafts + `1` wildcard 404).

---

## 2. XML Sitemap Standards (`buildSitemapXml`)

- Valid UTF-8 XML (`<?xml version="1.0" encoding="UTF-8"?>`) under `http://www.sitemaps.org/schemas/sitemap/0.9`.
- Clean canonical `<loc>` paths escaped safely via `escapeXml()`, with trailing slashes normalized cleanly (`/` kept on root; stripped on inner routes).
- **No Deprecated Noise**: Omits `<changefreq>` and `<priority>`, which modern search engines ignore.
- **Honest `<lastmod>` Policy**: Omitted by default rather than stamping a misleading build timestamp (`new Date()`) across unchanged pages; emitted strictly when a verified `lastModified` (`YYYY-MM-DD`) exists on a route entry.
- **Automated Drift & Integrity Gate**: `validateSitemapRoutes()` asserts uniqueness, forbids `#` fragment routes, forbids `/admin` or `/api` leaks, and verifies strict parity with legal publication flags.

---

## 3. `robots.txt` Policy (`buildRobotsTxt`)

- **Preview / Staging (`ALLOW_INDEXING !== "true"` or preview hostname)**:
  ```txt
  User-agent: *
  Disallow: /
  ```
- **Production (`ALLOW_INDEXING === "true"` with verified custom `SITE_URL`)**:
  ```txt
  User-agent: *
  Allow: /

  Sitemap: https://<official-domain>/sitemap.xml
  ```
- **Critical Correction**: Unpublished legal drafts use `<meta name="robots" content="noindex, nofollow" />` and are **not** listed under `Disallow:` in production `robots.txt`—allowing search engines to crawl and honor `noindex` directly while drafts await review, and allowing smooth indexing automatically upon publication.

---

## 4. Phase B05 Dynamic CMS vs Build-Time Sitemap Integration

- **Current Build-Time Registry (`src/config/seoRoutes.ts`)**: Continues to generate static `dist/sitemap.xml` (`53` indexable URLs covering the `4` baseline articles and `4` concept case studies) and client-side `/sitemap` HTML routes at build time while `VITE_ENABLE_CMS_API="false"` by default.
- **Runtime CMS Sync (`PublicContentContext.tsx` & `SitemapPage.tsx`)**: When `VITE_ENABLE_CMS_API="true"` is opted in, `/sitemap` dynamically reflects live published articles and case studies fetched from D1 (`GET /api/articles`, `GET /api/case-studies`), and newly published slugs render live via React Router with `SeoHead` metadata (`noindex` enforced automatically in preview/non-indexed environments).
- **Honest Pre-B10 Production SEO Note**: Static Vite builds cannot rewrite `dist/sitemap.xml` at runtime when editors publish or withdraw CMS slugs post-build. Prior to enabling production search indexing (`ALLOW_INDEXING="true"` in B10), production edge routing will pair `Cloudflare Worker` dynamic `/sitemap.xml` generation (combining static routes + live D1 published slugs) and edge `HTMLRewriter` / prerendering for SSR-grade crawler parity.
