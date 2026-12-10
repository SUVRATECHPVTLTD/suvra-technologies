# Suvra Technologies — B10 Free-Tier Verification Report

**Engineering Mandate**: `ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL`  
**Covered Sections**: 2, 23, 38, 39, 43, 53, 59, 60, 70, 72

---

## 1. Cost-Boundary Principle

All cloud architecture, quotas, circuit breakers, static prerendering, and backup limits are designed to operate within **₹0/month Free / Always Free limits**. Free-tier thresholds configured inside application code act as internal budget brakes and do **not** replace provider-level billing alerts or Owner account verification—if multiple apps share a Cloudflare or OCI tenancy, account-wide totals govern eligibility.

---

## 2. Service-by-Service Free-Tier Verification & App Ceilings

| Service / Layer | Zero-Cost Strategy & Engineering Guardrails | External Account Verification Required in `B10-B` |
|---|---|---|
| **Cloudflare Workers & Static Assets (`www`)** | Build-time static prerendering (`vite.config.ts` generates 57 static HTML files + `404.html`) eliminates recurring SSR CPU invocations on all known public routes. Root `wrangler.jsonc` deploys static assets (`assets.directory = ./dist`). | Confirm Cloudflare Workers Free daily request allowance across the entire account before routing public traffic. |
| **Cloudflare Workers (`suvra-api`)** | Runs strictly on API requests (`/api/*`). Pre-validated Zod schemas, bounded query limits, explicit `405`/`413` early rejects minimize CPU time per request. | Verify account-wide Worker request & CPU ceilings at launch. |
| **Cloudflare D1 (`DB`)** | Strictly bounded pagination (`limit <= 50` UI / `<= 250` CSV export), indexed lookup columns across 22 tables, non-chatty polling, and scheduled retention purge caps keep row reads/writes minimal (`0000`–`0005` migrations). Separate `suvra-d1-staging` and `suvra-d1-production` DBs remain within account DB count rules. | Confirm live Cloudflare D1 Free row-read, row-write, and storage usage across the target account. |
| **Cloudflare R2 (`PUBLIC_MEDIA_BUCKET` & `PRIVATE_ATTACHMENTS_BUCKET`)** | `MEDIA_STORAGE_TIER_POLICY="standard_only"` enforces Standard storage only (avoiding Infrequent Access minimum-storage-duration / retrieval surprises). Hard DB-enforced caps: `1 GiB` public media, `2 GiB` private attachments, max `5 MiB` image / `10 MiB` PDF, `20` pending uploads. Stays disabled (`ENABLE_MEDIA_STORAGE=false`) until screening + quota are verified. | Note: Enabling R2 on Cloudflare requires valid payment method/onboarding verification depending on current Cloudflare account rules, even for Free R2 usage tiers. Do not enable without Owner review. |
| **Cloudflare Zero Trust Access (`admin`)** | Admin console isolated for Owner/Editor access only (typically 1–5 accounts, well under Cloudflare Access Free 50-seat limit). | Verify Access Free seat quota & payment-method requirements cleanly on the live Cloudflare dashboard before activating Access. |
| **Cloudflare Turnstile** | Free widget quota integrated only on `/api/enquiries` and optional live `/api/chat`. Zero Turnstile dependency when those features remain disabled (`false`). | Confirm current Turnstile site widget and monthly quota terms on Cloudflare account. |
| **Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct-fp8-fast`)** | Disabled by default (`ENABLE_ASSISTANT_AI=false`, `ASSISTANT_PROVIDER_MODE=disabled`, `ai_backend_enabled=0`). Enforces strict daily application ceilings: **500 requests/day** and **8,000 Neurons/day** via atomic D1 reservations, circuit breaker, `450` output-token limit, `500` char input limit, and automatic fallback to local `faqEngine.ts` on exhaustion/failure. | Verify current model availability, free daily Neuron allowance (`10,000` historic daily benchmark, headroom preserved at `8,000`), and input/output Neuron pricing on Cloudflare Docs immediately prior to enabling AI. |
| **Oracle Cloud Infrastructure (OCI) Object Storage (`suvra-encrypted-backups`)** | Zero runtime npm dependencies in `tools/backup`. Hard application ceilings set conservatively at **`10 GB` (`10,000,000,000` bytes)** against OCI Always Free `20 GB` Object Storage, plus **`25,000` requests/month** (warning at `70%`, critical fail-closed at `90%`). Deduplicated incremental R2 encrypted blobs minimize storage & transfer growth. | Verify OCI tenancy home region, Always Free `20 GB` eligibility across all compartments, S3-compatible request rates/egress rules, and low-threshold Billing Budgets (`₹1`/`$1`) before remote backup activation. |
| **Domain Registration** | Custom domain selection deferred to Owner approval (`B10.2`). `₹0` spent during `B10-A`. Domain purchase is the **only intentional paid step** when Owner authorizes launch. | Owner selects registrar (Cloudflare Registrar wholesale/ICANN cost or preferred registrar). |
