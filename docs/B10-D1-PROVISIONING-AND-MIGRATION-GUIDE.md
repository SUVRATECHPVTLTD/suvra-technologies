# Suvra Technologies — B10 D1 Provisioning & Migration Guide

**Covered Sections**: 31–33, 38 (`B10-B.4` Updated `2026-12-15`)  
**Current Verified Remote D1 State**:
- **Staging (`suvra-d1-staging`)**: `REMOTELY MIGRATED & INITIALIZED BY OWNER` (`6` migrations applied, `0` pending, `22` app tables / `25` visible SQLite tables, `74` init queries, `0.57 MB`, `14` unpublished INR pricing rows, `ai_backend_enabled = 0`, `0` enquiries, `0` Admin identities — **DO NOT RESET OR RE-APPLY**)
- **Production (`suvra-d1-production`)**: `PROVISIONED EMPTY (0 TABLES)` — gated behind staging verification and backup readiness (`GATE-06` / `GATE-10`)
**Verified Baseline Commit**: `4596b3c31c7afa107ad306ff9be5a7ef1a72eeb5`

---

## 1. Environment Isolation & Provisioned D1 Inventory

| Environment | Worker Name | Binding | Database Name | Database ID | Migrations Dir / Table | Current Remote Schema State (`2026-12-15`) |
|---|---|---|---|---|---|---|
| **local** | `suvra-api` | `DB` | `suvra-d1-local` | `00000000-0000-0000-0000-000000000000` (Sentinel) | `migrations` / `d1_migrations` | Local Miniflare only (`--persist-to` isolated) |
| **staging** | `suvra-api-staging` | `DB` | `suvra-d1-staging` | `03a93673-b1ba-4b0e-8c64-c45e8660e2ac` | `migrations` / `d1_migrations` | **Migrated & Initialized by Owner** (`6/6` applied, `22` app tables, `14` unpublished INR rows, `ai_backend_enabled = 0`, `0` enquiries, `0` Admin identities — do not modify) |
| **production** | `suvra-api-prod` | `DB` | `suvra-d1-production` | `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff` | `migrations` / `d1_migrations` | **Provisioned empty by Owner**; `0` tables (`0000`–`0005` pending guarded cutover) |

- **Strict Isolation**: `workers/suvra-api/wrangler.jsonc` keeps `00000000-0000-0000-0000-000000000000` strictly on top-level local binding. `scripts/validate-production-release.mjs` and `scripts/guarded-d1-migrate.mjs` reject local sentinel IDs remotely and block any shared `database_id` or `database_name` across staging and production.
- **Disabled Activation Preservation**: Remote `r2_buckets` remain `[]`, `preview_urls` remains `false`, Workers AI binding remains omitted, and all operational flags (`ENABLE_ASSISTANT_AI`, `ENABLE_ENQUIRY_INTAKE`, `ENABLE_PUBLIC_CMS_API`, `ENABLE_PRICING_PUBLICATION`, `ENABLE_MEDIA_STORAGE`) remain `"false"`.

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
6. Production additionally requires a verify-only Ed25519 keystore (`--auth-keystore`), fresh signed B10-R2 Owner roster (`--owner-roster`), signed staging verification evidence bound to `suvra-d1-staging` + exact migration hashes (`--staging-evidence`), signed backup/recovery readiness evidence (`--backup-readiness-evidence`), operation-specific `d1_production_migration` authorization (`--production-auth`), anti-replay ledger (`--anti-replay-state`), and pre-execution TOCTOU integrity verification. Boolean overrides (`STAGING_MIGRATION_VERIFIED=true`, `PRODUCTION_BACKUP_READINESS_VERIFIED=true`) and unsigned JSON are rejected.

### Exact Read-Only Inspection & Production Cutover Commands

