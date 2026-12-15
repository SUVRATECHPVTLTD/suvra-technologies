# Suvra Technologies — B10 Production Architecture Specification

**Requirements Coverage**: Sections 7–10, 23–25, 29, 31–46, 53–58 (`B10-B.4` Updated `2026-12-15`)  
**Hosting Mode**: `Owner-Approved Temporary workers.dev Architecture (Zero-Cost First)` with `Future Custom-Domain Migration Support`

---

## 1. Six Hosting & Operational Lifecycle States

`scripts/validate-production-release.mjs` (`HOSTING_LIFECYCLE_CLASSES`) and B10 runbooks explicitly distinguish these six stages so temporary `workers.dev` progress is never misrepresented as a full commercial custom-domain launch:

1. **Local Development Readiness (`local_development`)**: Local Miniflare emulation (`00000000-...` sentinel D1, `localhost:3000/3001/8787`, all unit/E2E suites green).
2. **Provider Resource Provisioning (`provider_resource_provisioned`)**: Cloudflare account (`98f006bee4385d7eb9111708b291723f`), isolated D1 databases (`suvra-d1-staging`, `suvra-d1-production`), reusable Zero Trust policy (`Suvra-Owner-Only`), and `suvra-turnstile-production` created.
3. **Staging Operational Readiness (`staging_workers_dev`)**: Isolated `suvra-staging`, `suvra-api-staging`, and `suvra-admin-staging` using `suvra-d1-staging`, strict `noindex, nofollow`, Access protection attached to `Suvra-Owner-Only`, and dedicated staging Turnstile verification.
4. **Restricted `workers.dev` Deployment (`restricted_workers_dev_deployment`)**: Optional Owner-approved isolated `suvra-api-prod` + Access-protected `suvra-admin-prod` on `*.suvratech.workers.dev` while custom domain is deferred; all legal (`GATE-05`), AI (`GATE-12`), backup (`GATE-10`), and Zero Trust (`GATE-06`) gates remain enforced.
5. **Production Custom-Domain Business Activation (`production_custom_domain_activation`)**: Full custom-domain launch with DNSSEC, `Full (Strict)` TLS, counsel-approved legal pages (`GATE-05`), and custom-domain Search Console cutover (`GATE-13`).
6. **Future Custom-Domain Migration (`future_custom_domain_migration`)**: Adding Cloudflare custom domain routes/DNS, toggling `workers_dev: false` on Admin/API Workers, updating `SITE_URL`, `ALLOWED_ORIGINS`, `ADMIN_ALLOWED_ORIGINS`, `TURNSTILE_ALLOWED_HOSTNAMES`, and Access routes via configuration without application code rewrites.

---

## 2. Isolated `workers.dev` & Same-Origin Admin Service Binding Topology

```
 [Visitor Browser]
    ├── https://www.suvratech.workers.dev         ──▶ Existing Public Website (`www`, Static Assets `dist/` — UNTOUCHED)
    │
    ├── https://suvra-staging.suvratech.workers.dev  ──▶ Staging Public Website (`wrangler.jsonc --env staging`, `dist-staging/`, strictly noindex)
    │       │                                            (Public enquiry/CMS/chat calls -> https://suvra-api-staging.suvratech.workers.dev when enabled)
    │
    └── https://suvra-api-{staging|prod}.suvratech.workers.dev/*  ──▶ Isolated Public & Admin API Worker (`workers/suvra-api/wrangler.jsonc`)
            │                                                        (`preview_urls: false`; `ALLOWED_ORIGINS` vs `ADMIN_ALLOWED_ORIGINS` strictly disjoint)
            ├── Cloudflare D1 (`DB`)                 (`suvra-d1-staging` vs `suvra-d1-production`, 22 tables)
            ├── Cloudflare R2                        [Disabled by default: `r2_buckets: []`]
            └── Cloudflare Workers AI (`AI`)         [Disabled by default; omitted from wrangler.jsonc]

 [Owner / Editor Browser]
    └── https://suvra-admin-{staging|prod}.suvratech.workers.dev
            │
            ├── Cloudflare Zero Trust Access (`https://suvratech.cloudflareaccess.com`, policy `Suvra-Owner-Only`)
            │
            └── Admin Worker Gateway (`apps/admin/wrangler.jsonc` + `apps/admin/worker/index.ts`)
                    ├── Static SPA (`dist-admin/`, X-Robots-Tag: noindex, nofollow, noarchive)
                    └── `/api/admin/*` ──(Cloudflare Service Binding `env.API`)──▶ `suvra-api-{staging|prod}`
                        (Same-origin `CF_Authorization` cookie + `Origin` + `Sec-Fetch-Site: same-origin` + JWT check;
                         non-`/api/admin/*` `/api/*` routes fail closed with HTTP 404 on Admin origin)

 [Dedicated Single Backup Scheduler Host]
    └── tools/backup CLI (`backup-state` local or OCI Always Free Object Storage) [BACKUP_REMOTE_ENABLED=false]
