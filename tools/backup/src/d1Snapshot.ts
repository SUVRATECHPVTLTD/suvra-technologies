import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sha256Hex } from './crypto';
import { assertNoSymlinksAlongPath } from './pathSafety';
import type {
  MigrationRecordDigest,
  R2BucketScope,
  TableClassification,
  TableCriticality,
} from './types';

export const EXPECTED_D1_TABLES: ReadonlyArray<{
  name: string;
  criticality: TableCriticality;
  containsPii: boolean;
}> = [
  { name: 'admin_identities', criticality: 'business_critical', containsPii: true },
  { name: 'ai_knowledge_entries', criticality: 'business_critical', containsPii: false },
  { name: 'ai_knowledge_revisions', criticality: 'business_critical', containsPii: false },
  { name: 'assistant_budget_reservations', criticality: 'transient_operational', containsPii: false },
  { name: 'assistant_circuit_breaker', criticality: 'transient_operational', containsPii: false },
  { name: 'assistant_config', criticality: 'business_critical', containsPii: false },
  { name: 'assistant_session_windows', criticality: 'transient_operational', containsPii: false },
  { name: 'assistant_usage_logs', criticality: 'transient_operational', containsPii: false },
  { name: 'audit_logs', criticality: 'business_critical', containsPii: false },
  { name: 'client_authorizations', criticality: 'business_critical', containsPii: false },
  { name: 'cms_article_revisions', criticality: 'business_critical', containsPii: false },
  { name: 'cms_articles', criticality: 'business_critical', containsPii: false },
  { name: 'cms_case_studies', criticality: 'business_critical', containsPii: false },
  { name: 'cms_case_study_revisions', criticality: 'business_critical', containsPii: false },
  { name: 'enquiries', criticality: 'business_critical', containsPii: true },
  { name: 'enquiry_notifications', criticality: 'business_critical', containsPii: false },
  { name: 'idempotency_keys', criticality: 'transient_operational', containsPii: false },
  { name: 'media_assets', criticality: 'business_critical', containsPii: false },
  { name: 'media_upload_sessions', criticality: 'transient_operational', containsPii: false },
  { name: 'pricing_configs', criticality: 'business_critical', containsPii: false },
  { name: 'pricing_revisions', criticality: 'business_critical', containsPii: false },
  { name: 'storage_usage_counters', criticality: 'business_critical', containsPii: false },
];

export const FORBIDDEN_TRANSCRIPT_TABLES = [
  'chat_transcripts',
  'assistant_transcripts',
  'assistant_messages',
  'chat_messages',
];

export interface D1MediaAssetSnapshotRow {
  id: string;
  bucketScope: R2BucketScope;
  objectKey: string;
  quarantineKey: string | null;
  byteSize: number;
  sha256: string | null;
  lifecycleStatus: string;
}

export interface D1SnapshotResult {
  snapshotSqlitePath: string;
  databaseLabel: string;
  snapshotByteSize: number;
  snapshotBytes?: Buffer;
  migrationCount: number;
  migrations: MigrationRecordDigest[];
  schemaFingerprintSha256: string;
  expectedTableCount: number;
  actualTableCount: number;
  allVerifiedTablesPresent: boolean;
  hasTranscriptTable: boolean;
  tableSummaries: TableClassification[];
  mediaAssets: D1MediaAssetSnapshotRow[];
  apiRequestsUsed?: number;
}

export class D1SnapshotError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'D1SnapshotError';
    this.code = code;
  }
}

export function locateLocalD1SqliteFile(options: {
  persistToDir?: string;
  sqliteFilePath?: string;
}): string {
  if (options.sqliteFilePath) {
    const resolved = path.resolve(options.sqliteFilePath);
    assertNoSymlinksAlongPath(resolved);
    if (!fs.existsSync(resolved)) {
      throw new D1SnapshotError('D1_SQLITE_NOT_FOUND', `Local D1 SQLite file not found: "${resolved}".`);
    }
    return resolved;
  }

  if (options.persistToDir) {
    const base = path.resolve(options.persistToDir);
    assertNoSymlinksAlongPath(base);
    const d1Dir = path.join(base, 'v3', 'd1', 'miniflare-D1DatabaseObject');
    if (!fs.existsSync(d1Dir)) {
      throw new D1SnapshotError('D1_PERSIST_DIR_NOT_FOUND', `Miniflare D1 directory not found: "${d1Dir}".`);
    }
    const candidates = fs
      .readdirSync(d1Dir)
      .filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
      .map((name) => path.join(d1Dir, name));
    if (candidates.length === 0) {
      throw new D1SnapshotError('D1_SQLITE_MISSING', `No application .sqlite file found in "${d1Dir}".`);
    }
    if (candidates.length > 1) {
      // Pick the largest / active migrated DB if multiple exist
      candidates.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    }
    return candidates[0]!;
  }

  throw new D1SnapshotError(
    'D1_SOURCE_UNSPECIFIED',
    'Local backup requires --persist-to <dir> or --d1-sqlite <path>.'
  );
}

