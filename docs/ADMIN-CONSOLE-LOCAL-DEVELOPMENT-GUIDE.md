# Admin Console Local Development & Isolated Testing Guide

**Application**: Suvra Enterprise Management Console (`/apps/admin/`)  
**Last Updated**: `2026-12-08`

---

## 1. Local Development Server & Loopback Safeguards

The Admin Console Vite server binds strictly to loopback **`127.0.0.1:3001`** (preview server on **`127.0.0.1:4174`**) by default to protect local development authentication headers (`X-Dev-Auth-Email`) from unintended LAN or shared-network exposure.

```bash
# Terminal 1: Start Suvra API Worker locally (loopback port 8787)
bun --cwd=workers/suvra-api run dev

# Terminal 2: Start Admin Console locally (loopback 127.0.0.1:3001)
bun --cwd=apps/admin run dev
```

- **Proxy Routing**: Requests to `/api/*` on `127.0.0.1:3001` proxy automatically to `http://127.0.0.1:8787` (`VITE_API_PROXY_TARGET`).
- **Untrusted Network Opt-In Guard**: Specifying a non-loopback `VITE_DEV_HOST` (for example `0.0.0.0`) throws `SECURITY CONFIG ERROR` unless `ALLOW_UNTRUSTED_DEV_BIND=true` is intentionally provided. When `ALLOW_UNTRUSTED_DEV_BIND=true` is used, `vite.config.ts` sets `VITE_LOCAL_DEV_UNTRUSTED_HOST="true"`, keeping local dev auth selectors and `X-Dev-Auth-Email` injection disabled in the UI.
- **Preview Environment Networking Note**: In hosted cloud preview containers (such as Google AI Studio preview iframes accessed via an external preview proxy hostname), Vite `server.host` loopback binding protects local developer workstations, whereas preview iframe access operates over TLS-terminated platform tunnels or non-loopback preview origins where `isLoopbackBrowserOrigin()` intentionally suppresses synthetic local dev authentication controls.

---

## 2. Synthetic Development Identities

Local development RBAC switching uses purely synthetic placeholder identities (never real company personal emails):

- **Owner synthetic identity**: `owner@suvra.example`
- **Editor synthetic identity**: `editor@suvra.example`

These controls activate **only** when all three conditions hold:
1. Browser origin is loopback (`127.0.0.1`, `localhost`, or `::1`), and `VITE_LOCAL_DEV_UNTRUSTED_HOST !== 'true'`.
2. Running in Vite dev mode or isolated E2E build mode (`--mode e2e`, `VITE_ADMIN_BUILD_PROFILE=e2e`, `VITE_ENABLE_LOCAL_DEV_AUTH=true`).
3. Backend Worker runs with `APP_ENV="local"`, `DEV_AUTH_BYPASS="true"`, and `ENFORCE_ZERO_TRUST="false"`.

In normal production builds (`bun --cwd=apps/admin run build`), Vite fails closed if `VITE_ENABLE_LOCAL_DEV_AUTH=true` is present, and dead-code elimination strips all synthetic identity strings and `X-Dev-Auth-Email` headers out of `dist-admin/`.

---

## 3. Disposable Local D1 / R2 Persistence for Testing

Never execute destructive resets against your normal `.wrangler/state` developer database. Use `scripts/lib/e2ePersistence.mjs` or explicit `--persist-to <tmp-dir>` directories:

```bash
PERSIST_DIR=$(mktemp -d /tmp/suvra-dev-persist-XXXXXX)
WRANGLER_PERSIST_TO="$PERSIST_DIR" npx wrangler d1 migrations apply DB --local \
  --config workers/suvra-api/wrangler.jsonc --persist-to "$PERSIST_DIR"
bun --cwd=workers/suvra-api run db:seed:local -- --persist-to "$PERSIST_DIR"
```

When running automated E2E suites (`node scripts/verify-b08-e2e.mjs` or `verify-b04..b07-e2e.mjs`):
- Each run provisions a unique temporary `--persist-to` folder and (for B08) an isolated `dist-admin-e2e` build via `bun --cwd=apps/admin run build:e2e`.
- Each suite hashes `.wrangler/state` before and after execution (`assertDefaultStateUnchanged`) to verify zero mutations to your local development database and deletes only its explicitly created temp directory in `finally`.