#### Staging (`suvra-d1-staging` · `03a93673-b1ba-4b0e-8c64-c45e8660e2ac` — Already Migrated & Initialized)
```bash
# Do NOT reset, recreate, or re-run migrations on staging unless explicitly authorized by Owner.
# Read-only inspection only (when Owner verifies remotely):
bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote

bun x --cwd workers/suvra-api wrangler d1 execute suvra-d1-staging --env staging --remote \
  --command "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';"
```

#### Production (`suvra-d1-production` · `5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff` — Currently Empty, Pending `GATE-06`)
```bash
# 1. Inspect production migration plan (dry-run; safe offline)
node scripts/guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff --dry-run --json

# 2. Pre-change production export/backup check
bun x --cwd workers/suvra-api wrangler d1 export suvra-d1-production --env production --remote \
  --output /tmp/pre-migration-suvra-d1-production.sql

# 3. Apply migrations 0000-0005 ONLY with Ed25519-signed Owner auth, trusted roster, staging verification, backup readiness & anti-replay
OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true \
  node scripts/guarded-d1-migrate.mjs --target production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff \
    --auth-keystore <verify-only-ed25519-keystore.json> \
    --owner-roster <signed-owner-roster.json> \
    --staging-evidence <signed-staging-verification.json> \
    --backup-readiness-evidence <signed-backup-readiness.json> \
    --production-auth <signed-d1-migration-auth.json> \
    --anti-replay-state <anti-replay-journal.json> --execute-remote
```

---

## 3. Separated Environment Initialization (`workers/suvra-api/scripts/init-db.ts`)

1. **Local Development** (`--env local`): Initializes local disposable Miniflare state (`--persist-to`) cleanly. Never targets remote databases.
2. **Staging Verification** (`--env staging --database-id 03a93673-b1ba-4b0e-8c64-c45e8660e2ac`): **Already executed remotely by Owner (`74` init queries, clean `0` enquiries/admins, `14` unpublished INR pricing rows, `ai_backend_enabled = 0`)**. Optional `--synthetic-verification` exists solely for non-prod audit verification and is strictly banned on production.
3. **Production Clean Baseline Only** (`--env production --database-id 5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff`):
   - **Fail-closed bans**: Rejects `--synthetic-verification`, `--dev-fixtures`, `--seed-test-admin`, `--publish-pricing`, and `--enable-ai`, as well as boolean overrides (`STAGING_MIGRATION_VERIFIED=true`) or unsigned JSON.
   - **Cryptographic Gate (`--execute-remote`)**: Requires `OWNER_REMOTE_INIT_APPROVED=true`, `CONFIRM_EXPLICIT_REMOTE_INIT=true`, verify-only Ed25519 keystore, signed Owner roster, signed staging verification, signed backup/recovery readiness, distinct operation-specific `d1_production_init` authorization (`--production-auth`), anti-replay protection (`--anti-replay-state`), and pre-execution TOCTOU checks.
   - Initializes strictly: `14` `pricing_configs` (`pricing_status = 'unpublished'`, `is_published = 0`, INR `en-IN`), `assistant_config` (`id = 'default'`, `ai_backend_enabled = 0`), `assistant_circuit_breaker` (`closed`), `storage_usage_counters` (`public_cms` & `private_attachments` at `0` bytes), verified baseline insights/blueprints (`is_concept = 1`), and grounding FAQs.
   - Leaves `enquiries`, `enquiry_notifications`, and `admin_identities` at `0` rows (Owner Access identities are registered via verified Zero Trust auth rather than seeded test accounts).

## 4. D1 Free-Tier Operational Guardrails (Section 38)

- All list endpoints require bounded `limit`/`offset` pagination (`<= 50` UI / `<= 250` CSV export).
- Admin overview uses SQL `COUNT` aggregates (`adminOverview.ts`), avoiding full table scans.
- `audit_logs` has an explicit retention purge helper (`purgeOlderThan`) capped at `50` rows per batch to avoid D1 timeout or write spikes.
