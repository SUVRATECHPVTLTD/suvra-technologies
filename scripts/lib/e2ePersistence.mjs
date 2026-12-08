import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DEFAULT_WRANGLER_ROOT = path.resolve('workers/suvra-api/.wrangler');
export const DEFAULT_WRANGLER_PERSIST_DIR = path.resolve('workers/suvra-api/.wrangler/state');

export function assertIsolatedPersistDir(persistDir) {
  if (typeof persistDir !== 'string' || !persistDir.trim()) {
    throw new Error('E2E PERSISTENCE ISOLATION ERROR: persistDir must be a non-empty path.');
  }
  const resolved = path.resolve(persistDir);
  if (
    resolved === DEFAULT_WRANGLER_ROOT ||
    resolved === DEFAULT_WRANGLER_PERSIST_DIR ||
    resolved.startsWith(`${DEFAULT_WRANGLER_ROOT}${path.sep}`)
  ) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION ERROR: Refusing to use default workspace .wrangler directory (${resolved}).`
    );
  }
  return resolved;
}

export function createIsolatedPersistDir(prefix = 'suvra-e2e-persist-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return assertIsolatedPersistDir(dir);
}

export function applyIsolatedMigrationsAndSeed(persistDir) {
  const safePersistDir = assertIsolatedPersistDir(persistDir);
  execFileSync(
    'bun',
    [
      'x',
      '--cwd',
      'workers/suvra-api',
      'wrangler',
      'd1',
      'migrations',
      'apply',
      'DB',
      '--local',
      '--persist-to',
      safePersistDir,
      '--force',
    ],
    { stdio: 'pipe' }
  );
  execFileSync(
    'bun',
    ['--cwd=workers/suvra-api', 'run', 'db:seed:local', '--', '--persist-to', safePersistDir],
    { stdio: 'pipe' }
  );
}

export function queryIsolatedD1(persistDir, sql) {
  const safePersistDir = assertIsolatedPersistDir(persistDir);
  const raw = execFileSync(
    'bun',
    [
      'x',
      '--cwd',
      'workers/suvra-api',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      safePersistDir,
      '--json',
      '--command',
      sql,
    ],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(raw);
  return parsed?.[0]?.results ?? [];
}

function collectDirectoryFingerprints(rootDir) {
  if (!fs.existsSync(rootDir)) {
    return { exists: false, files: {} };
  }
  const files = {};
  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootDir, fullPath);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const stat = fs.statSync(fullPath);
        const contentHash = crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
        files[relPath] = `${stat.size}:${contentHash}`;
      }
    }
  }
  walk(rootDir);
  return { exists: true, files };
}

export function captureDefaultStateSnapshot() {
  return collectDirectoryFingerprints(DEFAULT_WRANGLER_PERSIST_DIR);
}

export function assertDefaultStateUnchanged(beforeSnapshot) {
  const afterSnapshot = collectDirectoryFingerprints(DEFAULT_WRANGLER_PERSIST_DIR);
  const beforeJson = JSON.stringify(beforeSnapshot);
  const afterJson = JSON.stringify(afterSnapshot);
  if (beforeJson !== afterJson) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION FAILURE: Default workers/suvra-api/.wrangler/state changed during E2E execution!`
    );
  }
}

export function cleanupIsolatedPersistDir(persistDir) {
  if (!persistDir) return;
  const safePersistDir = assertIsolatedPersistDir(persistDir);
  fs.rmSync(safePersistDir, { recursive: true, force: true });
}
