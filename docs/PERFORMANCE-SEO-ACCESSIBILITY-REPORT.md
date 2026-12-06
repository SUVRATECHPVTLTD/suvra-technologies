# Performance, Technical SEO & Accessibility Report — Suvra Technologies

## 1. Performance & Production Bundle Analysis (`PASS` for Bundle & Runtime; `NOT TESTED` for Lighthouse CLI)

### 1.1 Code-Split Production Assets (`vite build`)
All non-home routes use `React.lazy()` + `<Suspense>`, and `vite.config.ts` isolates vendor chunks cleanly:

| Asset | Raw Size | Gzipped Size | Role |
|---|---:|---:|---|
| `assets/index-*.js` | ~395.4 kB | ~82.6 kB | Application shell + Home route |
| `assets/react-vendor-*.js` | ~546.6 kB | ~103.0 kB | React 19 + React DOM runtime |
| `assets/motion-vendor-*.js` | ~380.2 kB | ~100.1 kB | `motion/react` animation engine |
| `assets/router-vendor-*.js` | ~83.7 kB | ~21.0 kB | React Router v7 |
| `assets/icons-vendor-*.js` | ~38.9 kB | ~9.0 kB | Lucide React icon subset |
| `assets/index-*.css` | ~89.5 kB | ~13.4 kB | Tailwind CSS v4 + design tokens |
| Lazy route bundles (`Company`, `Services`, `Industries`, `ProductsAndWork`, `ResourcesAndContact`) | 7.8–66.2 kB | 2.0–11.2 kB | On-demand inner routes |

### 1.2 Measured Headless Chromium Metrics (`1440x900` Production Preview)
Executed via `scripts/verify-browser.mjs` against `vite preview` (local headless Chromium container):
- **TTFB (local preview)**: `8 ms`
- **DOMContentLoaded**: `386 ms`
- **Load Complete**: `387 ms`
- **First Contentful Paint (FCP)**: `908 ms`
- **Cumulative Layout Shift (CLS)**: `0.0004`
- **DOM Node Count (Home)**: `1,954` nodes
- **Lighthouse CLI (`lighthouse`)**: `NOT TESTED` (CLI binary not installed in this container; run `npx lighthouse https://<preview-url>` externally before production launch).

## 2. Technical SEO & Preview Safety (`PASS` with SPA Crawl Caveats)

### 2.1 Development / Preview / Staging Protection (`PASS`)
- With `VITE_SITE_URL` / `SITE_URL` unset and `VITE_ALLOW_INDEXING="false"`, `vite.config.ts` and `SeoHead.tsx` enforce:
  - `<meta name="robots" content="noindex, nofollow" />` in built `dist/index.html` and runtime `<head>`.
  - `dist/robots.txt` outputs `User-agent: *` + `Disallow: /`.
  - No `<link rel="canonical">` is emitted while `SITE_URL` is absent.
  - Known preview suffixes (`localhost`, `127.0.0.1`, `*.run.app`, `*.pages.dev`, `*.workers.dev`) are blocked from accidental indexing even if `ALLOW_INDEXING=true` is misconfigured.

### 2.2 Meta Descriptions & Sitemap Parity (`FIXED` / `PASS`)
- Tuned `index.html`, `HomePage.tsx`, `FounderPage`, `TeamPage`, `CareersPage`, `PortfolioPage`, `CaseStudiesIndexPage`, `BlogIndexPage`, `FaqPage`, and `ContactPage` meta descriptions to `120–158` characters (`Home`: `144` chars).
- Verified 100% parity between `src/config/seoRoutes.ts` (`52` sitemap URLs) and runtime route collections (`15` core + `14` services + `10` industries + `5` locations + `4` case studies + `4` blog articles) plus `3` legal draft routes (`noindex`) and custom 404.

### 2.3 Honest SPA Crawling & Preview Caveats (`WARNING`)
1. **Non-JS Social Scrapers**: Because this is a client-rendered Vite SPA (Workers Static Assets `not_found_handling: "single-page-application"` serves `/index.html` for navigation routes), Open Graph scrapers that do not execute JavaScript read the root `index.html` meta tags on nested URLs until Cloudflare Workers HTMLRewriter or SSR/prerendering is added post-launch.
2. **Staging `Disallow: /` vs `X-Robots-Tag`**: On temporary `*.pages.dev` previews, serving `X-Robots-Tag: noindex, nofollow` in Cloudflare headers ensures crawlers can verify the `noindex` directive cleanly if needed. Never remove preview protection before custom domain cutover.

## 3. Accessibility & Responsiveness Audit (`PASS` for Playwright Checks; `NOT TESTED` for `axe-core` CLI)

- **Headings & Landmarks**: All **56** tested routes render exactly one `<h1>`; `<main id="main-content">` and skip-to-content link verified across the layout.
- **Reduced Motion**: Playwright `reducedMotion: 'reduce'` verified `<MotionConfig reducedMotion="user">` disables animated marquee scrolling (`0` `.suvra-marquee-track` nodes rendered) and renders H1 immediately.
- **11-Viewport Matrix (`0` Horizontal Overflow)**: `2560x1440`, `1920x1080`, `1440x900`, `1280x800`, `1024x768`, `768x1024`, `640x400` (200% zoom reflow check), `430x932`, `390x844`, `360x800`, `320x568`, plus `844x390` mobile landscape all passed with `scrollWidth <= innerWidth` and zero bounding-box collisions across header CTAs, hero controls, floating launchers, and footer legal links.
- **`axe-core` CLI**: `NOT TESTED` (`axe-core` CLI binary not present in container; run `@axe-core/cli` externally against staging URL).
