# Frontend Design Freeze — Suvra Technologies

**Status**: `FROZEN FOR BACKEND INTEGRATION` (Phase 4 Baseline)  
**Approved Design System**: Corporate Technical Precision (Light & Dark Themes)  
**Rule**: No structural redesign, homepage section reordering, navigation expansion, or copy invention may proceed after this freeze without explicit project owner approval.

---

## 1. Verified Corporate Identity & Truthfulness Freeze

Centralized in `src/config/site.ts` and frozen across UI, metadata, and structured data:

- **Company Name**: `Suvra Technologies`
- **Positioning**: `Technology & Innovation Company`
- **Tagline**: `Engineering Tomorrow. Empowering Today.`
- **Founder & CEO**: `Ravi Ranjan` (`https://www.linkedin.com/in/ravimeranjan/`)
- **Established**: `2026`
- **Sole Physical Headquarters**: `Ramdyalu, Muzaffarpur, Bihar, India – 842002`
- **Contact & Business WhatsApp**: `ofclsuvratech@gmail.com` · `+91 7281921311` (`tel:+917281921311` / `https://wa.me/917281921311`)
- **SUVRIXA Separation**: Mentioned strictly as Ravi Ranjan's separate student-focused local second-hand book initiative—never as a Suvra Technologies product or subsidiary.
- **Zero Fabrications**: No client testimonials, fake case metrics, revenue figures, fake team members, or unverified Google/AWS/Microsoft/Cloudflare partner badges.

---

## 2. Brand Asset & Photo-Free Leadership Freeze

- **Official Emblem**: Option 4 geometric ST monogram stored immutably in `/Suvra-Technologies-Brand-Assets/` and mirrored byte-for-byte into `/public/brand/logos/` and `/public/brand/social/`.
- **Component Gate**: All brand marks render exclusively via `BrandMark`, `BrandHorizontalLockup`, or `BrandSymbol` (`src/components/ui/BrandMark.tsx`):
  - Light surfaces: `horizontal-light.png` / `symbol-light-background.png`
  - Dark surfaces: `horizontal-dark.png` / `symbol-transparent.png`
  - Never expose `"Option 4"` selection text in user-facing UI.
- **Photo-Free Founder & Leadership Policy**:
  - `FOUNDER_EXECUTIVE_PROFILE.displayMode` is frozen at `'editorial_typography'`.
  - `optionalMedia.enabled` defaults strictly to `false` (`imageUrl: null`).
  - No portraits, AI-generated avatars, stock headshots, silhouette placeholders, or `"Photo pending"` messages are permitted on `/`, `/founder`, `/about`, or `/team`.

---

## 3. Visual Tokens, Typography & Accessibility Freeze

- **Typography**: `Space Grotesk` (display headings), `Inter` (body copy), `JetBrains Mono` (indices, technical metadata, metrics).
- **Theme Tokens (`src/index.css`)**:
  - Light canvas `#F8FAFC`, surface `#FFFFFF`, elevated `#F1F5F9`, primary text `#0F172A`, accent `#2563EB`
  - Dark canvas `#071426`, surface `#0F172A`, elevated `#162238`, primary text `#F8FAFC`, accent `#06B6D4`
- **Accessibility**: WCAG 2.2 AA contrast targets, `a[href="#main-content"]` skip link, `main#main-content`, semantic landmarks, keyboard `Escape` dismissal + focus restoration, and `@media (prefers-reduced-motion: reduce)` fallbacks.

---

## 4. Enterprise Header, Mega Navigation & Footer Freeze

- **Desktop Capsule Header (`Header.tsx`)**: Sticky floating glass capsule (`h <= 90px`, strictly single row from `1024px` to `2560px`).
- **Top-Level Navigation Items (`8` total — no redundant `Home` link; brand logo links to `/`)**:
  1. `Services` (hover-intent mega menu: Featured Solutions + 4 grouped columns covering all `14` services + `View All 14 Services` + `Get Proposal`)
  2. `Industries` (hover-intent dropdown covering all `10` core industries)
  3. `Locations` (hover-intent mega panel listing all `22` geographic coverage targets across 6 regional columns, linking 5 dedicated pages + 17 directory anchors)
  4. `Company` (dropdown covering `7` items: About Us, Founder & Leadership, Team, Products & Innovation, Vision & Mission, Engineering Quality, FAQs)
  5. `Portfolio`
  6. `Blog`
  7. `Careers`
  8. `Contact`
