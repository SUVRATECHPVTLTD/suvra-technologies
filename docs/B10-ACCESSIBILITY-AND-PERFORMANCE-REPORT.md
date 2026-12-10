# Suvra Technologies — B10 Accessibility & Performance Report

**Covered Sections**: 70–71  
**Policy Note**: All metrics below are **factual local production-preview measurements** (`bun x vite preview` serving built `dist/`). Zero Lighthouse scores or live field Chrome UX telemetry are fabricated.

---

## 1. Accessibility Verification Summary (Target: WCAG 2.2 AA — Section 71)

### Automated Playwright Accessibility & Layout Checks (Built `dist/`, Exit `0`)

| Check Category | Tested Scope | Observed Result |
|---|---|---|
| **Mobile `320x568` Horizontal Overflow** | `/`, `/services`, `/contact`, `/start-a-project`, `/faq`, `/privacy-policy` | `overflowPx: 0` across all `6` tested routes |
| **Mobile `390x844` Horizontal Overflow** | `/`, `/services`, `/contact`, `/start-a-project`, `/faq`, `/privacy-policy` | `overflowPx: 0` across all `6` tested routes |
| **Desktop `1280x800` Layout & Landmarks** | All tested routes (`h1Count === 1`, `mainCount === 1`, `<header>`, `<footer>`) | `100%` semantic landmark & single-`h1` compliance |
| **Skip Navigation Link (`Tab`)** | `/` initial `Tab` focus target | Moves focus cleanly to `"Skip to main content"` (`<a href="#main-content">`) |
| **Accessible Names & Alt Text** | All `<button>` and `<img>` elements on tested routes | `unnamedButtons: 0`, `imgsMissingAlt: 0` (`7/7` loaded images intact on `/`) |
| **Form Label Associations** | `/contact` form inputs, selects, textareas | `formLabelsOk: true` (`100%` explicitly labeled) |
| **Reduced Motion & Theme Contrast** | `prefers-reduced-motion: reduce` + Light/Dark modes | Both themes rendered cleanly (`darkThemeApplied: true`, `reducedMotion: true`) |
| **Dialog Keyboard Handling** | `#suvra-assistant-dialog` (`role="dialog"`, `Escape` handler) | Opens, focuses input, and closes on `Escape` (`AssistantPanel.tsx`) |

### Mandatory Manual Pre-Launch Checks Still Required (Cannot Be Claimed Automated-Only)
- Screen reader end-to-end walkthrough (NVDA / VoiceOver) across Services mega-menu, Mobile drawer focus order, Assistant dialog, and Project Intake form.
- 200% browser zoom text reflow check & Windows High Contrast / Forced Colors audit.
- Full `@axe-core/cli` audit on live deployed staging URL (`B10-B`).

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
