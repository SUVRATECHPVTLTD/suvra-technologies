# Frontend Architecture — Suvra Technologies

## 1. Architectural Overview

The Suvra Technologies frontend is a static-first React 19 Single Page Application built with TypeScript, Vite 8 (Rolldown bundler), Tailwind CSS v4, React Router v7, and `motion/react`.

It separates **configuration**, **typed CMS fixtures**, **transport abstraction**, **reusable UI primitives**, and **lazy-loaded route modules** so the codebase can transition directly to Cloudflare Workers + Hono + D1 (or be ported cleanly to Next.js App Router) without rewriting components.

## 2. Directory Topology

```text
├── public/                     # Static web assets served at /
│   ├── brand/logos/            # Official Option 4 light & dark PNG lockups/symbols
│   ├── brand/social/           # og-image-1200x630.png
│   ├── icons/                  # icon-192.png, icon-512.png
│   ├── _headers                # Cloudflare Pages security headers & static cache control
│   ├── _redirects              # Cloudflare Pages SPA fallback (/* /index.html 200)
│   ├── robots.txt              # Default staging protection (overwritten dynamically at dev/build)
│   └── site.webmanifest        # Root-relative PWA manifest icons
├── Suvra-Technologies-Brand-Assets/  # Immutable master & cross-platform brand kit
├── src/
│   ├── App.tsx                 # Route table, React.lazy code splitting, MotionConfig, Providers
│   ├── main.tsx                # Application bootstrap
│   ├── index.css               # Tailwind v4 @theme + semantic light/dark CSS tokens
│   ├── config/
│   │   ├── assistant.ts        # Feature gate & guardrails for Suvra AI Assistant
│   │   ├── currency.ts         # Centralized INR (₹ / en-IN) currency formatting and Custom Pricing labels
│   │   ├── motion.ts           # Centralized easing, duration, and variant tokens
│   │   ├── navigation.ts       # Shared nav registry: Call Us CTA, 4 service pillars, 10 industries, 22 location markets, company & footer links
│   │   ├── pricing.ts          # 14-service deliverables & public-safe Custom Pricing gate (zero draft prices in JS)
│   │   ├── seoRoutes.ts        # 52 public sitemap routes, preview-host guards, robots.txt & sitemap.xml builders
│   │   └── site.ts             # Official corporate facts, brand asset paths, env/origin resolution
│   ├── types/
│   │   ├── assistant.ts        # ChatApiRequest, ChatApiResponse & AssistantAdminConfig contracts
│   │   ├── cms.ts              # Strict TypeScript domain contracts & ApiResult<T>
│   │   └── pricing.ts          # ServicePricingConfig & ServicePublicPricing contracts
│   ├── data/
│   │   ├── assistantKnowledge.ts # Unified knowledge builder synced to site/pricing/services/industries
│   │   ├── company.ts          # Comparison, ecosystem, 7-step tracks, products, blueprints, blog, FAQs, 22 location markets, careers
│   │   ├── industries.ts       # 10 target industries
│   │   └── services.ts         # 14 services across 4 disciplines
│   ├── services/
│   │   ├── apiClient.ts        # Backend-ready API client (local fixtures + VITE_API_BASE_URL fetch)
│   │   ├── assistantClient.ts  # Assistant transport + graceful 429/error fallback
│   │   └── faqEngine.ts        # Zero-cost English/Hindi/Hinglish FAQ engine + prompt/currency guardrails
│   ├── context/
│   │   ├── ThemeContext.tsx    # Light/Dark state synced to <html>.dark and suvra-theme key
│   │   └── ToastContext.tsx    # Accessible live-region toast notifications
│   ├── components/
│   │   ├── chatbot/            # AssistantProvider, AssistantLauncher, AssistantPanel, Header, Message, Input, SuggestedQuestions
│   │   ├── layout/             # Capsule Header (xl single-row + lg Priority Nav), ServicesMegaMenu, IndustriesMenu, LocationsMegaMenu, CompanyMenu, CallUsButton, MobileNavigation, Footer, Layout
│   │   ├── home/               # HeroAndIntro (Hero, CapabilityStrip, AboutOverviewSection), ServicesAndModel, EcosystemAndProcess, ProofAndConversion
│   │   ├── company/            # FounderExecutiveProfile (photo-free editorial architecture)
│   │   ├── cards/              # ServiceCard, IndustryCard, ProductCard, ProjectCard, BlogCard
│   │   ├── forms/              # FormField, MultiStepEnquiryForm (INR-only budgets)
│   │   └── ui/                 # BrandMark, Container, Breadcrumbs, ThemeToggle, FAQAccordion, ServiceDiagram, FloatingWhatsApp, SeoHead, FeedbackStates, MotionPrimitives, BackToTop, Toast
│   └── pages/
│       ├── HomePage.tsx
│       ├── ServicesPages.tsx
│       ├── IndustriesPages.tsx
│       ├── ProductsAndWorkPages.tsx
│       ├── CompanyPages.tsx
│       └── ResourcesAndContactPages.tsx
└── docs/                       # Architecture, Phase 3 QA/Security/Perf/Release, Route, Design, Brand, and Backend contracts
```

## 3. Key Technical Decisions

### 3.1 Code Splitting & Vendor Chunking
- Every non-home page module in `src/App.tsx` is lazy-loaded with `React.lazy()` and `<Suspense fallback={<RouteFallback />} />`.
- `vite.config.ts` configures `build.rolldownOptions.output.manualChunks` to separate `react-vendor` (`103.0 kB` gzip), `motion-vendor` (`100.1 kB` gzip), `router-vendor` (`21.0 kB` gzip), and `icons-vendor` (`9.0 kB` gzip) from the application entry (`82.6 kB` gzip) and lazy page bundles (`2.0–11.2 kB` gzip each).

### 3.2 Anti-FOUC Dual-Theme Synchronization
- An inline `<script>` in `index.html` resolves `localStorage.getItem('suvra-theme')` or `window.matchMedia('(prefers-color-scheme: dark)')` prior to first paint and applies/removes `.dark` on `<html>`.
- `ThemeContext.tsx` synchronizes runtime toggles cleanly without hydration or flash issues.

### 3.3 Cloudflare Workers / Pages Compatibility
- **Zero Node.js Runtime Dependencies in `src/`**: Verified zero imports of `fs`, `path`, `crypto`, `http`, `express`, `dotenv`, or `@google/genai` inside `src/`.
- **Clean `package.json` Dependencies**: Unused starter backend/AI packages (`@google/genai`, `express`, `dotenv`, `@types/express`) are excluded from `package.json`, keeping the dependency graph focused on the static Cloudflare Pages/Workers frontend bundle (`tsx` supports TypeScript utility scripts and `scripts/verify-browser.mjs` drives headless Chromium regression tests).
- **SPA Routing & Edge Headers on Cloudflare Pages**: `public/_redirects` routes `/* /index.html 200` so direct visits and browser refreshes on nested routes (e.g., `/services/website-development`) render cleanly while unknown paths fall through to React Router's `<NotFoundPage />`. `public/_headers` configures `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, immutable asset caching on `/assets/*`, and `must-revalidate` on `/index.html`.
- **Cloudflare Workers Static Assets Note**: If deploying via Wrangler Workers Static Assets instead of Cloudflare Pages, set `"assets": { "directory": "./dist", "not_found_handling": "single-page-application" }` in `wrangler.jsonc`.
