# Suvra Technologies — B10 D1 Provisioning & Migration Guide

**Covered Sections**: 31–33, 38  
**B10-B.1 Status**: `STAGING & PRODUCTION D1 BINDINGS CONFIGURED (EMPTY / UNMIGRATED REMOTELY — LOCAL SENTINEL PRESERVED)`  
**Verified Baseline Commit**: `53430fa0053372c5a61d42efcc6775472c63ed74`

---

## 1. Environment Isolation & Provisioned D1 Inventory

| Environment | Worker Name | Binding | Database Name | Database ID | Migrations Dir / Table | Current Remote Schema State |
|---|---|---|---|---|---|---|
| **local** | `suvra-api` | `DB` | `suvra-d1-local` | `00000000-0000-0000-0000-000000000000` (Sentinel) | `migrations` / `d1_migrations` | Local Miniflare only (`--persist-to` isolated) |
| **staging** | `suvra-api-staging` | `DB` | `suvra-d1-staging` | `03a93673-b1ba-4b0e-8c64-c45e8660e2ac` | `migrations` / `d1_migrations` | Provisioned by Owner; `0` tables (`0000`–`0005` pending) |
| **production** | `suvra-api-prod` | `DB` | `suvra-d1-production` | `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff` | `migrations` / `d1_migrations` | Provisioned by Owner; `0` tables (`0000`–`0005` pending) |

- **Strict Isolation**: `workers/suvra-api/wrangler.jsonc` keeps `00000000-0000-0000-0000-000000000000` strictly on top-level local binding. `scripts/validate-production-release.mjs` and `scripts/guarded-d1-migrate.mjs` reject local sentinel IDs remotely and block any shared `database_id` or `database_name` across staging and production.
- **Disabled Activation Preservation**: Remote `r2_buckets` remain `[]`, `workers_dev` remains `false`, Workers AI binding remains omitted, and all operational flags (`ENABLE_ASSISTANT_AI`, `ENABLE_ENQUIRY_INTAKE`, `ENABLE_PUBLIC_CMS_API`, `ENABLE_PRICING_PUBLICATION`, `ENABLE_MEDIA_STORAGE`) remain `"false"`.

### Verified Migration Chain (`6` Files -> `22` Application Tables + `d1_migrations`)

| # | Migration File | Purpose / Tables Created or Evolved |
|---|---|---|
| 1 | `0000_friendly_excalibur.sql` | `admin_identities`, `assistant_config`, `assistant_usage_logs`, `audit_logs`, `enquiries`, `idempotency_keys`, `pricing_configs` (`7` base tables) |
| 2 | `0001_true_kulan_gath.sql` | `enquiry_notifications`, enquiry indexes/constraints, `audit_logs` & `idempotency_keys` extensions (`8` tables) |
| 3 | `0002_complex_silk_fever.sql` | `cms_articles`, `cms_article_revisions`, `cms_case_studies`, `cms_case_study_revisions`, `client_authorizations`, `pricing_revisions` (`14` tables) |
| 4 | `0003_funny_big_bertha.sql` | `media_assets`, `media_upload_sessions`, `storage_usage_counters`, CMS revision media references (`17` tables) |
| 5 | `0004_broad_phil_sheldon.sql` | `ai_knowledge_entries`, `ai_knowledge_revisions`, `assistant_budget_reservations`, `assistant_session_windows` (`21` tables) |
| 6 | `0005_fearless_tomas.sql` | `assistant_circuit_breaker`, atomic Neuron overshoot hardening (`22` application tables total) |

---

## 2. Guarded Remote Migration Workflow (`scripts/guarded-d1-migrate.mjs`)

