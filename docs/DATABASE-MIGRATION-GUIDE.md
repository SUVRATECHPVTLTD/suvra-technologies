# Database Migration & Local Seeding Guide — Suvra Technologies (`workers/suvra-api`)

**ORM / CLI Stack**: `drizzle-orm` `0.45.4`, `drizzle-kit` `0.31.11`, `wrangler` `4.169.1`  
**Config**: `workers/suvra-api/drizzle.config.ts` & `workers/suvra-api/wrangler.jsonc`  
**Migrations Directory**: `workers/suvra-api/migrations/` (tracked via `d1_migrations`)

---

## 1. Environment & Binding Separation

- **Local Development (`wrangler.jsonc` default environment)**:
  - Binds `DB` to `suvra-d1-local` using local sentinel UUID `00000000-0000-0000-0000-000000000000` (local Miniflare SQLite persisted under `.wrangler/state/`, excluded from Git).
  - Binds local Cloudflare R2 buckets `PUBLIC_MEDIA_BUCKET` (`suvra-public-media-local`) and `PRIVATE_ATTACHMENTS_BUCKET` (`suvra-private-attachments-local`) cleanly inside Wrangler local persistence.
  - Sequential migrations `0000_friendly_excalibur.sql` -> `0001_true_kulan_gath.sql` -> `0002_complex_silk_fever.sql` -> `0003_funny_big_bertha.sql` -> `0004_broad_phil_sheldon.sql` establish `21` normalized D1 tables.
- **Staging & Production (`env.staging`, `env.production`)**:
  - Intentionally declare `"d1_databases": []` and `"r2_buckets": []` until founder authorization and remote provisioning (`wrangler d1 create suvra-d1-staging` / `suvra-d1-prod`).
  - `src/app.ts` and `src/routes/ready.ts` fail closed (`500 CONFIG_ERROR` / `503 SERVICE_UNAVAILABLE`) if `APP_ENV` is `'staging'` or `'production'` without a valid `DB` binding.

---

## 2. Generating New Schema Migrations

1. Edit Drizzle table definitions under `workers/suvra-api/src/db/schema/`.
2. Generate SQL migration files (always inspect the generated `.sql` file before committing):
   ```bash
   bun run --cwd workers/suvra-api db:generate
   ```
3. Verify generated SQL conforms to Suvra Technologies zero-data-loss rules:
   - No unapproved destructive `DROP TABLE` / `DROP COLUMN` statements.
   - Explicit `CHECK` constraints, `FOREIGN KEY ... ON DELETE SET NULL`, and composite indexes are present.
   - Re-run `bun run --cwd workers/suvra-api typecheck` and `bun run --cwd workers/suvra-api test`.

---

## 3. Applying Migrations & Baseline Seed Locally

All local commands execute strictly against Wrangler's local SQLite emulator (`--local`) and never touch remote Cloudflare resources:

```bash
# 1. Apply pending SQL migrations locally (safe & idempotent; --force skips interactive prompt)
bun x --cwd workers/suvra-api wrangler d1 migrations apply DB --local --force

# 2. Re-run migrations to verify zero pending migrations ("No migrations to apply!")
bun x --cwd workers/suvra-api wrangler d1 migrations apply DB --local --force

# 3. Seed baseline unpublished INR pricing (14 services) & assistant kill-switch OFF singleton
bun run --cwd workers/suvra-api db:seed:local

# 4. Re-run seed script to verify repeatable non-destructive idempotency (INSERT OR IGNORE)
bun run --cwd workers/suvra-api db:seed:local
```

### What `scripts/seed-local.ts` Inserts (`INSERT OR IGNORE`)
- **`pricing_configs`**: All `14` verified service slugs from `VERIFIED_SERVICE_SLUGS`, initialized with:
  - `pricing_type = 'unpublished'`
  - `starting_price = NULL`
  - `currency = 'INR'`
  - `locale = 'en-IN'`
  - `pricing_status = 'unpublished'`
  - `is_published = 0`
- **`assistant_config`**: Singleton `'default'` row with `enabled = 1`, `ai_backend_enabled = 0` (kill-switch OFF), `active_model_id = '@cf/meta/llama-3.1-8b-instruct-fp8-fast'`, `max_input_chars = 500`, `max_output_tokens = 450`, `max_context_turns = 4`, `max_session_ai_requests = 10`, `session_window_seconds = 600`, `daily_ai_budget_requests = 500`, `daily_neuron_budget = 8000`, `request_timeout_ms = 12000`, `version = 1`, and official welcome/fallback copy.
- **`ai_knowledge_entries` & `ai_knowledge_revisions`**: `20` published baseline grounded entries (`6` corporate/founder/`SUVRIXA`/contact/INR-pricing/process/security + `14` verified service summaries in English, Hindi Devanagari, and Hinglish).

> **Important**: `seed-local.ts` and `seedBaselineDatabase()` strictly use `INSERT OR IGNORE` / `onConflictDoNothing()`, so running seeds repeatedly never overwrites existing records or published admin changes.

---

## 4. Cloudflare D1 Parameter Limit Rule

Cloudflare D1 enforces SQLite's limit of `100` bound variables per prepared SQL statement (`D1_ERROR: too many SQL variables`).
- Never send a single multi-row `INSERT` with more than `100` bound columns/parameters.
- Programmatic seeding (`src/db/seed/seedData.ts`) executes individual row inserts inside `db.batch([...])`.
- Batch purge helpers (`purgeExpired`, `purgeExpiredEligible`, `purgeOlderThan`) cap `IN (...)` selections to at most `50` IDs per query.

---

## 5. Future Remote Rollout Protocol (Staging First, Never Direct-to-Prod)

When remote D1 databases are authorized in a future deployment phase:
1. Provision `suvra-d1-staging` first; configure `database_id` under `env.staging.d1_databases` in `wrangler.jsonc`.
2. Export/backup any existing staging data prior to applying migrations.
3. Apply migrations via `wrangler d1 migrations apply DB --env staging --remote`.
4. Run baseline non-destructive seed (`INSERT OR IGNORE`) once, verify `GET /api/ready` returns `200 { status: "ready", database: "connected" }`, and verify `GET /api/pricing` returns zero unpublished/draft prices.
5. Repeat against `suvra-d1-prod` only after staging sign-off and production compliance gates pass.
