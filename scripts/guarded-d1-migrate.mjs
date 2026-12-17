import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  D1EvidenceError,
  VERIFIED_CLOUDFLARE_ACCOUNT_ID,
  verifyProductionD1WritePreconditions,
} from './lib/d1ProductionEvidence.mjs';
import {
  LOCAL_SENTINEL_D1_ID,
  stripJsonComments,
} from './validate-production-release.mjs';

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EXPECTED_D1_ENVIRONMENTS = Object.freeze({
  staging: Object.freeze({
    binding: 'DB',
    databaseName: 'suvra-d1-staging',
    databaseId: '03a93673-b1ba-4b0e-8c64-c45e8660e2ac',
    migrationsDir: 'migrations',
    migrationsTable: 'd1_migrations',
    workerName: 'suvra-api-staging',
  }),
  production: Object.freeze({
    binding: 'DB',
    databaseName: 'suvra-d1-production',
    databaseId: '5cb0baf1-8fa7-4b5c-b48f-acc6c8286eff',
    migrationsDir: 'migrations',
    migrationsTable: 'd1_migrations',
    workerName: 'suvra-api-prod',
  }),
});

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function isValidUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value || '').trim()
  );
}

function readCanonicalRegularFile(filePath, label) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    const err = new Error(`Missing ${label} at ${absPath}`);
    err.code = 'MISSING_REQUIRED_FILE';
    throw err;
  }
  const st = fs.lstatSync(absPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    const err = new Error(`Unsafe ${label}: symlinks and non-regular files are rejected (${absPath})`);
    err.code = 'UNSAFE_SYMLINK';
    throw err;
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  return {
    path: fs.realpathSync(absPath),
    raw,
    sha256: sha256Text(raw),
  };
}

function addIssue(issues, code, check, message, remediation) {
  issues.push({
    code,
    check,
    severity: 'blocker',
    message,
    remediation,
  });
}