export function computeRepoMigrationDigests(migrationsDir: string): MigrationRecordDigest[] {
  const resolved = path.resolve(migrationsDir);
  if (!fs.existsSync(resolved)) {
    return [];
  }
  return fs
    .readdirSync(resolved)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort((a, b) => a.localeCompare(b))
    .map((filename) => {
      const content = fs.readFileSync(path.join(resolved, filename));
      return {
        filename,
        sha256: sha256Hex(content),
      };
    });
}

function sqlLiteralPath(filePath: string): string {
  return `'${filePath.replace(/'/g, "''")}'`;
}

export function inspectSqliteSnapshotDatabase(
  sqlitePath: string,
  repoMigrationsDir: string
): Omit<D1SnapshotResult, 'snapshotSqlitePath' | 'databaseLabel' | 'snapshotBytes' | 'snapshotByteSize'> {
  assertNoSymlinksAlongPath(sqlitePath);
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all() as Array<Record<string, unknown>>;
    const firstStatus = String(integrity[0]?.integrity_check ?? '').toLowerCase();
    if (firstStatus !== 'ok') {
      throw new D1SnapshotError('SQLITE_INTEGRITY_FAILED', `SQLite integrity check failed: ${firstStatus}`);
    }

    const fkIssues = db.prepare('PRAGMA foreign_key_check').all();
    if (fkIssues.length > 0) {
      throw new D1SnapshotError(
        'SQLITE_FOREIGN_KEY_VIOLATION',
        `SQLite foreign key check reported ${fkIssues.length} violation(s).`
      );
    }

    const tableRows = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`
      )
      .all() as Array<{ name: string }>;
    const existingTableNames = new Set(tableRows.map((r) => r.name));

    const hasTranscriptTable = FORBIDDEN_TRANSCRIPT_TABLES.some((t) => existingTableNames.has(t));
    const missingTables = EXPECTED_D1_TABLES.filter((t) => !existingTableNames.has(t.name)).map((t) => t.name);
    const allVerifiedTablesPresent = missingTables.length === 0;

    // Schema DDL fingerprint (normalized ignoring ephemeral metadata)
    const ddlRows = db
      .prepare(
        `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' AND name != '_cf_KV' ORDER BY type ASC, name ASC`
      )
      .all() as Array<{ type: string; name: string; sql: string }>;
    const schemaFingerprintSha256 = sha256Hex(JSON.stringify(ddlRows));

    // Migration checks
    const repoDigests = computeRepoMigrationDigests(repoMigrationsDir);
    const appliedMigrationNames = new Set<string>();
    if (existingTableNames.has('d1_migrations')) {
      const migRows = db.prepare('SELECT name FROM d1_migrations ORDER BY id ASC').all() as Array<{ name: string }>;
      for (const r of migRows) {
        appliedMigrationNames.add(r.name);
      }
    }
    const migrations: MigrationRecordDigest[] = repoDigests.map((d) => ({
      ...d,
      ...(appliedMigrationNames.has(d.filename) ? { appliedName: d.filename } : {}),
    }));

    // Per-table row counts + deterministic canonical SHA-256 digest (without leaking PII)
    const tableSummaries: TableClassification[] = [];
    for (const tableSpec of EXPECTED_D1_TABLES) {
      if (!existingTableNames.has(tableSpec.name)) {
        continue;
      }
      const quoted = `"${tableSpec.name.replace(/"/g, '""')}"`;
      const colInfo = db.prepare(`PRAGMA table_info(${quoted})`).all() as Array<{
        name: string;
        pk: number;
      }>;
      const pkCols = colInfo
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => `"${c.name.replace(/"/g, '""')}"`);
      const orderExpr = pkCols.length > 0 ? pkCols.join(', ') : 'rowid';
      const rows = db.prepare(`SELECT * FROM ${quoted} ORDER BY ${orderExpr}`).all();
      const rowHash = crypto.createHash('sha256');
      for (const row of rows) {
        rowHash.update(JSON.stringify(row));
        rowHash.update('\n');
      }
      tableSummaries.push({
        tableName: tableSpec.name,
        criticality: tableSpec.criticality,
        rowCount: rows.length,
        digestSha256: rowHash.digest('hex'),
        containsPii: tableSpec.containsPii,
      });
    }

    let mediaAssets: D1MediaAssetSnapshotRow[] = [];
    if (existingTableNames.has('media_assets')) {
      const rawAssets = db
        .prepare(
          `SELECT id, bucket_scope, object_key, quarantine_key, byte_size, sha256, lifecycle_status FROM media_assets ORDER BY id ASC`
        )
        .all() as Array<{
        id: string;
        bucket_scope: R2BucketScope;
        object_key: string;
        quarantine_key: string | null;
        byte_size: number;
        sha256: string | null;
        lifecycle_status: string;
      }>;
      mediaAssets = rawAssets.map((r) => ({
        id: r.id,
        bucketScope: r.bucket_scope,
        objectKey: r.object_key,
        quarantineKey: r.quarantine_key,
        byteSize: r.byte_size,
        sha256: r.sha256,
        lifecycleStatus: r.lifecycle_status,
      }));
    }

    const countedTables = tableSummaries.length;

    return {
      migrationCount: migrations.filter((m) => Boolean(m.appliedName)).length,
      migrations,
      schemaFingerprintSha256,
      expectedTableCount: EXPECTED_D1_TABLES.length,
      actualTableCount: countedTables,
      allVerifiedTablesPresent,
      hasTranscriptTable,
      tableSummaries,
      mediaAssets,
    };
  } finally {
    db.close();
  }
}