Remote migrations are **never** run automatically on Git push, CI, or local tests. They must be executed through `scripts/guarded-d1-migrate.mjs`, which refuses execution unless:
1. Target is explicitly `staging` or `production` (never falls back to `local` or default).
2. Supplied `--database-id` matches exact `workers/suvra-api/wrangler.jsonc` binding and expected environment UUID.
3. Local sentinel (`00000000-...`) and staging/production collisions are absent.
4. Migration journal (`migrations/meta/_journal.json`) and SHA-256 file digests pass TOCTOU verification.
5. `OWNER_REMOTE_MIGRATION_APPROVED=true` and `CONFIRM_EXPLICIT_REMOTE_MIGRATION=true` are explicitly present.
6. Production additionally requires staging completion evidence (`STAGING_MIGRATION_VERIFIED=true` or `--staging-verified-evidence`) and pre-change backup readiness (`PRODUCTION_BACKUP_READINESS_VERIFIED=true`).

### Exact Owner-Executable Commands (Do Not Execute Until Gate Ready)

#### Staging (`suvra-d1-staging` · `03a93673-b1ba-4b0e-8c64-c45e8660e2ac`)
```bash
# 1. Inspect local migration plan (dry-run; safe offline)
node scripts/guarded-d1-migrate.mjs --target staging --database-id 03a93673-b1ba-4b0e-8c64-c45e8660e2ac --dry-run --json

# 2. Check remote migration state (read-only)
bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote

# 3. Apply migrations 0000-0005 to staging remotely after Owner sign-off
OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true \
  node scripts/guarded-d1-migrate.mjs --target staging --database-id 03a93673-b1ba-4b0e-8c64-c45e8660e2ac --execute-remote

# 4. Verify 22 application tables + d1_migrations
bun x --cwd workers/suvra-api wrangler d1 execute suvra-d1-staging --env staging --remote \
  --command "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';"
```

#### Production (`suvra-d1-production` · `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`)
```bash
# 1. Inspect production migration plan (dry-run)
node scripts/guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --dry-run --json

# 2. Pre-change production backup/export check
bun x --cwd workers/suvra-api wrangler d1 export suvra-d1-production --env production --remote \
  --output /tmp/pre-migration-suvra-d1-production.sql

# 3. Apply migrations 0000-0005 ONLY after staging verification + backup readiness + Owner sign-off
OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true \
STAGING_MIGRATION_VERIFIED=true PRODUCTION_BACKUP_READINESS_VERIFIED=true \
  node scripts/guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --execute-remote
```

---

## 3. Separated Environment Initialization (`workers/suvra-api/scripts/init-db.ts`)

1. **Local Development** (`--env local`): Initializes local disposable Miniflare state (`--persist-to`) cleanly. Never targets remote databases.
2. **Staging Verification** (`--env staging --database-id 03a93673-b1ba-4b0e-8c64-c45e8660e2ac`): Initializes baseline + optional `--synthetic-verification` (non-PII audit verification marker strictly prohibited on production).
3. **Production Clean Baseline Only** (`--env production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`):
   - **Fail-closed bans**: Rejects `--synthetic-verification`, `--dev-fixtures`, `--seed-test-admin`, `--publish-pricing`, and `--enable-ai`.
   - Initializes strictly: `14` `pricing_configs` (`pricing_status = 'unpublished'`, `is_published = 0`, INR `en-IN`), `assistant_config` (`id = 'default'`, `ai_backend_enabled = 0`), `assistant_circuit_breaker` (`closed`), `storage_usage_counters` (`public_cms` & `private_attachments` at `0` bytes), verified baseline insights/blueprints (`is_concept = 1`), and grounding FAQs.
   - Leaves `enquiries`, `enquiry_notifications`, and `admin_identities` at `0` rows (Owner Access identities are registered via verified Zero Trust auth rather than seeded test accounts).

## 4. D1 Free-Tier Operational Guardrails (Section 38)

- All list endpoints require bounded `limit`/`offset` pagination (`<= 50` UI / `<= 250` CSV export).
- Admin overview uses SQL `COUNT` aggregates (`adminOverview.ts`), avoiding full table scans.
- `audit_logs` has an explicit retention purge helper (`purgeOlderThan`) capped at `50` rows per batch to avoid D1 timeout or write spikes.
