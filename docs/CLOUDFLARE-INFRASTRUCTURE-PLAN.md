# Cloudflare Infrastructure & OCI Hybrid Plan — Suvra Technologies

**Status**: `PLANNING SPECIFICATION — NOT YET PROVISIONED`  
**Strategy**: Cloudflare-First Edge Platform + Selective Oracle Cloud Infrastructure (OCI) Off-Site Backup & Tunnel Compute

---

## 1. Environment Separation Topology

| Environment | Frontend Host | API Worker | Database & Storage | Search Indexing |
|---|---|---|---|---|
| **Local Dev** | Vite `http://localhost:3000` | `wrangler dev --local` (`workers/suvra-api`) | Local Miniflare D1 SQLite & local R2 buckets (`PUBLIC_MEDIA_BUCKET`, `PRIVATE_ATTACHMENTS_BUCKET`) | `noindex, nofollow` + `Disallow: /` |
| **Preview / Staging** | `https://www.suvratech.workers.dev` (`ALLOW_INDEXING="false"`) | `suvra-api-staging` Worker | `suvra-d1-staging`, `suvra-r2-staging` | `noindex, nofollow` + `Disallow: /` |
| **Production** | Custom Domain on Cloudflare Workers Static Assets (`ALLOW_INDEXING="true"`) | `api.<domain>` custom route (`suvra-api-prod`) | `suvra-d1-prod`, `suvra-r2-prod` | `index, follow` + production `sitemap.xml` |

---

## 2. Cloudflare Services Blueprint

### 2.1 Cloudflare Workers Static Assets (`www`, `dist/`)
- **Build Configuration**: `bun run build` outputting `dist/`, Node.js `22`, configured via root `wrangler.jsonc` (`"name": "www"`, `workers_dev: true`, preview origin `https://www.suvratech.workers.dev`).
- **SPA Routing & Headers**: Native Workers Static Assets SPA fallback (`"not_found_handling": "single-page-application"` in `wrangler.jsonc`) paired with `public/_headers` (immutable caching for `/assets/*` and `/brand/*`). Legacy `_redirects` catch-all rules are omitted so Cloudflare redirect validation (code `100324`) never triggers an infinite loop.
- **Pre-Launch Header Adjustment**: Remove preview `X-Robots-Tag: noindex, nofollow` and enforce production `Content-Security-Policy` on the custom production domain only.
- **Future SEO Edge Enhancement (`HTMLRewriter` / Prerendering)**: Because static `dist/index.html` is served as the SPA shell to non-JS bots, Phase 2 can optionally attach a Worker using `HTMLRewriter` (or build-time SSG prerendering for the `53` indexable routes) so social unfurlers (`og:title`, `og:description`) receive route-specific meta tags without JS execution.

### 2.2 Cloudflare Workers + Hono (`workers/suvra-api`)
- **Structure (Isolated Backend Package)**:
  - `workers/suvra-api/wrangler.jsonc` (`local`, `staging`, `production` environments)
  - `workers/suvra-api/src/index.ts` & `src/app.ts` (Hono app factory, requestId, security headers, CORS, body limit, error boundary)
  - `workers/suvra-api/src/routes/{health,version,...}.ts` (B01 liveness/version; future B02+ `enquiries`, `pricing`, `chat`, `admin`)
  - `workers/suvra-api/src/middleware/*` (security headers, CORS, body limit, PII-safe logger, plus future Turnstile, rate limit, Zero Trust auth)
- **CPU & Concurrency**: Free tier allows `10 ms` CPU time per invocation (`100,000` requests/day). Keep route logic lean: validate with Zod, run indexed D1 queries, and offload email/webhook dispatches via `ctx.waitUntil()`.

### 2.3 Cloudflare D1 + Drizzle ORM
- **Instances**: Separate `suvra-d1-staging` and `suvra-d1-prod` databases (account limit `10` DBs, `500 MB` max per DB on Free plan).
- **Operational Guard**: Keep `services`, `industries`, and `locations` static in Vite so page views consume zero D1 row reads.

