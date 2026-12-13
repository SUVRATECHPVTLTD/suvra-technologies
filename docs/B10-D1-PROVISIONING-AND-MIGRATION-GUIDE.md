# Suvra Technologies — B10 D1 Provisioning & Migration Guide

**Covered Sections**: 31–33, 38  
**B10-A Status**: `LOCAL SENTINEL PRESERVED (00000000-0000-0000-0000-000000000000) — NO REMOTE DB PROVISIONED`

---

## 1. Environment Isolation & Migration Inventory

- **Proposed Future Resource Names** (actual UUIDs populated only in `B10-B`):
  - Staging: `suvra-d1-staging`
  - Production: `suvra-d1-production`
- **Local Sentinel Integrity**: `workers/suvra-api/wrangler.jsonc` preserves `00000000-0000-0000-0000-000000000000` in top-level local binding; `validate-production-release.mjs` blocks deploying sentinel IDs or shared staging/prod IDs remotely.

### Verified Migration Chain (`6` Files -> `22` Tables)

| # | Migration File | Purpose |
|---|---|---|
| 1 | `0000_friendly_excalibur.sql` | Core `enquiries`, `enquiry_notifications`, `audit_logs`, `idempotency_keys` |
| 2 | `0001_true_kulan_gath.sql` | Additional B04 operational indexes / enquiry audit extensions |
| 3 | `0002_complex_silk_fever.sql` | CMS `services_pricing`, `pricing_revisions`, `cms_articles`, `article_revisions`, `cms_case_studies`, `case_study_revisions`, `client_authorizations`, `admin_identities` |
| 4 | `0003_funny_big_bertha.sql` | `media_assets`, `media_upload_sessions`, `storage_quota_buckets` |
| 5 | `0004_broad_phil_sheldon.sql` | `assistant_config`, `assistant_daily_usage`, `assistant_sessions`, `ai_knowledge_entries`, `ai_knowledge_revisions` |
| 6 | `0005_fearless_tomas.sql` | Atomic Neuron reservations & `assistant_circuit_breaker` |

## 2. Production Clean Baseline Seeding Rules (Section 33)

- **Never** import local dev test fixtures (`workers/suvra-api/scripts/seed-local.ts` synthetic test entries, sample enquiries, synthetic AI logs, or sample test articles) into `suvra-d1-production`.
- Production baseline seed must initialize strictly:
  1. Authorized Owner identity in `admin_identities` (`role = 'owner'`, `is_active = 1`).
  2. `assistant_config` singleton (`id = 'default'`, `ai_backend_enabled = 0`, `max_daily_requests = 500`, `max_daily_neurons = 8000`).
  3. 14 `services_pricing` records initialized as `pricing_status = 'internal_draft'`, `is_published = 0` (`Custom Pricing`).
  4. Storage quota counters (`public_cms` max `1 GiB`, `private_attachments` max `2 GiB`, `0` used bytes).
  5. Record D1 migration table count & row inventory immediately before enabling any API traffic.

## 3. D1 Free-Tier Operational Guardrails (Section 38)

- All list endpoints require bounded `limit`/`offset` pagination (`<= 50` UI / `<= 250` CSV export).
- Admin overview uses SQL `COUNT` aggregates (`adminOverview.ts`), avoiding full table scans.
- `audit_logs` has an explicit retention purge helper (`purgeOlderThan`) capped at `50` rows per batch to avoid D1 timeout or write spikes.
