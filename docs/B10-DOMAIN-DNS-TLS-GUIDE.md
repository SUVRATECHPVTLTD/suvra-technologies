# Suvra Technologies — B10 Domain, DNS & TLS Guide

**Covered Sections**: 9, 23–25, 28, 69 (`B10-B.4` Updated `2026-12-15`)  
**Current Owner Decision (`GATE-02`)**: `CUSTOM DOMAIN PURCHASE POSTPONED — OWNER-APPROVED TEMPORARY WORKERS.DEV INFRASTRUCTURE ACTIVE (LIVE WWW PRESERVED)`

---

## 1. Domain Selection, Deferral & Future Migration Rules (Section 23)

- **Owner Decision (`2026-12-15`)**: Under the `ZERO-COST FIRST` policy, Owner (`Ravi Ranjan`) explicitly postponed purchasing a custom domain.
- **Preserved Public Live Surface**: `https://www.suvratech.workers.dev` (`www` Worker, GitHub-connected) continues operating untouched as the existing public Search Console site.
- **Temporary Isolated `workers.dev` Subdomains (Account ID `98f006bee4385d7eb9111708b291723f`)**:
  - Staging Public Frontend: `https://suvra-staging.suvratech.workers.dev` (`env.staging` in `wrangler.jsonc`, `./dist-staging`, strictly `noindex, nofollow`)
  - Staging API Worker: `https://suvra-api-staging.suvratech.workers.dev` (`workers/suvra-api/wrangler.jsonc --env staging`, `workers_dev: true`, `preview_urls: false`)
  - Staging Admin Gateway: `https://suvra-admin-staging.suvratech.workers.dev` (`apps/admin/wrangler.jsonc --env staging`, Service Binding `API -> suvra-api-staging`, Access policy `Suvra-Owner-Only` pending attachment)
  - Future Restricted Production API/Admin (if activated before domain purchase): `https://suvra-api-prod.suvratech.workers.dev` and `https://suvra-admin-prod.suvratech.workers.dev`
- **No Premature Launch Claims**: Temporary `workers.dev` deployments (`restricted_workers_dev_deployment`) do not constitute an unrestricted business-critical custom-domain launch (`production_custom_domain_activation`) and never waive legal (`GATE-05`), Zero Trust (`GATE-06`), Turnstile (`GATE-04`), backup (`GATE-10`), or AI (`GATE-12`) gates.

---

## 2. Future Custom-Domain Migration Topology (`future_custom_domain_migration` — Section 24)

When the Owner selects and purchases the official domain (via Cloudflare Registrar at wholesale cost or an accredited `.in`/`.com` registrar), migrate solely through DNS/Wrangler configuration with **zero application code rewrites**:

1. **Ownership & Registrar Security**: Verify registrant contact details (aligned with `B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`), enable registrar lock, enable Cloudflare **DNSSEC**, and keep registrar/Cloudflare 2FA/passkeys active.
2. **Zone DNS Records (Zero Unapproved Wildcard Records)**:

| Record Name (Future Custom Domain) | Type | Target | Proxy Status | Purpose |
|---|---|---|---|---|
| `<official-domain>` (`@` or `www`) | Worker Custom Domain / Proxied CNAME | Cloudflare Workers `www` (`dist/`) | Proxied (Orange Cloud) | Canonical public website + static assets |
| Opposite host (`www` or `@`) | Proxied AAAA (`100::`) + Redirect Rule | `301` Redirect Rule -> Canonical host | Proxied | Single canonical origin without loops or duplicate indexing |
| `api.<official-domain>` | Worker Custom Domain | `suvra-api-prod` | Proxied | Custom-domain Public & Admin API origin (`workers_dev: false` on cutover) |
| `admin.<official-domain>` | Worker Custom Domain | `suvra-admin-prod` + Access | Proxied | Zero Trust Admin SPA + `/api/admin/*` gateway (`workers_dev: false` on cutover) |
| Email MX / SPF / DKIM / DMARC | DNS-only (`MX`/`TXT`) | Owner mailbox (`ofclsuvratech@gmail.com` or custom mail provider) | DNS-Only | Deliverability & anti-spoofing (`v=spf1 ...`, DMARC `p=quarantine`/`reject`) |

3. **Worker Configuration Changes at Custom-Domain Cutover**:
   - Update `workers/suvra-api/wrangler.jsonc` (`env.production`) and `apps/admin/wrangler.jsonc` (`env.production`) to attach Worker Custom Domains (`api.<official-domain>` / `admin.<official-domain>`) and set `workers_dev: false` cleanly.
   - Update `SITE_URL`, `VITE_SITE_URL`, `ALLOWED_ORIGINS`, `ADMIN_ALLOWED_ORIGINS`, `TURNSTILE_ALLOWED_HOSTNAMES`, `VITE_API_BASE_URL` (public frontend), and Cloudflare Access Self-Hosted application hostnames (`admin.<official-domain>` + optional `api.<official-domain>/api/admin/*`) while keeping `CUSTOM_DOMAIN_MIGRATION_APPROVED=true` for release validation.
   - Keep `https://www.suvratech.workers.dev` behavior untouched until Owner explicitly authorizes Search Console `301` migration to the custom domain (`GATE-13`).

---

## 3. TLS, HSTS & Edge Routing Baseline (Sections 25–26, 69)

1. **SSL/TLS Encryption Mode**: Set Cloudflare SSL/TLS strictly to **Full (Strict)** on any custom zone (or Workers edge native TLS). Never use `Flexible` or `Off`.
2. **Minimum TLS Version**: `TLS 1.2` (`TLS 1.3` enabled), **Always Use HTTPS = On**, **Automatic HTTPS Rewrites = On**.
3. **HSTS Caution**: Enable HSTS (`max-age=31536000; includeSubDomains`) only **after** verifying HTTPS on apex + every active subdomain for >= 7 days; defer `preload` until domain stability is confirmed.
4. **Native Edge 404 Handling (`Section 69`)**: Root `wrangler.jsonc` (both top-level `www` and `env.staging` -> `suvra-staging`) uses native `"html_handling": "drop-trailing-slash"` and `"not_found_handling": "404-page"` with zero `_redirects` files, returning HTTP `404` alongside `<meta name="robots" content="noindex, nofollow">` from `dist/404.html` / `dist-staging/404.html`.
5. **Preview URLs Disabled**: `preview_urls: false` is enforced across `wrangler.jsonc` (`env.staging`), `apps/admin/wrangler.jsonc`, and `workers/suvra-api/wrangler.jsonc` so unapproved `<version>-*.suvratech.workers.dev` preview URLs never expose Access-protected or API origins.
