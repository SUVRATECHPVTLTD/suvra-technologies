# Production Deployment Checklist — Suvra Technologies

Complete these steps in order when transitioning from preview/staging to the verified production domain.

## 1. Pre-Launch Legal & Commercial Gate (`PENDING`)
- [ ] Complete legal counsel and founder sign-off across `/privacy-policy`, `/terms-and-conditions`, `/refund-policy`, and `/cookie-policy`, then follow `docs/LEGAL-POLICY-PUBLICATION-CHECKLIST.md` to mark approved documents `published` (`isIndexable: true`, valid `effectiveDate`).
- [ ] Verify whether any service pricing should remain `Custom Pricing` or be approved for publication inside the future D1 Admin Console (`pricingStatus: 'approved'` & `isPublished: true`, exclusively `INR ₹`).
- [ ] Confirm official company email (`ofclsuvratech@gmail.com`), phone/WhatsApp (`+91 7281921311`), and headquarters address (`Ramdyalu, Muzaffarpur, Bihar, India – 842002`) remain accurate.

## 2. Domain & Cloudflare Workers Static Assets Deployment (`PENDING`)
- [ ] Purchase and configure the official custom domain in Cloudflare DNS.
- [ ] Configure Cloudflare Git deployment / CI deploy using root `wrangler.jsonc` (Worker `www`):
  - Build command: `bun run build`
  - Deploy command: `npx wrangler deploy --assets=./dist --name=www`
  - Build output directory: `dist`
  - Node.js version: `22`
- [ ] Set build environment variables for **Production** (only when ready for search indexing):
  - `SITE_URL=https://<official-domain>`
  - `VITE_SITE_URL=https://<official-domain>`
  - `ALLOW_INDEXING=true`
  - `VITE_ALLOW_INDEXING=true`
  - `GOOGLE_SITE_VERIFICATION=<token-from-gsc>` (optional)
  - `VITE_ENABLE_ASSISTANT_AI=false` (keep `false` until Cloudflare Workers `/api/chat` is deployed)
- [ ] Keep **Preview** branch deployments strictly set with `ALLOW_INDEXING=false` and `VITE_ALLOW_INDEXING=false` (or blank `SITE_URL`) so `https://www.suvratech.workers.dev` and `*.workers.dev` previews stay `noindex, nofollow`.
- [ ] Review `public/_headers` and built `dist/_headers` before production launch: B10-A already enforces strict `Content-Security-Policy` (externalized `/theme-init.js`, `frame-ancestors 'self'`) and automatically omits preview `X-Robots-Tag: noindex` ONLY when `ALLOW_INDEXING=true` + verified non-preview `SITE_URL` are provided (`docs/B10-PRODUCTION-DEPLOYMENT-RUNBOOK.md`, `docs/B10-SEO-PRERENDERING-AND-INDEXING-REPORT.md`).

## 3. Search Console & Post-Deploy Verification (`PENDING — B10-B GATE-13`)
- [ ] Verify `<meta name="robots" content="index, follow" />` on production HTML and `noindex, nofollow` on `https://www.suvratech.workers.dev` and `*.workers.dev` preview URLs.
- [ ] Verify `https://<official-domain>/robots.txt`, `https://<official-domain>/sitemap.xml`, and direct nested route HTTP `200` access across all 57 prerendered public routes.
- [ ] Submit `sitemap.xml` in Google Search Console only after Owner approval (`GATE-13`).
- [ ] Run external `lighthouse` (Performance, Accessibility, Best Practices, SEO) and `@axe-core/cli` scans against the live staging and production URLs (`docs/B10-ACCESSIBILITY-AND-PERFORMANCE-REPORT.md`).

## 4. Future Backend, Admin Console & AI Activation (`PENDING — B10-B Remote Cloud Cutover`)
- [ ] Run `node scripts/validate-production-release.mjs --target staging|production --check-deploy-refusal` before every remote cutover (`docs/B10-STAGING-DEPLOYMENT-RUNBOOK.md`, `docs/B10-PRODUCTION-DEPLOYMENT-RUNBOOK.md`).
- [ ] Provision remote Cloudflare resources (`D1`, `R2`, `Workers AI` binding, `Rate Limiting` binding, `Turnstile` widget, `Zero Trust Access`) and deploy `workers/suvra-api/` (`B01–B10-A` implemented & tested locally).
- [ ] Deploy the isolated Admin Console (`/apps/admin/` -> `dist-admin/`) separately from public `www` (e.g., `admin.<official-domain>`) behind **Cloudflare Zero Trust Access** (`<= 50` free seats) with `ENFORCE_ZERO_TRUST="true"`, `DEV_AUTH_BYPASS="false"`, and `ADMIN_ALLOWED_ORIGINS` restricted to the Zero Trust origin (`docs/B10-ZERO-TRUST-ADMIN-DEPLOYMENT-GUIDE.md`).
- [ ] Set `VITE_API_BASE_URL` and `VITE_TURNSTILE_SITE_KEY` after staging Turnstile validation (`docs/B10-TURNSTILE-AND-ENQUIRY-ACTIVATION-GUIDE.md`).
- [ ] Enable `ENABLE_ASSISTANT_AI="true"`, `ASSISTANT_PROVIDER_MODE="workers_ai"`, `VITE_ENABLE_ASSISTANT_AI="true"`, and `assistant_config.ai_backend_enabled = 1` only after legal disclosure sign-off and live `@cf/meta/llama-3.1-8b-instruct-fp8-fast` Neuron accounting (`docs/B10-AI-PRODUCTION-ACTIVATION-GUIDE.md`).
