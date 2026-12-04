# R2 Storage Cost Control — Suvra Technologies

**Phase**: `B06 — Cloudflare R2 Media Storage`  
**Objective**: Keep all Cloudflare R2 media storage and delivery strictly inside Cloudflare's `$0` Free-Tier allowances across development, preview, and initial production launch unless explicit written founder approval upgrades a limit.

---

## 1. Verified Cloudflare R2 Free Allowance vs. Paid Triggers

- **Free Tier (`₹0 / $0`)**:
  - `10 GB-month` Standard storage
  - `1,000,000` Class A operations / month (`PUT`, `LIST`, multipart ops)
  - `10,000,000` Class B operations / month (`GET`, `HEAD`)
  - `$0` egress bandwidth fees
- **Prohibited Cost Drivers in B06**:
  - **Infrequent Access Storage Class**: Prohibited (carries retrieval fees per GB and minimum storage duration charges). Locked at runtime via `MEDIA_STORAGE_TIER_POLICY="standard_only"` and in D1 via `CHECK (storage_tier = 'standard')`.
  - **Paid Image Transforms / SaaS Scanners / Paid Streaming**: Cloudflare Images, Cloudflare Stream, and paid external antivirus SaaS integrations remain unprovisioned.
  - **External CDN / Large Video Hosting**: Blocked by allowlisting only compressed raster CMS visuals (`PNG`, `JPEG`, `WebP`) and private operational `PDF`/image files.

---

## 2. Hard Config Caps (`workers/suvra-api/src/config/env.ts` & `wrangler.jsonc`)

| Control Variable | Default | Enforced Hard Bounds | Cost-Control Purpose |
|---|---|---|---|
| `MAX_IMAGE_UPLOAD_BYTES` | `5,242,880` (`5 MiB`) | `1,024 .. 5,242,880` | Prevents oversized public CMS assets and bandwidth bloat |
| `MAX_PRIVATE_DOC_BYTES` | `10,485,760` (`10 MiB`) | `1,024 .. 10,485,760` | Bounds client authorization PDFs and private brief attachments |
| `MAX_PUBLIC_MEDIA_BUCKET_BYTES` | `1,073,741,824` (`1 GiB`) | `65,536 .. 9,000,000,000` | Caps `public_cms` well under the `10 GB` free allowance |
| `MAX_PRIVATE_ATTACHMENTS_BUCKET_BYTES` | `2,147,483,648` (`2 GiB`) | `65,536 .. 9,000,000,000` | Reserves combined `public_cms + private_attachments` ceiling (`3 GiB` default vs `10 GB` free tier, leaving `7 GB` safety margin) |
| `MAX_PENDING_MEDIA_UPLOADS` | `20` | `1 .. 200` | Limits abandoned upload sessions and Class A spam |
| `MEDIA_UPLOAD_TOKEN_TTL_SECONDS` | `120` | `15 .. 600` | Closes stale quarantine windows rapidly |
| `MEDIA_DOWNLOAD_TOKEN_TTL_SECONDS` | `60` | `10 .. 300` | Tightens Owner download window |
| `MEDIA_STORAGE_TIER_POLICY` | `"standard_only"` | Literal `'standard_only'` | Fails closed (`500 CONFIG_ERROR`) if any non-standard storage policy is supplied |

---

## 3. Architectural Economy Measures

1. **Static Brand Assets Stay on Pages**: Brand lockups (`public/brand/*`, `/Suvra-Technologies-Brand-Assets/`) and schematics (`PortfolioSchematicVisual.tsx`) compile into static Cloudflare Pages assets (`$0` Worker CPU, `0` R2 Class B operations per visitor view).
2. **Pre-R2 Atomic Quota Checks**: `reserveUploadQuota()` validates bucket byte ceilings and pending upload limits in D1 **before** issuing an upload token or calling R2 `put()`.
3. **Bounded Reconciliation (`LIMIT 50`)**: `executeMediaReconciliation()` caps per-pass D1 queries and `bucket.list()` iterations cleanly within Cloudflare Workers' `10 ms` Free-Tier CPU budget, reclaiming orphaned quarantine bytes automatically.
4. **Activation Toggles Default `"false"`**: Remote buckets remain empty (`"r2_buckets": []`) in `staging` and `production` until formal cutover, and `ENABLE_MEDIA_STORAGE`, `ENABLE_PUBLIC_MEDIA_DELIVERY`, `ENABLE_PRIVATE_ATTACHMENTS`, and `VITE_ENABLE_MEDIA_API` all default to `"false"`.