### 2.4 Cloudflare R2 Object Storage *(B06 Implemented Locally; Remote Buckets Deferred)*
- **Two Strict Buckets (Standard Storage Tier only via `MEDIA_STORAGE_TIER_POLICY="standard_only"` — never Infrequent Access on Free tier)**:
  1. `PUBLIC_MEDIA_BUCKET` (`suvra-public-media-local` locally; future `suvra-public-media`): Strictly verified, Owner-approved `public_cms` visuals (`PNG`, `JPEG`, `WebP` `<= 5 MiB`), served via `/api/media/:assetId` only when `ENABLE_PUBLIC_MEDIA_DELIVERY="true"` and actively linked to published CMS entries.
  2. `PRIVATE_ATTACHMENTS_BUCKET` (`suvra-private-attachments-local` locally; future `suvra-private-attachments`): Confidential PDF/image authorization evidence and client attachments (`<= 10 MiB`) uploaded via Worker-mediated `120s` HMAC `X-Upload-Token` sessions and accessible only via Owner-only `60s` `X-Download-Token` streams behind Zero Trust.
- **Lifecycle & Reconciliation**: Quarantine-first two-phase promotion; bounded `POST /api/admin/media/reconcile` (`LIMIT 50`) cleans up expired upload sessions and orphan keys cleanly, paired with future bucket lifecycle rules at remote provisioning.

### 2.5 Cloudflare Turnstile & WAF
- **Turnstile Widget**: Invisible or managed mode embedded on `/start-a-project` and `/contact` (`VITE_TURNSTILE_SITE_KEY`), verified server-side via `TURNSTILE_SECRET_KEY`.
- **Hostname Pinning**: Restrict widget allowed hostnames strictly to `localhost`, `*.pages.dev` preview hostname, and `<official-domain>` (`10` hostnames max per widget, `20` widgets free).

### 2.6 Cloudflare Zero Trust (Access)
- **Protected Surfaces**: `admin.<domain>/*` and `api.<domain>/api/admin/*`.
- **Policy**: Enforce identity authentication (Google Workspace / GitHub / One-Time Email PIN) restricted exclusively to explicit owner/editor allowlisted email addresses (`<= 50` free seats).
- **Verification**: API Worker independently validates `CF-Access-Jwt-Assertion` signature and `aud` claim (`CLOUDFLARE_ACCESS_AUD`) — never trusting headers unverified.

### 2.7 Cloudflare DNS, TLS & Workers AI
- **DNS / TLS**: Full (Strict) SSL/TLS mode, HSTS enabled once custom domain DNS propagation succeeds, Universal SSL active, Always Use HTTPS enabled.
- **Workers AI (`env.AI`)**: **B07 Implemented Locally (Remote Binding Deferred)**: `CloudflareWorkersAiProvider` wraps `env.AI.run()` with approved models from `VERIFIED_WORKERS_AI_MODELS` (`ASSISTANT_AI_MODEL`, default `@cf/meta/llama-3.1-8b-instruct-fp8-fast`), while `workers/suvra-api/wrangler.jsonc` keeps `ENABLE_ASSISTANT_AI="false"` and `ASSISTANT_PROVIDER_MODE="disabled"` until cloud provisioning is authorized.

---

## 3. Selective Oracle Cloud Infrastructure (OCI) Layer

OCI Always Free resources (provisioned strictly inside the tenancy's **home region**) serve two targeted roles without introducing premature operational sprawl:

1. **Off-Site Encrypted Backup Vault (`B09` Implemented Locally — Remote Disabled)**:
   - **OCI Object Storage (`20 GB` Always Free Allowance · `10 GB` Suvra Internal Safety Ceiling)**: Target private bucket `suvra-encrypted-backups` receiving encrypted D1 snapshots and deduplicated R2 media/attachment backups executed via the standalone portable runner (`tools/backup/`) using `AES-256-GCM` chunked encryption and `HMAC-SHA256` signed manifests (avoiding `10 ms` Free Worker CPU timeouts).
   - **Restore Verification Cadence**: Automated local CI verification and monthly Owner-authorized isolated restore drills validating SQLite `integrity_check`, `22`-table schema/row fingerprints, R2 SHA-256 digests, and Post-Restore Security Reconciliation (`BACKUP_REMOTE_ENABLED=false` by default).
2. **Future Heavy Compute / Background Workers (Phase 3+ Only If Needed)**:
   - **Compute (`VM.Standard.A1.Flex`)**: Up to `2` Ampere A1 OCPUs + `12 GB` RAM Always Free (note: OCI monitors idle compute instances; deploy only once genuine steady workload exists, such as document OCR, PDF proposal rendering, or scheduled data pipelines).
   - **Zero Public Ingress Rule**: Any OCI VM sits inside a private VCN subnet with zero open public inbound ports (`0.0.0.0/0` blocked), exposed exclusively outbound via **`cloudflared` (Cloudflare Tunnel)** gated behind Cloudflare Zero Trust service tokens.