```

### Why Same-Origin Service Binding Routing for Admin (`apps/admin/wrangler.jsonc`)

- **Cookie & Preflight Reliability**: Serving the Admin SPA (`dist-admin/`) and proxying `/api/admin/*` on the same `https://suvra-admin-{staging|prod}.suvratech.workers.dev` origin via Worker Service Binding (`env.API`) avoids cross-origin `CF_Authorization` cookie blocks (`SameSite=Lax` / third-party cookie restrictions) and prevents Access `302` login redirects from breaking browser CORS preflight `OPTIONS` requests.
- **Strict CSP Alignment**: `apps/admin/public/_headers` can keep `connect-src 'self' https://*.cloudflareaccess.com` without loosening CSP across subdomains.
- **Defense-in-Depth Preserved**: `apps/admin/worker/index.ts` preserves `Origin`, `Cookie`, `CF-Access-Jwt-Assertion`, and `Sec-Fetch-Site` headers (while stripping any client-injected `X-Dev-Auth-Email` in staging/production), and `suvra-api` still enforces `ENFORCE_ZERO_TRUST="true"`, JWT signature/audience verification, `admin_identities` RBAC, and `ADMIN_ALLOWED_ORIGINS` checks.

---

## 3. Authoritative Hostname & Separation Matrix

| Surface | Local Dev | Existing Public Live (`www`) | Staging (`workers.dev`) | Future Restricted Prod (`workers.dev`) | Future Custom Domain Migration |
|---|---|---|---|---|---|
| **Public Website** | `http://127.0.0.1:3000` | `https://www.suvratech.workers.dev` *(Untouched)* | `https://suvra-staging.suvratech.workers.dev` *(Undeployed)* | `https://www.suvratech.workers.dev` | `https://<official-domain>` |
| **API Worker** | `http://127.0.0.1:8787` | *(Static only)* | `https://suvra-api-staging.suvratech.workers.dev` *(Undeployed)* | `https://suvra-api-prod.suvratech.workers.dev` *(Undeployed)* | `https://api.<official-domain>` (`workers_dev: false`) |
| **Admin Console** | `http://127.0.0.1:3001` | **Forbidden (`404`)** | `https://suvra-admin-staging.suvratech.workers.dev` *(Undeployed)* | `https://suvra-admin-prod.suvratech.workers.dev` *(Undeployed)* | `https://admin.<official-domain>` (`workers_dev: false`) |
| **Indexing Policy** | `noindex` | Existing GSC allowlist (`www`) | Strictly `noindex, nofollow` | `www` only if legal+Owner approved | `index, follow` after `GATE-05`/`13` |
| **Access Protection** | Local bypass (`DEV_AUTH_BYPASS` off in prod) | None (`www` is public) | `Suvra-Owner-Only` *(Not yet attached)* | `Suvra-Owner-Only` *(Not yet attached)* | `Suvra-Owner-Only` on custom routes |

- **Per-Version Preview URLs Disabled**: `preview_urls: false` is configured in `wrangler.jsonc` (`env.staging`), `apps/admin/wrangler.jsonc`, and `workers/suvra-api/wrangler.jsonc` so arbitrary `<version>-*.suvratech.workers.dev` hostnames cannot bypass Access or Origin allowlists.
- **No Cross-Environment Sharing**: Staging and production strictly separate D1 databases, Admin Service Bindings (`suvra-api-staging` vs `suvra-api-prod`), Access application `AUD` tags, Turnstile widgets, and salts. Enforced programmatically in `scripts/validate-production-release.mjs` and `scripts/guarded-deploy.mjs`.

---

## 4. Fail-Closed Configuration Defaults

| Flag / Setting | Root Public Build | Admin Console | API Worker (`wrangler.jsonc`) | Backup CLI (`tools/backup`) |
|---|---|---|---|---|
| **Enquiry Intake** | `VITE_ENABLE_ENQUIRY_API=false` | Read-only until live | `ENABLE_ENQUIRY_INTAKE=false` | N/A |
| **CMS / Pricing API** | `VITE_ENABLE_CMS_API=false`, `VITE_ENABLE_PRICING_API=false` | Draft/approval UI | `ENABLE_PUBLIC_CMS_API=false`, `ENABLE_PRICING_PUBLICATION=false` | N/A |
| **R2 Media / Screening** | `VITE_ENABLE_MEDIA_API=false` | Disabled until bound | `ENABLE_MEDIA_STORAGE=false`, `MEDIA_SCREENING_MODE=fail_closed_unconfigured` | Standard tier (`standard_only`) |
| **AI Assistant** | `VITE_ENABLE_ASSISTANT_AI=false` | Kill-switch `0` in D1 | `ENABLE_ASSISTANT_AI=false`, `ASSISTANT_PROVIDER_MODE=disabled` | AI stays `0` after restore |
| **Auth / Turnstile Bypass** | No dev auth UI | Built out in prod build | `DEV_AUTH_BYPASS=false`, `ENABLE_DEV_TURNSTILE_BYPASS=false` | N/A |
| **Indexing / Remote Backup** | `ALLOW_INDEXING=false` (staging) | Strict `noindex` header | `preview_urls=false` | `BACKUP_MODE=local`, `BACKUP_REMOTE_ENABLED=false` |
