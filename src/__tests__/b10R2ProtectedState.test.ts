import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  assertIsolatedPersistDir,
  cleanupIsolatedPersistDir,
  createIsolatedPersistDir,
  DEFAULT_WRANGLER_PERSIST_DIR,
} from '../../scripts/lib/e2ePersistence.mjs';

const REPO_ROOT = process.cwd();

interface FileSnapshotEntry {
  relPath: string;
  size: number;
  sha256: string;
}

function captureRecursiveTreeSnapshot(rootDir: string): FileSnapshotEntry[] {
  const entries: FileSnapshotEntry[] = [];
  function walk(dir: string) {
    const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const bytes = fs.readFileSync(fullPath);
        entries.push({
          relPath: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
          size: bytes.length,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        });
      }
    }
  }
  walk(rootDir);
  return entries;
}

describe('B10-R2.11 Protected Populated Development State Invariance', () => {
  test('Populated representative local .wrangler/state SQLite & R2 fixture remains 100% bit-identical across builds, guard checks, and isolated Wrangler workflows', () => {
    const fixtureRepoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'suvra-b10r2-protected-fixture-'));
    let isolatedTempPersist: string | null = null;

    try {
      // Create a representative populated protected development state tree in an isolated disposable fixture repo
      const fixtureStateDir = path.join(fixtureRepoRoot, 'workers', 'suvra-api', '.wrangler', 'state');
      const d1Dir = path.join(fixtureStateDir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
      const r2BlobsDir = path.join(fixtureStateDir, 'v3', 'r2', 'suvra-public-media-local', 'blobs');
      fs.mkdirSync(d1Dir, { recursive: true });
      fs.mkdirSync(r2BlobsDir, { recursive: true });

      const sqlitePath = path.join(d1Dir, 'populated-dev-db.sqlite');
      const db = new DatabaseSync(sqlitePath);
      try {
        db.exec(`
          CREATE TABLE enquiries (
            id TEXT PRIMARY KEY,
            reference_code TEXT NOT NULL,
            full_name TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          INSERT INTO enquiries (id, reference_code, full_name, created_at)
          VALUES ('enq-fixture-1', 'SUV-DEV-0001', 'Synthetic Protected Dev Row', '2026-12-11T00:00:00.000Z');
        `);
      } finally {
        db.close();
      }

      const blobPath = path.join(r2BlobsDir, 'sample-media-blob.bin');
      fs.writeFileSync(blobPath, Buffer.from('synthetic-protected-dev-media-blob-bytes-v1'));
      const metaPath = path.join(fixtureStateDir, 'v3', 'r2', 'suvra-public-media-local', 'index.json');
      fs.writeFileSync(metaPath, JSON.stringify({ key: 'articles/hero.png', protected: true }, null, 2));

      // Capture exact pre-execution inventory, byte sizes, and SHA-256 digests
      const beforeSnapshot = captureRecursiveTreeSnapshot(fixtureStateDir);
      expect(beforeSnapshot.length).toBe(3);

      // Verify persistence guard rejects default repo .wrangler/state AND rejects the fixture's .wrangler/state when executed from fixtureRepoRoot
      expect(() => assertIsolatedPersistDir(DEFAULT_WRANGLER_PERSIST_DIR)).toThrow(/default workspace \.wrangler/i);
      const moduleUrl = new URL('../../scripts/lib/e2ePersistence.mjs', import.meta.url).href;
      let fixtureGuardRejected = false;
      try {
        execFileSync(
          'node',
          [
            '--input-type=module',
            '-e',
            `import { assertIsolatedPersistDir } from ${JSON.stringify(moduleUrl)}; assertIsolatedPersistDir(${JSON.stringify(fixtureStateDir)});`,
          ],
          { cwd: fixtureRepoRoot, stdio: 'pipe' }
        );
      } catch (err) {
        const stderr = (err as { stderr?: Buffer }).stderr?.toString('utf8') ?? '';
        fixtureGuardRejected = /default workspace \.wrangler/i.test(stderr);
      }
      expect(fixtureGuardRejected).toBe(true);

      // Execute actual repository build + admin build + isolated Wrangler D1 migrations against a separate isolated persist dir
      execFileSync('bun', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });
      execFileSync('bun', ['run', '--cwd', 'apps/admin', 'build'], { cwd: REPO_ROOT, stdio: 'pipe' });

      isolatedTempPersist = createIsolatedPersistDir('suvra-b10r2-isolated-');
      const wranglerBin = path.join(REPO_ROOT, 'workers/suvra-api/node_modules/.bin/wrangler');
      execFileSync(
        wranglerBin,
        ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', isolatedTempPersist, '--force'],
        { cwd: path.join(REPO_ROOT, 'workers/suvra-api'), stdio: 'pipe' }
      );

      // Re-verify the populated protected development state tree: identical inventory, byte sizes, and SHA-256 hashes
      const afterSnapshot = captureRecursiveTreeSnapshot(fixtureStateDir);
      expect(afterSnapshot).toEqual(beforeSnapshot);

      // Also confirm SQLite user data was not migrated, seeded, or dropped
      const verifyDb = new DatabaseSync(sqlitePath, { readOnly: true });
      try {
        const rows = verifyDb.prepare('SELECT id, reference_code, full_name FROM enquiries').all() as Array<{
          id: string;
          reference_code: string;
          full_name: string;
        }>;
        expect(rows).toEqual([
          { id: 'enq-fixture-1', reference_code: 'SUV-DEV-0001', full_name: 'Synthetic Protected Dev Row' },
        ]);
      } finally {
        verifyDb.close();
      }

      // And real repository default .wrangler/state remains absent
      expect(fs.existsSync(DEFAULT_WRANGLER_PERSIST_DIR)).toBe(false);
    } finally {
      if (isolatedTempPersist) {
        cleanupIsolatedPersistDir(isolatedTempPersist);
      }
      fs.rmSync(fixtureRepoRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
