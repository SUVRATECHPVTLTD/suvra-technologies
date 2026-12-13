# Suvra Technologies — B10 Staging Deployment Runbook

**Phase**: `B10-B Staging Activation` (NOT EXECUTED IN B10-A)  
**Precondition**: Owner completes `GATE-01` & `GATE-03` (`OWNER_REMOTE_ACTIVATION_APPROVED=true`).

---

## 1. Staging Configuration Preparation

1. Copy sanitized templates locally on the authorized operator workstation (never commit filled secrets):
   - `.env.staging.example` -> `.env.staging` (ignored by `.gitignore`)
   - `apps/admin/.env.staging.example` -> `apps/admin/.env.staging`
   - `workers/suvra-api/.dev.vars.staging.example` -> staged Cloudflare Worker secrets
2. Verify all mandatory values are non-placeholder and **never** equal production resource IDs or `00000000-0000-0000-0000-000000000000`.
3. Keep `ALLOW_INDEXING=false`, `VITE_ALLOW_INDEXING=false`, and `MEDIA_SCREENING_MODE=fail_closed_unconfigured` (until screening webhook tested).

## 2. Create Staging Resources & Apply Migrations

```bash
# 1. Create isolated staging D1 database (record generated database_id in local wrangler override / CI secret)
npx wrangler d1 create suvra-d1-staging

# 2. Apply migrations 0000–0005 idempotently to REMOTE staging D1
npx wrangler d1 migrations apply DB --env staging --remote

# 3. Put staging secrets into Worker staging environment (interactive prompt — never pass secrets in CLI args history!)
npx wrangler secret put TURNSTILE_SECRET_KEY --env staging
npx wrangler secret put IP_HASH_SALT --env staging
npx wrangler secret put CLOUDFLARE_ACCESS_AUD --env staging
npx wrangler secret put CLOUDFLARE_ACCESS_TEAM_DOMAIN --env staging
npx wrangler secret put ADMIN_OWNER_EMAILS --env staging
npx wrangler secret put ADMIN_EDITOR_EMAILS --env staging
```

## 3. Guarded Release Entry Point & Worker Deploy (Staging)

```bash
# 1. Validate staging release config, Wrangler D1/R2 bindings, account ID & Owner approval (dry-run first)
node scripts/guarded-deploy.mjs \
  --target staging \
  --service api \
  --env-file workers/suvra-api/.dev.vars.staging \
  --wrangler-config workers/suvra-api/wrangler.jsonc \
  --dry-run

# 2. Execute guarded API Worker deployment to staging only after dry-run passes and Owner approves B10-B
CONFIRM_EXPLICIT_REMOTE_DEPLOY=true node scripts/guarded-deploy.mjs \
  --target staging \
  --service api \
  --env-file workers/suvra-api/.dev.vars.staging \
  --wrangler-config workers/suvra-api/wrangler.jsonc \
  --execute-remote
```

> **Governance & Boundary Note**: Repository-level wrappers (`scripts/guarded-deploy.mjs`, `package.json` scripts) enforce pre-deploy config/binding parity and abort with zero executor calls on failure, **but cannot prevent an externally privileged operator who possesses raw Cloudflare API tokens from directly invoking `wrangler deploy`**. Scoped Cloudflare API tokens, protected CI environments, and documented Owner gate approvals remain mandatory compensating controls.

## 4. Deploy Public Preview & Access-Protected Staging Admin

- Build staging public site with `ALLOW_INDEXING=false`, `VITE_ALLOW_INDEXING=false` -> preview URL remains `noindex, nofollow`.
- Build staging Admin Console (`bun run --cwd apps/admin build` — normal build, zero dev-auth) -> deploy `dist-admin/` behind Cloudflare Access application protecting staging Admin origin + staging API `/api/admin/*`.

## 5. Mandatory Staging Smoke Checklist (Section 37)

- [ ] `GET /api/health` returns `200` (`environment: "staging"`, `appVersion: "0.10.0-b10"`).
- [ ] `GET /api/ready` returns `200 { status: "ready", database: "connected" }` with disabled features off, and returns `503` without secret/binding leaks if a bound dependency is misconfigured.
- [ ] Unauthenticated `GET /api/admin/me` returns `401` (or Zero Trust login screen before Worker); unapproved Origin returns `403`.
- [ ] Authorized Owner logs in via Zero Trust OTP/SSO, verifies `/api/admin/overview` & `/api/admin/security/context` (`zeroTrustEnforced: true`, `devAuthBypass: false`).
- [ ] Synthetic Turnstile staging test (`ENFORCE_TURNSTILE=true`) rejects missing/invalid token (`403`) and accepts test pass token (`201`), then synthetic test row cleaned up.
- [ ] Verify `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow" />` on staging HTML responses.
