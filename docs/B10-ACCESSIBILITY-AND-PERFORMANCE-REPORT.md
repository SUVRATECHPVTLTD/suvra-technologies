# Suvra Technologies — B10 Accessibility & Performance Report

**Covered Sections**: 70–71  
**Policy Note**: All metrics below are **factual local production-preview measurements** (`bun x vite preview` serving built `dist/`). Zero Lighthouse scores or live field Chrome UX telemetry are fabricated.

---

## 1. Accessibility Verification Summary (Target: WCAG 2.2 AA — Section 71, B10-R2.11)

### Automated Playwright & Local `axe-core` Accessibility Checks (Built `dist/`, Public & Admin UI, Exit `0`)

| Check Category | Tested Scope | Observed Result |
|---|---|---|
| **Mobile `320x568` Horizontal Overflow** | `/`, `/services`, `/contact`, `/start-a-project`, `/faq`, `/privacy-policy` | `overflowPx: 0` across all `6` tested routes |
| **Mobile `390x844` Horizontal Overflow** | `/`, `/services`, `/contact`, `/start-a-project`, `/faq`, `/privacy-policy` | `overflowPx: 0` across all `6` tested routes |
| **Desktop `1280x800` Layout & Landmarks** | All tested routes (`h1Count === 1`, `mainCount === 1`, `<header>`, `<footer>`) | `100%` semantic landmark & single-`h1` compliance |
| **Skip Navigation Link (`Tab`)** | `/` initial `Tab` focus target & Admin `#admin-main-content` | Moves focus cleanly to `"Skip to main content"` (`<a href="#main-content">`) and Admin `<a href="#admin-main-content">` |
| **Accessible Names & Alt Text** | All `<button>` and `<img>` elements on tested routes | `unnamedButtons: 0`, `imgsMissingAlt: 0` (`7/7` loaded images intact on `/`) |
| **Form Label Associations** | `/contact`, `MultiStepEnquiryForm`, `FormField`, `ConfirmDialog` | `formLabelsOk: true` (`100%` explicitly labeled; `role="alert"` error alerts) |
| **Reduced Motion & Theme Contrast** | `prefers-reduced-motion: reduce` + Light/Dark modes | Both themes rendered cleanly; drawers & Assistant respect `useReducedMotion()` |
| **Dialog Keyboard Handling** | `#suvra-assistant-dialog`, `MobileNavigation`, Admin `ConfirmDialog`, Admin mobile drawer | Focus enters on open, Tab contained where modal (`ConfirmDialog`/`MobileNavigation`), `Escape` closes and restores focus |
| **Free Dev-Only `axe-core` Checks (`b10R2Accessibility.test.ts`)** | `7` built `dist/` HTML routes (`/`, `/services`, `/contact`, `/start-a-project`, `/faq`, `/privacy-policy`, `/404.html`) + `6` mounted interactive Public/Admin trees (`MultiStepEnquiryForm`, `MobileNavigation`, `AssistantPanel`, `ConfirmDialog`, `AccessStatusScreen`, `AdminLayout`) | **`0` `axe-core` violations across all `13` targets** (`color-contrast` excluded in headless JSDOM CSS mode) |

### Narrowly-Justified Accessibility Fixes Implemented (`B10-R2.11`, Preserving Approved Branding)
- **Public (`src/`)**: `MultiStepEnquiryForm.tsx` replaced bare `div[aria-label]` with semantic `role="progressbar"` (`aria-valuemin`/`aria-valuemax`/`aria-valuenow`) and corrected `h3`->`h2` heading hierarchy; `Layout.tsx` updated floating controls wrapper to semantic `<aside>`; `AssistantLauncher.tsx` set `aria-hidden="true"` on the duplicate visual hover span; `MobileNavigation.tsx` added `Tab` focus containment and `useReducedMotion()`; `AssistantPanel.tsx` set explicit `aria-modal="false"` and reduced-motion zero-duration transitions.
- **Admin (`apps/admin/src/`)**: `AdminLayout.tsx` added `#admin-main-content` skip link and target `<main>`, `Escape` closing, focus entry/restoration, and `Tab` focus trap on mobile drawer; `ConfirmDialog.tsx` added focus entry/restoration, `Tab` trapping, `<label htmlFor="confirm-dialog-reason">`, `aria-describedby`, `aria-invalid`, and `role="alert"` error messaging; `AccessStatusScreen.tsx` wrapped unauthenticated/`403` states in `<main id="admin-main-content">` with `role="status"`/`role="alert"`.
- **Development-Only Tooling Added**: Installed `axe-core`, `jsdom`, and `@types/jsdom` strictly in root `devDependencies` (zero production bundle inclusion, zero paid services activated).

