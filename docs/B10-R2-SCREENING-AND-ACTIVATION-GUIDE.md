# Suvra Technologies — B10 R2 & Screening Activation Guide

**Covered Sections**: 39–41, 79  
**B10-A Status**: `DISABLED FAIL-CLOSED (ENABLE_MEDIA_STORAGE=false, MEDIA_SCREENING_MODE=fail_closed_unconfigured)`

---

## 1. Environment Separation & Bucket Design (Section 39)

| Bucket Role | Proposed Staging Name | Proposed Production Name | Access Model | Storage Tier Policy |
|---|---|---|---|---|
| **Public CMS Media** | `suvra-public-media-staging` | `suvra-public-media-prod` | Worker-mediated `/api/media/*` (`approved` only) | `standard_only` |
| **Private Client Auth / Docs** | `suvra-private-attachments-staging` | `suvra-private-attachments-prod` | Owner-only HMAC token (`/api/media/private/*`), `Cache-Control: no-store` | `standard_only` |

- Maintain `MEDIA_STORAGE_TIER_POLICY="standard_only"` across all environments to stay predictable inside Cloudflare R2 Free Tier (`10 GB-month`, zero Infrequent Access minimum-duration fees).
- Account Note: Enabling R2 in Cloudflare requires account onboarding/payment verification even for Free Tier usage. Do **not** provision R2 without explicit Owner authorization (`GATE-09`).

## 2. Fail-Closed Malware Screening Requirement (Section 40)

- Staging and Production refuse `MEDIA_SCREENING_MODE="synthetic_local"` at runtime (`workers/suvra-api/src/config/env.ts`) and release validation (`scripts/validate-production-release.mjs`).
- Furthermore, enabling `ENABLE_MEDIA_STORAGE="true"` with `MEDIA_SCREENING_MODE="fail_closed_unconfigured"` throws a hard `CONFIG_ERROR` (`500`).
- Therefore, before enabling media uploads in `B10-B`:
  1. Select and provision an authenticated external malware/file-scanning provider (`MEDIA_SCREENING_MODE="external_webhook"`).
  2. Configure verified webhook secret/endpoint & verify EICAR/malformed header rejection into R2 quarantine on staging.
  3. Confirm magic-byte validation (`PNG`/`JPEG`/`WebP`/`PDF`), EXIF/metadata stripping policy, size limits (`5 MiB` public / `10 MiB` private), and `20` pending upload ceiling remain intact.
  4. Verify `/api/ready` returns `503` if `ENABLE_MEDIA_STORAGE=true` while R2 bindings are unbound.
