# Suvra Technologies — B10 Rollback & Emergency Disable Runbook

**Covered Section**: 74  
**Policy**: Never drop/truncate D1 tables automatically; preserve last-known-good source SHAs/deployments; keep emergency disable controls independent of code deploys where supported.

---

## 1. Twelve Rollback & Emergency Disable Matrix

| # | Target Component | Immediate Containment / Emergency Disable | Permanent Rollback & Limitation Notes |
|---|---|---|---|
| **1** | **Public Website (`www`)** | Re-deploy previous known-good Git commit `dist/` (`wrangler versions rollback` or rebuild prior tag). | Static bundle asset hashes update safely; verify preview `ALLOW_INDEXING=false` remains intact during rollback. |
| **2** | **Admin Console (`dist-admin/`)** | Revoke Access session / toggle Cloudflare Zero Trust Maintenance block policy, then re-deploy prior good `dist-admin/`. | Access edge blocks sessions immediately regardless of browser bundle cache (`Cache-Control: no-store`). |
| **3** | **Backend API Worker (`suvra-api`)** | `wrangler rollback --env production` to prior verified deployment ID. | Preserve last deployment ID in release notes; do not downgrade D1 schema incompatibly on Worker rollback. |
| **4** | **Feature Flags** | Override Worker vars (`ENABLE_*="false"`) + rebuild frontend if `VITE_ENABLE_*` enabled. | Runtime API flags revert cleanly to `503`/`403` fail-closed without touching DB rows. |
| **5** | **DNS / Edge Routing** | Revert Cloudflare DNS record or Redirect Rule back to prior verified target. | DNS TTL & client resolvers cache briefly (~60–300s proxied); HSTS `max-age` prevents downgrading HTTPS -> HTTP once cached. |
| **6** | **Database Migrations (D1)** | **DO NOT run destructive `DROP` rollback.** Restore pre-migration D1 Time Travel bookmark (`<= 7d`) or full B09 isolated restore -> cutover. | Cloudflare D1 has no automatic down-migration; backward-compatible additive SQL + pre-deploy backup are mandatory. |
| **7** | **R2 Media Publication** | Set `ENABLE_PUBLIC_MEDIA_DELIVERY="false"` and `ENABLE_MEDIA_STORAGE="false"`, or withdraw specific asset in Admin. | Withdraw flips D1 metadata atomically to `withdrawn`; `/api/media/*` immediately denies public reads (`403`/`404`). |
| **8** | **Enquiry Intake** | Set `ENABLE_ENQUIRY_INTAKE="false"` (`POST /api/enquiries` fails closed with `503` while UI falls back cleanly). | Existing stored enquiries remain intact; zero PII lost. |
| **9** | **AI Provider Activation** | Trigger Admin Owner emergency kill-switch (`ai_backend_enabled = 0`) OR set `ENABLE_ASSISTANT_AI="false"`. | Takes effect immediately per request; Assistant transparently degrades to deterministic offline FAQ (`faqEngine.ts`). |
| **10** | **Backup Scheduling** | Set `BACKUP_SCHEDULE_ENABLED="false"` (and `BACKUP_REMOTE_ENABLED="false"`) on dedicated scheduler host. | Stops scheduled runs cleanly without mutating already-verified OCI recovery points. |
| **11** | **Retention Operations** | Keep `BACKUP_RETENTION_ENABLED="false"` or omit `--execute`; `prune` defaults strictly to dry-run. | Hard-deleted OCI blobs cannot be un-deleted unless Object Versioning holds prior copies within budget. |
| **12** | **Search Indexing** | Rebuild & deploy public site with `ALLOW_INDEXING=false`, `VITE_ALLOW_INDEXING=false`, confirming `<meta name="robots" content="noindex, nofollow" />` and HTTP `X-Robots-Tag: noindex, nofollow`. | Search engine de-indexing lags crawl recency—never block crawlers in `robots.txt` from reading `noindex` directives. |
