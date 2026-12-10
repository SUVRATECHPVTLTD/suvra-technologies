# Suvra Technologies — B10 Domain, DNS & TLS Guide

**Covered Sections**: 9, 23–25, 28, 69  
**B10-A Status**: `PREPARED — NO DOMAIN PURCHASED OR DNS MODIFIED`

---

## 1. Domain Selection & Ownership Rules (Section 23)

- Official production domain is **not** invented or hardcoded during `B10-A`. `https://www.suvratech.workers.dev` remains strictly the Cloudflare Workers non-indexed preview host.
- When Owner (`Ravi Ranjan`) selects and purchases the official domain (via Cloudflare Registrar at wholesale cost or accredited `.in`/`.com` registrar):
  - Verify registrant contact/entity accuracy (aligned with legal entity decision in `B10-LEGAL-AND-PRIVACY-APPROVAL-MATRIX.md`), registrar lock enabled, and 2FA/passkeys on registrar + Cloudflare accounts.
  - Ensure WHOIS privacy protection complies with Indian/ICANN rules and monitor renewal alerts well before expiry.

## 2. Cloudflare DNS Architecture (Section 24)

| Record Name (Proposed Pattern) | Type | Target | Proxy Status | Purpose |
|---|---|---|---|---|
| `<official-domain>` (`@` or `www`) | Worker Custom Domain / Proxied CNAME | Cloudflare Workers `www` | Proxied (Orange Cloud) | Canonical public website + static assets |
| Opposite host (`www` or `@`) | Proxied AAAA/CNAME (`100::` / rule) | 301 Redirect Rule -> Canonical host | Proxied | Single canonical origin without loops or duplicate indexing |
| `<api-subdomain>` | Worker Custom Domain | `suvra-api` (production) | Proxied | Public & Admin API origin |
| `<admin-subdomain>` | Worker/Pages Custom Domain | `dist-admin/` + Access | Proxied | Zero Trust private Admin console |
| Email MX / SPF / DKIM / DMARC | DNS-only (`MX`/`TXT`) | Owner mailbox (`ofclsuvratech@gmail.com` or custom mail provider) | DNS-Only | Deliverability & anti-spoofing (`v=spf1 ...`, DMARC `p=quarantine`/`reject`) |

- Enable **DNSSEC** on the Cloudflare zone after domain delegation settles.
- **No Unapproved Wildcards**: Avoid wildcard `*` DNS records and wildcard TLS routes into production services.

## 3. TLS, HSTS & Header Baseline (Sections 25–26)

1. **SSL/TLS Encryption Mode**: Set Cloudflare SSL/TLS strictly to **Full (Strict)** (or Workers edge native TLS). Never use `Flexible` or `Off`.
2. **Minimum TLS Version**: `TLS 1.2` (`TLS 1.3` enabled), Always Use HTTPS = **On**, Automatic HTTPS Rewrites = **On**.
3. **HSTS Caution**: Enable HSTS (`max-age=31536000; includeSubDomains` only **after** verifying HTTPS on apex + every active subdomain for >= 7 days; defer `preload` until domain stability is confirmed).
4. **Canonical Redirect Rule**: Single-hop `301` between secondary host and canonical origin while preserving path and query strings; test zero redirect loops.
5. **Custom 404 Edge Option (`Section 69`)**: Root `wrangler.jsonc` keeps `"not_found_handling": "single-page-application"` with zero `_redirects` file during static-only preview/launch (`NotFoundPage.tsx` outputs `<meta name="robots" content="noindex, nofollow">` to prevent soft-404 indexing, and `dist/404.html` is generated). If strict HTTP `404` edge status is required post-launch without hurting static zero-CPU serving on the 57 known routes, attach a minimal Worker `fetch` check matching missing asset lookup against the known public route allowlist and serving `env.ASSETS.fetch('/404.html')` with status `404`.
