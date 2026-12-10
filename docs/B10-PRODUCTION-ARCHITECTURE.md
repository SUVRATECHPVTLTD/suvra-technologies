# Suvra Technologies — B10 Production Architecture Specification

**Requirements Coverage**: Sections 7–10, 23–25, 29, 31–46, 53–58  
**Current Phase**: `B10-A Complete` (Local Blueprint & Fail-Closed Artifacts Only; Zero Remote Provisioning)

---

## 1. Topology Overview (Four Isolated Runtime Surfaces)

```
 [Visitor Browser]
    ├── https://<approved-apex-or-www-domain>   ──▶ Public Website (Worker `www`, Static Assets `dist/`)
    │                                                (57 prerendered HTMLs + 404.html + `_headers` CSP + `sitemap.xml`)
    │
    └── https://<api-subdomain>/*               ──▶ Public & Admin API Worker (`suvra-api`, `workers/suvra-api/`)
            │                                        (Isolated `ALLOWED_ORIGINS` vs `ADMIN_ALLOWED_ORIGINS`)
            ├── Cloudflare D1 (`DB`)                 (`suvra-d1-staging` vs `suvra-d1-production`, 22 tables)
            ├── Cloudflare R2 (`PUBLIC_MEDIA_BUCKET` & `PRIVATE_ATTACHMENTS_BUCKET`) [Disabled by default]
            └── Cloudflare Workers AI (`AI`)         [Disabled by default, kill-switched]

 [Owner / Editor Browser]
    └── https://<admin-subdomain>               ──▶ Cloudflare Zero Trust Access (OTP / SSO, <=50 seats)
                                                     └── Isolated Admin SPA (`dist-admin/`, X-Robots-Tag: noindex)

 [Dedicated Single Backup Scheduler Host]
    └── tools/backup CLI (`backup-state` local or OCI Always Free Object Storage) [BACKUP_REMOTE_ENABLED=false]
```

## 2. Authoritative Hostname & Preview Separation Matrix

| Environment | Public Website | Admin Console | API Worker | Indexing Policy |
|---|---|---|---|---|
| **Local Dev** | `http://127.0.0.1:3000` | `http://127.0.0.1:3001` | `http://127.0.0.1:8787` | Local only (`noindex`) |
| **Workers Preview** | `https://www.suvratech.workers.dev` | Isolated Preview (if created) | Unexposed or local-dev | Strictly `noindex, nofollow`, zero canonicals |
| **Staging** | Staging `workers.dev` / staging subdomain | Access-protected staging Admin origin | Staging API Worker + `suvra-d1-staging` | Strictly `noindex, nofollow` |
| **Production** | Approved official domain (Owner-confirmed) | Separate Admin subdomain + Cloudflare Access | Dedicated API subdomain + `suvra-d1-production` | `index, follow` ONLY after explicit launch approval |

- **No Shared Databases**: Staging (`suvra-d1-staging`) and production (`suvra-d1-production`) must use distinct UUIDs, distinct R2 buckets, distinct Turnstile widgets, and distinct Zero Trust Access audiences. Enforced programmatically in `scripts/validate-production-release.mjs`.
- **Single Client Transport Boundary**: Public website components interact solely via `src/services/apiClient.ts` (`VITE_ENABLE_*` flags default to `"false"`). Admin SPA communicates exclusively via `apps/admin/src/lib/apiClient.ts`.

## 3. Fail-Closed Configuration Defaults (`B10-A`)

| Flag / Setting | Root Public Build | Admin Console | API Worker (`wrangler.jsonc`) | Backup CLI (`tools/backup`) |
|---|---|---|---|---|
| **Enquiry Intake** | `VITE_ENABLE_ENQUIRY_API=false` | Read-only until live | `ENABLE_ENQUIRY_INTAKE=false` | N/A |
| **CMS / Pricing API** | `VITE_ENABLE_CMS_API=false`, `VITE_ENABLE_PRICING_API=false` | Draft/approval UI | `ENABLE_PUBLIC_CMS_API=false`, `ENABLE_PRICING_PUBLICATION=false` | N/A |
| **R2 Media / Screening** | `VITE_ENABLE_MEDIA_API=false` | Disabled until bound | `ENABLE_MEDIA_STORAGE=false`, `MEDIA_SCREENING_MODE=fail_closed_unconfigured` | Standard tier (`standard_only`) |
| **AI Assistant** | `VITE_ENABLE_ASSISTANT_AI=false` | Kill-switch `0` in seed | `ENABLE_ASSISTANT_AI=false`, `ASSISTANT_PROVIDER_MODE=disabled` | AI stays `0` after restore |
| **Auth / Turnstile Bypass** | No dev auth UI | Built out in prod build | `DEV_AUTH_BYPASS=false`, `ENABLE_DEV_TURNSTILE_BYPASS=false` | N/A |
| **Indexing / Remote Backup** | `ALLOW_INDEXING=false` | Strict `noindex` header | N/A | `BACKUP_MODE=local`, `BACKUP_REMOTE_ENABLED=false` |
