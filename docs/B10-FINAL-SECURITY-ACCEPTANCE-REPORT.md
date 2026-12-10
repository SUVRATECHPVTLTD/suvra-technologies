# Suvra Technologies — B10 Final Security Acceptance Report

**Phase**: `B10-A` (Security Gates Complete; Remote `B10-B` Awaiting Owner Authorization)  
**Verified Baseline Commit**: `e35a0ca6de2556915be30bf5e645aae0f618defc`  
**Audit Authority**: Governing Sections 13–21, 26–30, 42–52, 60–65, 75  

---

## 1. Executive Security Acceptance Summary (`B10.1`)

All targeted B10.1 security corrections identified after B09-R2 acceptance are implemented, verified with unit/integration/E2E regression suites, and locked behind fail-closed runtime and CI checks. No simulated shortcuts or weakened thresholds were introduced.

| Section | Control Domain | Implementation Evidence | Automated Regression Proof |
|---|---|---|---|
| **13** | Reconciliation Ledger Integrity, Freshness & Anti-Rollback | `tools/backup/src/state.ts`, `tools/backup/src/restore.ts`, `tools/backup/src/contracts.ts` | Rejects expired (`now > expiresAt`), future-dated (`issuedAt`), wrong-env, wrong-manifest, malformed JSON, oversized (`>262144` B), replayed nonce/ledgerId, and version/seq rollback (`b10SecurityRegression.test.ts`). |
| **14** | Active Owner Reauthorization Verification | `tools/backup/src/restore.ts` (`--production-reauth` + `SignedSecurityReconciliationLedger`) | Rejects inactive Owner (`is_active=0`), Editor-only actors, unverified/historical role mismatch, and revoked Owner identities cleanly (`restore.test` + `b10SecurityRegression.test.ts`). |
| **15** | Separate Authorization Signing Authority Custody | `tools/backup/src/state.ts`, `tools/backup/src/crypto.ts`, `tools/backup/src/config.ts` | Separate HMAC signing keystore/env (`BACKUP_AUTH_SIGNING_KEY` / `BACKUP_AUTH_SIGNING_KEYSTORE_PATH`) rejected if co-located inside backup vault/encrypted storage or reused from AES encryption keys. |
| **16** | Restore Assurance Preservation | `tools/backup/src/state.ts`, `tools/backup/src/restore.ts` | `--no-reconcile` forensic restores cap permanently at forensic-only assurance; later deep `verify` never upgrades forensic runs to `fully_recoverable`. |
| **17** | Remote Budget & Capacity Authorization Controls | `tools/backup/src/cost.ts`, `tools/backup/src/backup.ts`, `tools/backup/src/config.ts` | Fails closed on missing remote provider usage evidence, unapproved destination identities, storage ceiling violations (`10 GB`), request caps (`25,000`/mo), or runtime dedupe-miss headroom exhaustion (`600s` run timeout). |
| **18** | Generated Artifact & Secret Tracking Hygiene | `.gitignore`, `.github/workflows/ci.yml`, `.gitattributes`/CI checks | Added CI `git ls-files` enforcement rejecting `dist/`, `dist-admin/`, `dist-*-e2e/`, `.backup-state/`, `.keystore`, SQLite DBs, and real `.env`/`.dev.vars` secrets while allowing sanitized `.example` templates. Owner local clone cleanup command documented (`git rm -r --cached dist-admin`). |
| **19** | Admin Console Session Race & Stale-401 Isolation | `apps/admin/src/lib/sessionLifecycle.ts`, `apps/admin/src/lib/apiClient.ts`, `apps/admin/src/lib/authContext.tsx` | Monotonic `sessionGeneration` tracking aborts prior fetches on role switch/init/logout, ignores stale `401` responses from older generations, detects Cloudflare Access HTML login redirects as auth failure, preserves active UI requests on background silent `revalidate`, and syncs logouts across tabs via `BroadcastChannel`. |
| **20** | Filesystem & Canonical Build Path Safety | `apps/admin/buildPathSafety.ts`, `apps/admin/vite.config.ts`, `scripts/lib/e2ePersistence.mjs` | Rejects ancestor paths, repo root, source/brand/doc directories, credential vaults, symlinks, dangling symlinks, and hard-link deletion targets on Windows/Linux/macOS (`realpathSync`/`lstatSync`/`nlink === 1`). |
| **21** | Dependency Supply-Chain Security Review | Root `bun audit`, `apps/admin` audit, `workers/suvra-api` audit, `tools/backup` zero-deps | **0** production runtime vulnerabilities across all 4 packages (`tools/backup` has 0 runtime dependencies and 0 dev dependencies). Upstream Worker dev-only advisories (`esbuild`, `ws` inside `wrangler`/`miniflare`/`drizzle-kit`) confirmed non-bundled into runtime Worker artifacts. |

---

## 2. Public & API Confidentiality and CSP Controls

- **Zero Inline Executable Script (`Sec 27`)**: `index.html` theme bootstrap externalized to `/public/theme-init.js`. `public/_headers` enforces strict `script-src 'self' https://challenges.cloudflare.com` (zero `'unsafe-inline'` scripts).
- **Documented CSS Exception (`Sec 27`)**: `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` explicitly documented for Tailwind/React inline style props (e.g., Motion `willChange`, dynamic heights); script execution remains strictly `'self'` + Turnstile only.
- **Zero Trust & CORS Fail-Closed (`Sec 30, 42–46`)**: `workers/suvra-api/tests/b10-release-security.test.ts` confirms unapproved CORS origins (`403`), non-admin origins calling `/api/admin/*` (`403`), wildcard CORS rejection, missing/invalid Zero Trust JWT (`401`), unauthorized identity (`403`), Editor accessing Owner route (`403`), and disabled dev bypass enforcement in staging/production.
- **Admin Build Safety**: `VITE_ENABLE_LOCAL_DEV_AUTH=true NODE_ENV=production bun run --cwd apps/admin build` exits non-zero cleanly; `dist-admin` contains zero dev-auth bypass helpers or backend secrets.
- **Preview Indexing Lock**: `public/_headers` and built HTML emit `noindex, nofollow` cleanly for `https://www.suvratech.workers.dev`.