export function createConsistentLocalD1Snapshot(params: {
  sourceSqlitePath: string;
  stagingDir: string;
  repoMigrationsDir: string;
  databaseLabel?: string;
  maxRunBytes?: number;
}): D1SnapshotResult {
  assertNoSymlinksAlongPath(params.sourceSqlitePath);
  assertNoSymlinksAlongPath(params.stagingDir);

  const srcStat = fs.lstatSync(params.sourceSqlitePath);
  if (srcStat.isSymbolicLink() || !srcStat.isFile()) {
    throw new D1SnapshotError('INVALID_D1_SOURCE', 'Local D1 SQLite source must be a regular non-symlink file.');
  }
  if (params.maxRunBytes !== undefined && srcStat.size > params.maxRunBytes) {
    throw new D1SnapshotError(
      'MAX_RUN_BYTES_EXCEEDED',
      `Local D1 source (${srcStat.size} B) exceeds BACKUP_MAX_RUN_BYTES (${params.maxRunBytes} B).`
    );
  }

  const snapshotSqlitePath = path.join(params.stagingDir, 'd1-snapshot.sqlite');
  if (fs.existsSync(snapshotSqlitePath)) {
    fs.unlinkSync(snapshotSqlitePath);
  }

  // Open source read-only handle and run VACUUM INTO for transactional WAL-safe point-in-time copy
  const srcDb = new DatabaseSync(params.sourceSqlitePath, { readOnly: true });
  try {
    srcDb.exec(`VACUUM INTO ${sqlLiteralPath(snapshotSqlitePath)}`);
  } finally {
    srcDb.close();
  }

  fs.chmodSync(snapshotSqlitePath, 0o600);
  const snapStat = fs.lstatSync(snapshotSqlitePath);
  if (params.maxRunBytes !== undefined && snapStat.size > params.maxRunBytes) {
    throw new D1SnapshotError(
      'MAX_RUN_BYTES_EXCEEDED',
      `D1 snapshot (${snapStat.size} B) exceeds BACKUP_MAX_RUN_BYTES (${params.maxRunBytes} B).`
    );
  }

  const metadata = inspectSqliteSnapshotDatabase(snapshotSqlitePath, params.repoMigrationsDir);
  if (!metadata.allVerifiedTablesPresent) {
    throw new D1SnapshotError(
      'D1_SCHEMA_INCOMPLETE',
      `Snapshot missing expected tables: expected ${metadata.expectedTableCount}, found ${metadata.actualTableCount}.`
    );
  }
  if (metadata.hasTranscriptTable) {
    throw new D1SnapshotError(
      'FORBIDDEN_TRANSCRIPT_TABLE',
      'Unexpected chat transcript table found; violates B07 zero-transcript architecture.'
    );
  }

  return {
    snapshotSqlitePath,
    databaseLabel: params.databaseLabel ?? 'suvra-d1-local',
    snapshotByteSize: snapStat.size,
    ...metadata,
  };
}