### Mandatory Scope Boundaries & Manual Pre-Launch Checks Still Pending
- **Automated `axe-core` + JSDOM checks do NOT establish complete WCAG 2.2 AA conformance** (notably, computed CSS contrast rules do not run in JSDOM and real visual reflow/assistive speech output cannot be verified statically).
- **Pending Manual Assistive-Technology Checks (`B10-B`)**: Screen reader end-to-end walkthrough (NVDA / VoiceOver / TalkBack) across Services mega-menu, Mobile drawer, Assistant dialog, Project Intake form, and Admin workflows; real-browser 200% zoom text reflow check; Windows High Contrast / Forced Colors audit; and full visual/contrast check on deployed staging URLs.

## 1A. Protected Development-State Invariance Verification (`B10-R2.11`)

- Executed `src/__tests__/b10R2ProtectedState.test.ts` using a disposable isolated fixture workspace containing a populated representative `.wrangler/state` (SQLite `D1` database + `R2` media blob + metadata JSON).
- Verified `assertIsolatedPersistDir` rejects the repository default `.wrangler/state` path, executed full Public (`dist/`) + Admin (`dist-admin/`) builds plus isolated `wrangler d1 migrations apply --local --persist-to <isolatedDir>`, and confirmed original file inventory (`3` files), exact byte sizes, SQLite row contents, and SHA-256 digests remained **100% identical** while the real repository `workers/suvra-api/.wrangler/state` stayed absent/untouched.

---

## 2. Website Performance & Free-Tier Efficiency (Section 70)

### Production Bundle Breakdown (`bun run build`, Vite 8 + Rolldown)
- Main CSS (`dist/assets/index-*.css`): `97.20 kB` raw / `16.15 kB` gzip
- Main App Entry JS (`dist/assets/index-*.js`): `385.85 kB` raw / `96.80 kB` gzip
- React Vendor Chunk: `210.01 kB` raw / `65.58 kB` gzip | Motion Vendor Chunk: `135.63 kB` raw / `44.52 kB` gzip | Router Vendor Chunk: `38.85 kB` raw / `13.95 kB` gzip
- Route-level code splitting splits Services (`8.06 kB` gzip), Company (`5.83 kB` gzip), Industries (`1.53 kB` gzip), Resources/Contact (`9.86 kB` gzip), Products/Work (`3.42 kB` gzip), Legal (`3.17 kB` gzip) on demand.
- Static prerendering generates initial HTML so **0 Worker CPU/SSR invocations** are incurred per static route view.

### Local Headless Chromium Preview Laboratory Timing (`127.0.0.1:4190`, `dist/`)
*(Note: Localhost laboratory timings reflect warm local loopback serving rather than cellular/field conditions; external WebPageTest/Lighthouse on staging URL remains mandatory in `B10-B`.)*

| Route | TTFB (ms) | FCP (ms) | LCP (ms) | CLS | DOM Nodes |
|---|---|---|---|---|---|
| `/` | `6` | `128` | `740` | `0` | `2019` |
| `/services` | `4` | `204` | `656` | `0` | `874` |
| `/portfolio` | `3` | `120` | `536` | `0` | `454` |
| `/locations` | `4` | `184` | `520` | `0` | `857` |
| `/contact` | `6` | `144` | `608` | `0` | `389` |
| `/start-a-project` | `3` | `148` | `528` | `0` | `355` |
| `/services/website-development` | `2` | `200` | `524` | `0` | `687` |
| `/services/mobile-app-development` | `5` | `92` | `496` | `0` | `692` |
| `/services/ai-business-automation` | `2` | `184` | `520` | `0` | `688` |

**Engineering Targets for Live Staging/Production Field Review**: `LCP <= 2.5s`, `INP <= 200ms`, `CLS <= 0.1` — verified via staging synthetic mobile throttling in `B10-B`.