function defaultExecutor(invocation) {
  return execFileSync(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env: invocation.env,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

/**
 * Inspects and validates the ordered D1 Drizzle SQL migration chain in `workers/suvra-api/migrations`.
 * @param {{ migrationsDir: string, appliedMigrations?: string[] }} [options]
 */
export function inspectMigrationChain({
  migrationsDir = '',
  appliedMigrations = [],
} = {}) {
  const issues = [];
  const resolvedDir = path.resolve(migrationsDir);
  if (!fs.existsSync(resolvedDir)) {
    addIssue(
      issues,
      'MISSING_MIGRATIONS_DIR',
      'migration_chain',
      `Migrations directory not found at ${resolvedDir}.`,
      'Restore workers/suvra-api/migrations.'
    );
    return { ok: false, issues, migrations: [], pendingMigrations: [], appliedMigrations: [] };
  }

  const journalPath = path.join(resolvedDir, 'meta', '_journal.json');
  let journal;
  try {
    const journalFile = readCanonicalRegularFile(journalPath, 'Drizzle migration journal');
    journal = JSON.parse(journalFile.raw);
  } catch (err) {
    addIssue(
      issues,
      'INVALID_MIGRATION_JOURNAL',
      'migration_chain',
      err instanceof Error ? err.message : String(err),
      'Ensure migrations/meta/_journal.json is a valid regular JSON file.'
    );
    return { ok: false, issues, migrations: [], pendingMigrations: [], appliedMigrations: [] };
  }

  const entries = Array.isArray(journal.entries) ? journal.entries : [];
  if (entries.length === 0) {
    addIssue(
      issues,
      'EMPTY_MIGRATION_JOURNAL',
      'migration_chain',
      'Migration journal contains zero entries.',
      'Restore expected 0000–0005 D1 migrations.'
    );
    return { ok: false, issues, migrations: [], pendingMigrations: [], appliedMigrations: [] };
  }

  const diskSqlFiles = fs
    .readdirSync(resolvedDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const journalSqlFiles = new Set();
  const migrations = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.idx !== i || typeof entry.tag !== 'string' || !entry.tag.trim()) {
      addIssue(
        issues,
        'MIGRATION_ORDER_MISMATCH',
        'migration_chain',
        `Migration journal entry at index ${i} has invalid idx (${entry.idx}) or tag (${entry.tag}).`,
        'Preserve contiguous sequential migration indices 0..N-1.'
      );
      continue;
    }

    const fileName = `${entry.tag}.sql`;
    journalSqlFiles.add(fileName);
    const fullPath = path.join(resolvedDir, fileName);
    try {
      const snap = readCanonicalRegularFile(fullPath, `migration ${fileName}`);
      if (!snap.raw.trim()) {
        addIssue(
          issues,
          'EMPTY_MIGRATION_FILE',
          'migration_chain',
          `Migration SQL file ${fileName} is empty.`,
          'Restore non-empty SQL migration.'
        );
      }
      migrations.push({
        idx: i,
        tag: entry.tag,
        fileName,
        path: snap.path,
        sha256: snap.sha256,
        bytes: Buffer.byteLength(snap.raw, 'utf8'),
      });
    } catch (err) {
      addIssue(
        issues,
        'MISSING_MIGRATION_FILE',
        'migration_chain',
        err instanceof Error ? err.message : String(err),
        `Restore ${fileName}.`
      );
    }
  }

  for (const diskFile of diskSqlFiles) {
    if (!journalSqlFiles.has(diskFile)) {
      addIssue(
        issues,
        'UNJOURNALED_MIGRATION_FILE',
        'migration_chain',
        `SQL file ${diskFile} exists in migrations/ without a matching entry in meta/_journal.json.`,
        'Remove untracked SQL files or register properly in Drizzle journal.'
      );
    }
  }

  const normalizedApplied = Array.isArray(appliedMigrations)
    ? appliedMigrations.map((v) => String(v).replace(/\.sql$/i, '').trim()).filter(Boolean)
    : [];
  const appliedSet = new Set(normalizedApplied);

  for (const appliedName of appliedSet) {
    if (!migrations.some((m) => m.tag === appliedName)) {
      addIssue(
        issues,
        'UNKNOWN_APPLIED_MIGRATION',
        'migration_chain',
        `Remote migration history references unknown migration "${appliedName}".`,
        'Verify exact database target and migration history before applying changes.'
      );
    }
  }

  const pendingMigrations = migrations.filter((m) => !appliedSet.has(m.tag));
  let seenPending = false;
  for (const m of migrations) {
    const isApplied = appliedSet.has(m.tag);
    if (!isApplied) {
      seenPending = true;
    } else if (seenPending) {
      addIssue(
        issues,
        'NON_CONTIGUOUS_MIGRATION_STATE',
        'migration_chain',
        `Applied migration ${m.fileName} appears after a pending migration; schema order is inconsistent.`,
        'Inspect d1_migrations on target DB before proceeding.'
      );
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    migrations,
    appliedMigrations: migrations.filter((m) => appliedSet.has(m.tag)),
    pendingMigrations,
  };
}

export function buildOwnerMigrationCommands({ target, databaseName, databaseId }) {
  const safeTarget = target === 'production' ? 'production' : 'staging';
  const lines = [
    `# 1. Inspect guarded migration plan & confirm exact target database_id (${databaseId})`,
    `node scripts/guarded-d1-migrate.mjs --target ${safeTarget} --database-id ${databaseId} --dry-run --json`,
    '',
    `# 2. Check remote migration status on ${databaseName} (read-only)`,
    `bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env ${safeTarget} --remote`,
  ];

  if (safeTarget === 'production') {
    lines.push(
      '',
      '# 3. Pre-change production backup / snapshot export & recovery verification (required before modifying production)',
      `bun x --cwd workers/suvra-api wrangler d1 export ${databaseName} --env production --remote --output /tmp/pre-migration-${databaseName}.sql`,
      '',
      '# 4. Apply migrations 0000-0005 to production ONLY with Ed25519-signed Owner authorization, trusted roster, staging verification, backup readiness, and anti-replay state',
      'OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true \\',
      `  node scripts/guarded-d1-migrate.mjs --target production --database-id ${databaseId} \\`,
      '    --auth-keystore <verify-only-ed25519-keystore.json> \\',
      '    --owner-roster <signed-owner-roster.json> \\',
      '    --staging-evidence <signed-staging-verification.json> \\',
      '    --backup-readiness-evidence <signed-backup-readiness.json> \\',
      '    --production-auth <signed-d1-migration-auth.json> \\',
      '    --anti-replay-state <anti-replay-journal.json> --execute-remote',
      '',
      '# 5. Verify remote tables and d1_migrations bookkeeping immediately after apply',
      `bun x --cwd workers/suvra-api wrangler d1 execute ${databaseName} --env production --remote --command "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';"`,
      `bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env production --remote`,
    );
  } else {
    lines.push(
      '',
      '# 3. Apply migrations 0000-0005 to staging ONLY after Owner approval',
      'OWNER_REMOTE_MIGRATION_APPROVED=true CONFIRM_EXPLICIT_REMOTE_MIGRATION=true \\',
      `  node scripts/guarded-d1-migrate.mjs --target staging --database-id ${databaseId} --execute-remote`,
      '',
      '# 4. Verify remote tables and d1_migrations bookkeeping immediately after apply',
      `bun x --cwd workers/suvra-api wrangler d1 execute ${databaseName} --env staging --remote --command "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';"`,
      `bun x --cwd workers/suvra-api wrangler d1 migrations list DB --env staging --remote`,
    );
  }

  return lines.join('\n');
}

/**
 * Guarded D1 migration orchestrator.
 * Refuses execution with zero executor calls unless target, database_id, isolation,
 * migration chain integrity, Ed25519-signed Owner authorization, trusted Owner roster,
 * signed staging verification, signed backup/recovery readiness, anti-replay, and
 * TOCTOU integrity checks all pass. Never accepts boolean flags or unsigned JSON for production.
 * @param {{
 *   repoRoot?: string,
 *   target?: string,
 *   databaseId?: string,
 *   wranglerConfigFile?: string,
 *   env?: Record<string, string | undefined>,
 *   appliedMigrations?: string[],
 *   appliedMigrationsFile?: string | null,
 *   authKeystoreFile?: string | null,
 *   ownerRosterFile?: string | null,
 *   stagingEvidenceFile?: string | null,
 *   backupReadinessFile?: string | null,
 *   productionAuthFile?: string | null,
 *   antiReplayStateFile?: string | null,
 *   nowUtc?: string,
 *   dryRun?: boolean,
 *   requireExecutionGates?: boolean,
 *   json?: boolean,
 *   executor?: (invocation: { command: string, args: string[], cwd: string, env: Record<string, string | undefined> }) => string,
 *   beforeExecuteHook?: (() => void | Promise<void>) | null,
 * }} [options]
 */
export async function executeGuardedD1Migration({
  repoRoot = DEFAULT_REPO_ROOT,
  target = '',
  databaseId = '',
  wranglerConfigFile = undefined,
  env = process.env,
  appliedMigrations = [],
  appliedMigrationsFile = null,
  authKeystoreFile = null,
  ownerRosterFile = null,
  stagingEvidenceFile = null,
  backupReadinessFile = null,
  productionAuthFile = null,
  antiReplayStateFile = null,
  nowUtc = undefined,
  dryRun = true,
  requireExecutionGates = false,
  json = false,
  executor = defaultExecutor,
  beforeExecuteHook = null,
} = {}) {
  const issues = [];
  const resolvedRoot = path.resolve(repoRoot);

  if (target !== 'staging' && target !== 'production') {
    addIssue(
      issues,
      'INVALID_TARGET',
      'migration_target',
      `Remote D1 migration requires explicit target "staging" or "production" (received "${String(target || '')}"). Never falls back to local or default.`,
      'Specify --target staging or --target production.'
    );
    return {
      ok: false,
      executed: false,
      dryRun,
      blockedReason: issues[0].message,
      issues,
    };
  }

  const expectedEnv = EXPECTED_D1_ENVIRONMENTS[target];
  const rawWranglerPath = wranglerConfigFile
    ? path.resolve(wranglerConfigFile)
    : path.join(resolvedRoot, 'workers/suvra-api/wrangler.jsonc');

  let wranglerSnap;
  let wranglerConfig;
  try {
    wranglerSnap = readCanonicalRegularFile(rawWranglerPath, 'wrangler configuration');
    wranglerConfig = JSON.parse(stripJsonComments(wranglerSnap.raw));
  } catch (err) {
    addIssue(
      issues,
      err && typeof err === 'object' && 'code' in err ? String(err.code) : 'INVALID_WRANGLER_CONFIG',
      'wrangler_config',
      err instanceof Error ? err.message : String(err),
      'Ensure workers/suvra-api/wrangler.jsonc exists as a valid regular JSONC file.'
    );
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      blockedReason: issues[0].message,
      issues,
    };
  }

  const targetEnvBlock = wranglerConfig?.env?.[target];
  const stagingEnvBlock = wranglerConfig?.env?.staging;
  const prodEnvBlock = wranglerConfig?.env?.production;

  if (!targetEnvBlock) {
    addIssue(
      issues,
      'MISSING_WORKER_ENV_BLOCK',
      'wrangler_env',
      `Missing env.${target} block in ${wranglerSnap.path}.`,
      `Configure isolated env.${target} block in wrangler.jsonc.`
    );
  }

  const targetD1List = Array.isArray(targetEnvBlock?.d1_databases) ? targetEnvBlock.d1_databases : [];
  const primaryDb = targetD1List.find((d) => d.binding === 'DB') ?? targetD1List[0];

  if (!primaryDb || primaryDb.binding !== 'DB') {
    addIssue(
      issues,
      'MISSING_D1_BINDING',
      'wrangler_d1',
      `Wrangler env.${target} is missing mandatory D1 binding "DB".`,
      `Configure env.${target}.d1_databases with binding "DB".`
    );
  }

  const configuredId = String(primaryDb?.database_id ?? '').trim();
  const configuredName = String(primaryDb?.database_name ?? '').trim();

  if (configuredId === LOCAL_SENTINEL_D1_ID) {
    addIssue(
      issues,
      'LOCAL_SENTINEL_D1_ID',
      'sentinel_d1',
      `Refusing remote migration: env.${target} references local-only sentinel database_id ${LOCAL_SENTINEL_D1_ID}.`,
      `Configure the real ${target} D1 UUID.`
    );
  } else if (!configuredId || !isValidUuid(configuredId)) {
    addIssue(
      issues,
      'INVALID_D1_DATABASE_ID',
      'wrangler_d1',
      `Wrangler env.${target} has missing or invalid D1 database_id ("${configuredId}").`,
      `Set exact ${target} database_id "${expectedEnv.databaseId}".`
    );
  }

  if (configuredName !== expectedEnv.databaseName) {
    addIssue(
      issues,
      'D1_DATABASE_NAME_MISMATCH',
      'wrangler_d1',
      `Wrangler env.${target} database_name ("${configuredName}") must be "${expectedEnv.databaseName}".`,
      `Configure database_name "${expectedEnv.databaseName}".`
    );
  }

  if (configuredId && configuredId !== expectedEnv.databaseId) {
    addIssue(
      issues,
      'DATABASE_ID_MISMATCH',
      'wrangler_d1',
      `Wrangler env.${target} database_id ("${configuredId}") does not match expected Owner-provisioned ${target} ID "${expectedEnv.databaseId}".`,
      `Bind "${expectedEnv.databaseId}" for ${target}.`
    );
  }

  if (String(primaryDb?.migrations_dir ?? '').trim() !== expectedEnv.migrationsDir) {
    addIssue(
      issues,
      'INVALID_MIGRATIONS_DIR',
      'wrangler_d1',
      `Wrangler env.${target} D1 binding must specify migrations_dir: "${expectedEnv.migrationsDir}".`,
      `Set migrations_dir: "${expectedEnv.migrationsDir}".`
    );
  }

  if (String(primaryDb?.migrations_table ?? '').trim() !== expectedEnv.migrationsTable) {
    addIssue(
      issues,
      'INVALID_MIGRATIONS_TABLE',
      'wrangler_d1',
      `Wrangler env.${target} D1 binding must specify migrations_table: "${expectedEnv.migrationsTable}".`,
      `Set migrations_table: "${expectedEnv.migrationsTable}".`
    );
  }

  // Staging vs Production isolation / collision defense
  const stagingDb = Array.isArray(stagingEnvBlock?.d1_databases)
    ? stagingEnvBlock.d1_databases.find((d) => d.binding === 'DB') ?? stagingEnvBlock.d1_databases[0]
    : null;
  const prodDb = Array.isArray(prodEnvBlock?.d1_databases)
    ? prodEnvBlock.d1_databases.find((d) => d.binding === 'DB') ?? prodEnvBlock.d1_databases[0]
    : null;

  if (stagingDb && prodDb) {
    if (
      stagingDb.database_id &&
      prodDb.database_id &&
      stagingDb.database_id === prodDb.database_id
    ) {
      addIssue(
        issues,
        'SHARED_STAGING_PRODUCTION_RESOURCES',
        'env_isolation',
        `Staging and production D1 configurations share identical database_id "${stagingDb.database_id}".`,
        'Use distinct database_ids for staging and production.'
      );
    }
    if (
      stagingDb.database_name &&
      prodDb.database_name &&
      stagingDb.database_name === prodDb.database_name
    ) {
      addIssue(
        issues,
        'SHARED_STAGING_PRODUCTION_RESOURCES',
        'env_isolation',
        `Staging and production D1 configurations share identical database_name "${stagingDb.database_name}".`,
        'Use distinct database_names (suvra-d1-staging vs suvra-d1-production).'
      );
    }
  }

  // Explicit supplied database_id check (must match intended environment and never equal sentinel or peer)
  const suppliedId = String(databaseId || env.D1_DATABASE_ID || '').trim();
  if (!suppliedId) {
    addIssue(
      issues,
      'MISSING_INTENDED_DATABASE_ID',
      'explicit_target_binding',
      `Explicit --database-id is required for ${target} migration to prevent accidental cross-environment writes.`,
      `Pass --database-id ${expectedEnv.databaseId}.`
    );
  } else if (suppliedId === LOCAL_SENTINEL_D1_ID) {
    addIssue(
      issues,
      'LOCAL_SENTINEL_D1_ID',
      'sentinel_d1',
      `Local sentinel D1 ID (${LOCAL_SENTINEL_D1_ID}) is rejected for remote ${target} migrations.`,
      `Supply --database-id ${expectedEnv.databaseId}.`
    );
  } else if (suppliedId !== expectedEnv.databaseId) {
    addIssue(
      issues,
      'DATABASE_ID_MISMATCH',
      'explicit_target_binding',
      `Supplied database_id ("${suppliedId}") does not match intended ${target} D1 database "${expectedEnv.databaseId}".`,
      `Use --database-id ${expectedEnv.databaseId} for ${target}.`
    );
  }

  // Load applied migrations list if provided via file
  let resolvedApplied = appliedMigrations;
  if (appliedMigrationsFile) {
    try {
      const appliedSnap = readCanonicalRegularFile(appliedMigrationsFile, 'applied migrations JSON');
      const parsedApplied = JSON.parse(appliedSnap.raw);
      if (Array.isArray(parsedApplied)) {
        resolvedApplied = parsedApplied.map((item) =>
          typeof item === 'string' ? item : String(item?.name || item?.tag || '')
        );
      } else {
        throw new Error('Applied migrations file must contain a JSON array.');
      }
    } catch (err) {
      addIssue(
        issues,
        'INVALID_APPLIED_MIGRATIONS_EVIDENCE',
        'migration_chain',
        err instanceof Error ? err.message : String(err),
        'Provide valid JSON array of applied migration names.'
      );
    }
  }

  const workerDir = path.dirname(wranglerSnap.path);
  const migrationsDirAbs = path.join(workerDir, expectedEnv.migrationsDir);
  const chainReport = inspectMigrationChain({
    migrationsDir: migrationsDirAbs,
    appliedMigrations: resolvedApplied,
  });
  issues.push(...chainReport.issues);

  // Execution gates (enforced strictly whenever live remote execution OR --require-execution-gates is requested)
  const enforceExecutionGates = !dryRun || requireExecutionGates;
  const ownerApproved = String(env.OWNER_REMOTE_MIGRATION_APPROVED || '').trim() === 'true';
  const explicitConfirm = String(env.CONFIRM_EXPLICIT_REMOTE_MIGRATION || '').trim() === 'true';
  const configuredAccountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();

  let signedEvidenceResult = null;
  if (enforceExecutionGates) {
    if (configuredAccountId && configuredAccountId !== VERIFIED_CLOUDFLARE_ACCOUNT_ID) {
      addIssue(
        issues,
        'ACCOUNT_IDENTITY_MISMATCH',
        'account_identity',
        `CLOUDFLARE_ACCOUNT_ID ("${configuredAccountId}") does not match verified account "${VERIFIED_CLOUDFLARE_ACCOUNT_ID}".`,
        `Use exact Cloudflare Account ID ${VERIFIED_CLOUDFLARE_ACCOUNT_ID}.`
      );
    }
    if (!ownerApproved) {
      addIssue(
        issues,
        'REMOTE_MIGRATION_NOT_APPROVED',
        'owner_authorization',
        `Remote D1 migration for ${target} refused: OWNER_REMOTE_MIGRATION_APPROVED must be "true".`,
        'Obtain explicit Owner authorization before running remote D1 migrations.'
      );
    }
    if (!dryRun && !explicitConfirm) {
      addIssue(
        issues,
        'REMOTE_MIGRATION_UNCONFIRMED',
        'owner_authorization',
        `Remote D1 migration execution refused: CONFIRM_EXPLICIT_REMOTE_MIGRATION must be "true".`,
        'Explicitly set CONFIRM_EXPLICIT_REMOTE_MIGRATION=true during Owner execution.'
      );
    }
    if (target === 'production') {
      signedEvidenceResult = verifyProductionD1WritePreconditions({
        operation: 'd1_production_migration',
        chainMigrations: chainReport.migrations,
        env,
        authKeystoreFile,
        ownerRosterFile,
        stagingEvidenceFile,
        backupReadinessFile,
        productionAuthFile,
        antiReplayStateFile,
        nowUtc,
      });
      if (!signedEvidenceResult.ok) {
        for (const evIssue of signedEvidenceResult.issues) {
          addIssue(
            issues,
            evIssue.code,
            evIssue.check,
            evIssue.message,
            evIssue.remediation
          );
        }
      }
    }
  }

  const signedProductionVerified = Boolean(
    target === 'production' && enforceExecutionGates && signedEvidenceResult?.ok && signedEvidenceResult.verified
  );

  if (issues.length > 0) {
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      databaseName: expectedEnv.databaseName,
      databaseId: expectedEnv.databaseId,
      blockedReason: issues[0].message,
      issues,
      chain: {
        totalCount: chainReport.migrations.length,
        appliedCount: chainReport.appliedMigrations.length,
        pendingCount: chainReport.pendingMigrations.length,
        pendingFiles: chainReport.pendingMigrations.map((m) => m.fileName),
      },
      gates: {
        ownerMigrationAuthorized: ownerApproved,
        explicitConfirmation: explicitConfirm,
        stagingVerified: target === 'staging' ? undefined : signedProductionVerified,
        backupReadinessVerified: target === 'staging' ? undefined : signedProductionVerified,
        signedProductionAuthorizationVerified:
          target === 'staging' ? undefined : signedProductionVerified,
      },
      ownerCommands: buildOwnerMigrationCommands({
        target,
        databaseName: expectedEnv.databaseName,
        databaseId: expectedEnv.databaseId,
      }),
    };
  }

  // Test hook right before TOCTOU re-verification
  if (typeof beforeExecuteHook === 'function') {
    await beforeExecuteHook();
  }

  // Re-verify Wrangler and migration file digests immediately before invocation
  const postWrangler = readCanonicalRegularFile(wranglerSnap.path, 'wrangler configuration');
  if (postWrangler.sha256 !== wranglerSnap.sha256) {
    const msg = 'Wrangler configuration changed on disk between validation and migration invocation (TOCTOU blocked).';
    return {
      ok: false,
      executed: false,
      dryRun,
      target,
      blockedReason: msg,
      issues: [
        {
          code: 'CONFIG_SWAPPED_AFTER_VALIDATION',
          check: 'toctou_guard',
          severity: 'blocker',
          message: msg,
        },
      ],
    };
  }
  for (const m of chainReport.migrations) {
    const postMigration = readCanonicalRegularFile(m.path, `migration ${m.fileName}`);
    if (postMigration.sha256 !== m.sha256) {
      const msg = `Migration file ${m.fileName} changed on disk after validation (TOCTOU blocked).`;
      return {
        ok: false,
        executed: false,
        dryRun,
        target,
        blockedReason: msg,
        issues: [
          {
            code: 'MIGRATION_SWAPPED_AFTER_VALIDATION',
            check: 'toctou_guard',
            severity: 'blocker',
            message: msg,
          },
        ],
      };
    }
  }

  if (target === 'production' && enforceExecutionGates && signedEvidenceResult?.verified) {
    try {
      signedEvidenceResult.verified.reverifyAndConsume(!dryRun);
    } catch (err) {
      const code = err instanceof D1EvidenceError ? err.code : 'EVIDENCE_TOCTOU_OR_REPLAY_FAILED';
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        executed: false,
        dryRun,
        target,
        databaseName: expectedEnv.databaseName,
        databaseId: expectedEnv.databaseId,
        blockedReason: msg,
        issues: [
          {
            code,
            check: 'toctou_and_anti_replay',
            severity: 'blocker',
            message: msg,
          },
        ],
      };
    }
  }

  const invocation = {
    command: 'bun',
    args: [
      'x',
      'wrangler',
      'd1',
      'migrations',
      'apply',
      'DB',
      '--config',
      wranglerSnap.path,
      '--env',
      target,
      '--remote',
    ],
    cwd: workerDir,
    env: { ...process.env, ...env },
    target,
    databaseName: expectedEnv.databaseName,
    databaseId: expectedEnv.databaseId,
  };

  let output = null;
  let executed = false;
  if (!dryRun) {
    output = await executor(invocation);
    executed = true;
  }

  return {
    ok: true,
    executed,
    dryRun,
    target,
    workerName: expectedEnv.workerName,
    binding: expectedEnv.binding,
    databaseName: expectedEnv.databaseName,
    databaseId: expectedEnv.databaseId,
    migrationsDir: expectedEnv.migrationsDir,
    migrationsTable: expectedEnv.migrationsTable,
    chain: {
      totalCount: chainReport.migrations.length,
      appliedCount: chainReport.appliedMigrations.length,
      pendingCount: chainReport.pendingMigrations.length,
      migrations: chainReport.migrations.map((m) => ({
        idx: m.idx,
        fileName: m.fileName,
        sha256: m.sha256,
      })),
      pendingFiles: chainReport.pendingMigrations.map((m) => m.fileName),
    },
    gates: {
      ownerMigrationAuthorized: ownerApproved,
      explicitConfirmation: explicitConfirm,
      stagingVerified: target === 'staging' ? undefined : signedProductionVerified,
      backupReadinessVerified: target === 'staging' ? undefined : signedProductionVerified,
      signedProductionAuthorizationVerified:
        target === 'staging' ? undefined : signedProductionVerified,
      authorizationId: signedEvidenceResult?.verified?.authorizationId,
      approvedByOwnerId: signedEvidenceResult?.verified?.approvedByOwnerId,
    },
    invocation: {
      command: invocation.command,
      args: invocation.args,
      cwd: invocation.cwd,
    },
    ownerCommands: buildOwnerMigrationCommands({
      target,
      databaseName: expectedEnv.databaseName,
      databaseId: expectedEnv.databaseId,
    }),
    output: output !== null ? String(output) : null,
    json,
  };
}

