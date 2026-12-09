# D1 Database Backup and Restore Guide — Suvra Technologies

- **Engine**: Cloudflare D1 (SQLite WAL locally via Miniflare; Cloudflare D1 async `/export` remotely)
- **Schema Baseline**: `6` migrations (`0000_friendly_excalibur.sql` – `0005_fearless_tomas.sql`) · `22` verified tables

---

## 1. Consistent Local D1 Snapshotting (`d1Snapshot.ts`)

1. **Source Location**: `locateLocalD1SqliteFile` locates `--d1-sqlite <path>` directly or searches `<persistTo>/v3/d1/miniflare-D1DatabaseObject/*.sqlite` (never defaulting implicitly to mutating workspace `.wrangler/state`).
2. **WAL-Safe Export (`VACUUM INTO`)**: Using `node:sqlite` (`DatabaseSync`), Suvra executes `VACUUM INTO '<stagingDir>/d1-snapshot.sqlite'` inside the `0o700` private staging folder. Unlike raw `cp` of WAL/SHM files, `VACUUM INTO` guarantees a transactionally consistent, single-file SQLite database without blocking concurrent readers.
3. **Database Structural & Policy Verification**:
   - `PRAGMA integrity_check;` must return `ok`.
   - `PRAGMA foreign_key_check;` must return `0` violations.
   - `d1_migrations` must contain all expected migrations (`0000`–`0005`) with SHA-256 SQL file verification against `workers/suvra-api/migrations/`.
   - Exact `22`-table verification (`17` `business_critical`, `5` `transient_operational`): fails closed if any expected table is missing or any prohibited transcript table (`chat_transcripts`, `assistant_transcripts`, `assistant_messages`, `chat_messages`) is present.
   - Canonical sorted-row SHA-256 digest and row count are recorded per table inside `manifest.d1.tableSummaries`.
4. **Compression & Encryption**: Snapshot bytes are gzip-compressed and sealed into an `AES-256-GCM` envelope (`scope: 'd1'`, gzip level `6`) before touching the vault.

---

## 2. Remote Cloudflare D1 Async Export Adapter (`d1RemoteExport.ts`)

When authorized for future production cutover (`BACKUP_MODE=remote`, `BACKUP_REMOTE_ENABLED=true`):
- Calls Cloudflare REST API `POST /client/v4/accounts/<accountId>/d1/database/<dbId>/export` (`output_format: "polling"`, `dump_options: { no_schema: false, no_data: false }`), passing `current_bookmark` between polls.
- Enforces bounded polling attempts (`<= 30`), validates returned `signed_url` scheme (`HTTPS` + public host check outside simulation), streams the SQL dump, hydrates it cleanly into a staging SQLite database via `DatabaseSync`, and runs the exact same `22`-table + integrity + canonical digest validation before encryption.
- All signed URL query strings (`X-Amz-Signature`, `Signature=`, etc.) are automatically redacted by `logger.ts`.

---

## 3. Isolated D1 Restore & Verification Steps

```bash
# 1. Verify backup integrity deeply before restoring
bun run tools/backup/src/cli.ts verify \
  --backup-id <backupId> \
  --vault <vaultDir> \
  --state-dir <stateDir> \
  --key-file <keystorePath> \
  --json

# 2. Restore into a fresh, isolated directory (NEVER .wrangler/state or repo dirs)
bun run tools/backup/src/cli.ts restore \
  --backup-id <backupId> \
  --target /tmp/suvra-dr-restore-<timestamp> \
  --vault <vaultDir> \
  --state-dir <stateDir> \
  --key-file <keystorePath> \
  --confirm-isolated-restore \
  --json
```

### Mandatory Verification Gates Inside `restore.ts`
- Validates manifest HMAC-SHA256 signature and D1 ciphertext/plaintext SHA-256 digests.
- Re-runs `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `0000`–`0005` migrations, `22`-table check, schema fingerprint comparison, and pre-reconcile canonical row-digest match table-by-table.
- Executes `runPostRestoreSecurityReconciliation` (`reconcile.ts`), writes `restore-verification.json`, and cleans up temporary staging buffers cleanly.