- **Header Right Utility Cluster**: Circular Light/Dark `ThemeToggle` + Animated `CALL US` pill CTA (`CallUsButton.tsx` -> `tel:+917281921311`, breathing glow disabled under reduced motion).
- **Mobile Navigation (`MobileNavigation.tsx`)**: Full slide-over drawer `< 1024px` with collapsed-by-default accordions for Services, Industries, Locations, and Company.

---

## 5. Frozen 15-Section Homepage Hierarchy (`HomePage.tsx`)

Sections appear in this exact customer-first vertical sequence above `Footer`:

1. `HeroSection` (Engineering Tomorrow. Empowering Today. + 4-node interactive SVG capability diagram)
2. `CapabilityStrip` (4 indexed core entry tiles)
3. `CoreServicesSection` (featured core services + `Explore All 14 Services` CTA)
4. `BusinessTransformationSection` (Split dark Midnight Navy growth panel + bottleneck-to-solution comparison)
5. `InlineMidCta` (`Need a Solution Built Around Your Business?`)
6. `IndustriesPreview` (Interactive orbital 10-sector SVG ecosystem + detail tabpanel)
7. `PortfolioConceptPreview` (Concept demonstrations & architecture blueprints)
8. `ProcessTimeline` (7-phase interactive timeline with Website & Digital vs Software & Product tracks)
9. `TechnologyMarquee` (Pausable GPU-composited stack strip + filterable 13-platform grid with OCI span fix)
10. `ProductInnovationSection` (Proprietary software, mobile, SaaS & AI R&D tracks)
11. `AboutOverviewSection` (Dual-track summary: Client Services + Shared Engineering Core + Proprietary Products)
12. `FounderLeadershipSection` (Photo-free typography-led Ravi Ranjan executive block + SUVRIXA note)
13. `BlogPreviewSection` (Engineering articles preview)
14. `FaqSection` (Interactive accordion FAQs)
15. `FinalCtaSection` (`Let's build what comes next.`)
16. `Footer` (5-column layout: Brand with Option 4 ST `BrandSymbol` + Cyan/Dark/White wordmark, Services, Industries, Company & Resources, Locations + compact Contact Strip + Legal & Sitemap Bottom Bar)

---

## 6. Frozen Route, Commercial & Assistant Policies

- **58 Runtime Routes (`src/App.tsx`, `src/config/seoRoutes.ts`)**: `16` core pages (including `/sitemap`), `14` `/services/:slug`, `10` `/industries/:slug`, `5` indexable `/locations/:slug` (`/muzaffarpur`, `/patna`, `/bihar`, `/india`, `/international-services`), `4` `/case-studies/:slug`, `4` `/blog/:slug`, `4` noindex legal drafts (`/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, `/cookie-policy`), and custom `*` 404. The remaining `17` remote Indian city markets resolve via `/locations#<slug>` anchors without spawning thin doorway pages.
- **Commercial Currency & Pricing Freeze**: Exclusive Indian Rupees (`INR`, `₹`, `en-IN`). All `14` services currently stay at `startingPrice: null`, `pricingStatus: 'unpublished'`, `isPublished: false` (`Custom Pricing` / `Request a Quote`) in `src/config/pricing.ts`. Numeric quotations can only surface publicly via `GET /api/pricing` when leadership approves them in the protected Admin Console.
- **Floating Controls Freeze**: `FloatingWhatsApp` (`wa.me/917281921311`) stays a circular `#25D366` icon with zero permanent text label. `Suvra AI Assistant` (`AssistantLauncher` + `AssistantPanel`) operates in zero-cost Automated FAQ mode (`VITE_ENABLE_ASSISTANT_AI="false"`) with `500`-char input cap, English/Hindi/Hinglish routing, in-memory history only, and automatic fallback on API errors.
- **Motion Freeze**: All continuous decorative animations (`.suvra-marquee-track`, `.suvra-dash-flow`, `.suvra-orbit-slow`, `.suvra-orbit-halo`, `.suvra-call-glow`, SVG pulse circles) pause cleanly when off-screen, when `prefers-reduced-motion: reduce` is active, or when the browser tab is hidden (`html[data-page-hidden="true"]`).

---

## 7. Post-Freeze Change Governance

Any modification altering homepage section ordering, top-level navigation labels, brand assets, founder photo-free policy, INR quotation visibility, or visual theme tokens requires **explicit written approval from Ravi Ranjan (Founder & CEO)** and an updated release-gate run (`npm run lint`, `npm run build`, and `node scripts/verify-browser.mjs`).
