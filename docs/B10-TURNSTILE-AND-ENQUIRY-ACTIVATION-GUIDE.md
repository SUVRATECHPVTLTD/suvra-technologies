# Suvra Technologies — B10 Turnstile, Enquiry, CMS & Pricing Activation Guide

**Covered Sections**: 47–52  
**B10-A Status**: `ALL INTAKE/PUBLICATION FLAGS DISABLED BY DEFAULT`

---

## 1. Turnstile Widget & Server Validation (`GATE-04`, `GATE-07`)

- Keep `ENFORCE_TURNSTILE="true"` and `ENABLE_DEV_TURNSTILE_BYPASS="false"` across staging and production.
- Create separate Turnstile widgets per environment in Cloudflare Dashboard (`Allowed Domains` restricted strictly to exact staging host and production canonical host — never `*` or unapproved `.workers.dev` hosts).
- Populate `VITE_TURNSTILE_SITE_KEY` (public frontend build) and `TURNSTILE_SECRET_KEY` (Worker secret via `wrangler secret put`) + `TURNSTILE_ALLOWED_HOSTNAMES` (Worker hostname exact match check).

## 2. Enquiry Processing Activation Prerequisites (`GATE-07`)

Do **not** set `ENABLE_ENQUIRY_INTAKE="true"` or `VITE_ENABLE_ENQUIRY_API="true"` until:
1. Legal counsel & Owner sign off Privacy Policy + Enquiry Notice (`GATE-05`) and exact `ALLOWED_PRIVACY_NOTICE_VERSIONS` string (e.g., `v1.0.0-launch`) matches `src/config/site.ts` and D1 Worker env.
2. Founder notification delivery channel (authenticated webhook / email relay to `ofclsuvratech@gmail.com`) is verified non-blocking (`enquiry_notifications` outbox handles delivery retries cleanly without losing D1 enquiry rows).
3. Rate limiting (`5` enquiries / `15 min` per salted daily IP hash), `65,536`-byte payload limit, `Idempotency-Key` deduplication (`409` on hash mismatch), and `405` method guards pass staging synthetic verification.
4. Scheduled enquiry retention cleanup and Owner-verified DPDP erasure procedure (`POST /api/admin/enquiries/:id/erase` respecting `legal_hold`) are documented in Admin operations.

## 3. Staged CMS & INR Pricing Activation (`GATE-08`)

- Keep `ENABLE_PUBLIC_CMS_API="false"`, `ENABLE_PRICING_PUBLICATION="false"`, `VITE_ENABLE_CMS_API="false"`, and `VITE_ENABLE_PRICING_API="false"` until:
  - At least one editorial article or case study is reviewed (`approved` + `published`) and every `authorized_client_project` has an active Owner `client_authorizations` evidence record.
  - Any numeric INR (`₹`) price has explicit Owner approval (`pricing_status = 'approved'`, `is_published = 1`); unapproved items stay `"Custom Pricing"` (`Request a Quote`) with zero USD (`$`) output.