function parseCliArgs(argv) {
  const opts = {
    target: '',
    databaseId: '',
    wranglerConfigFile: undefined,
    appliedMigrationsFile: null,
    authKeystoreFile: null,
    ownerRosterFile: null,
    stagingEvidenceFile: null,
    backupReadinessFile: null,
    productionAuthFile: null,
    antiReplayStateFile: null,
    dryRun: true,
    requireExecutionGates: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--target' && argv[i + 1]) {
      opts.target = argv[++i];
    } else if (token === '--database-id' && argv[i + 1]) {
      opts.databaseId = argv[++i];
    } else if (token === '--wrangler-config' && argv[i + 1]) {
      opts.wranglerConfigFile = argv[++i];
    } else if (token === '--applied-migrations-json' && argv[i + 1]) {
      opts.appliedMigrationsFile = argv[++i];
    } else if (token === '--auth-keystore' && argv[i + 1]) {
      opts.authKeystoreFile = argv[++i];
    } else if (token === '--owner-roster' && argv[i + 1]) {
      opts.ownerRosterFile = argv[++i];
    } else if (
      (token === '--staging-evidence' || token === '--staging-verified-evidence') &&
      argv[i + 1]
    ) {
      opts.stagingEvidenceFile = argv[++i];
    } else if (token === '--backup-readiness-evidence' && argv[i + 1]) {
      opts.backupReadinessFile = argv[++i];
    } else if (token === '--production-auth' && argv[i + 1]) {
      opts.productionAuthFile = argv[++i];
    } else if (token === '--anti-replay-state' && argv[i + 1]) {
      opts.antiReplayStateFile = argv[++i];
    } else if (token === '--dry-run') {
      opts.dryRun = true;
    } else if (token === '--require-execution-gates') {
      opts.requireExecutionGates = true;
    } else if (token === '--execute-remote') {
      opts.dryRun = false;
    } else if (token === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Rejected unsupported argument "${token}".`);
    }
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[GUARDED D1 MIGRATION BLOCKED] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const res = await executeGuardedD1Migration(cli);
  if (cli.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (!res.ok) {
    console.error(`[GUARDED D1 MIGRATION REFUSED] ${res.blockedReason}`);
    for (const issue of res.issues || []) {
      console.error(` - [${issue.code}] ${issue.message}`);
    }
  } else {
    console.log(
      `[GUARDED D1 MIGRATION ${res.dryRun ? 'PLAN OK (DRY-RUN)' : 'EXECUTED'}] ${res.target} -> ${res.databaseName} (${res.databaseId}) · pending ${res.chain.pendingCount}/${res.chain.totalCount}`
    );
    if (res.dryRun && res.ownerCommands) {
      console.log('\nExact Owner-executable commands (not executed remotely):\n');
      console.log(res.ownerCommands);
    }
  }
  if (!res.ok) {
    process.exit(1);
  }
}
