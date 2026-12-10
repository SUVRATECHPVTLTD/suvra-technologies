import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DEFAULT_WRANGLER_ROOT = path.resolve('workers/suvra-api/.wrangler');
export const DEFAULT_WRANGLER_PERSIST_DIR = path.resolve('workers/suvra-api/.wrangler/state');

const PROTECTED_REPO_SUBDIRS = [
  'src',
  'apps',
  'workers',
  'tools',
  'scripts',
  'docs',
  'public',
  'Suvra-Technologies-Brand-Assets',
  '.github',
  '.git',
  '.wrangler',
  'node_modules',
  'dist',
  'dist-admin',
];

function isInsideOrEqual(candidate, base) {
  return candidate === base || candidate.startsWith(`${base}${path.sep}`);
}

export function resolveCanonicalNoSymlinkPath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('E2E PERSISTENCE ISOLATION ERROR: persistDir must be a non-empty path.');
  }
  if (targetPath.includes('\0') || /[\r\n]/.test(targetPath)) {
    throw new Error('E2E PERSISTENCE ISOLATION ERROR: persistDir contains invalid control characters.');
  }

  const abs = path.resolve(targetPath);
  const parsed = path.parse(abs);
  const parts = abs.slice(parsed.root.length).split(path.sep).filter(Boolean);

  let probe = parsed.root;
  let lastExisting = parsed.root;
  const remaining = [];

  for (let i = 0; i < parts.length; i += 1) {
    probe = path.join(probe, parts[i]);
    let lst = null;
    try {
      lst = fs.lstatSync(probe);
    } catch {
      lst = null;
    }

    if (lst) {
      if (lst.isSymbolicLink()) {
        const isOsTopSymlink = probe === '/tmp' || probe === '/var' || probe === '/etc';
        if (!isOsTopSymlink) {
          throw new Error(
            `E2E PERSISTENCE ISOLATION ERROR: Refusing symlink or dangling symlink along path (${probe}).`
          );
        }
      }
      lastExisting = probe;
    } else {
      remaining.push(...parts.slice(i));
      break;
    }
  }

  const realBase = fs.realpathSync(lastExisting);
  return remaining.length > 0 ? path.join(realBase, ...remaining) : realBase;
}

export function assertIsolatedPersistDir(persistDir) {
  const canonical = resolveCanonicalNoSymlinkPath(persistDir);
  const canonicalRepoRoot = fs.realpathSync(path.resolve('.'));
  const canonicalTmpRoot = fs.realpathSync(os.tmpdir());
  const parsedRoot = path.parse(canonical).root;

  if (canonical === parsedRoot || canonical === canonicalTmpRoot) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION ERROR: Refusing system root or shared temp root (${canonical}).`
    );
  }

  if (
    canonical === canonicalRepoRoot ||
    canonicalRepoRoot.startsWith(`${canonical}${path.sep}`)
  ) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION ERROR: Refusing repository root or ancestor (${canonical}).`
    );
  }

  if (
    isInsideOrEqual(canonical, DEFAULT_WRANGLER_ROOT) ||
    isInsideOrEqual(canonical, DEFAULT_WRANGLER_PERSIST_DIR)
  ) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION ERROR: Refusing default workspace .wrangler directory (${canonical}).`
    );
  }

  for (const subdir of PROTECTED_REPO_SUBDIRS) {
    const protectedAbs = path.join(canonicalRepoRoot, subdir);
    if (isInsideOrEqual(canonical, protectedAbs)) {
      throw new Error(
        `E2E PERSISTENCE ISOLATION ERROR: Refusing protected directory "${subdir}/" (${canonical}).`
      );
    }
  }

  const lower = canonical.toLowerCase();
  for (const token of ['.backup-state', '.suvra-backup-vault', 'keystore.json', '.keystore']) {
    if (lower.includes(token)) {
      throw new Error(
        `E2E PERSISTENCE ISOLATION ERROR: Refusing protected backup/credential path (${canonical}).`
      );
    }
  }

  const isInsideTmp = canonical.startsWith(`${canonicalTmpRoot}${path.sep}`);
  const isDisposableRepoTmp = canonical.startsWith(`${canonicalRepoRoot}${path.sep}.tmp-`);
  if (!isInsideTmp && !isDisposableRepoTmp) {
    throw new Error(
      `E2E PERSISTENCE ISOLATION ERROR: Persistence directory (${canonical}) must live inside system temp or .tmp-* disposable root.`
    );
  }

  return canonical;
}

export function createIsolatedPersistDir(prefix = 'suvra-e2e-persist-') {
  const safePrefix = String(prefix).replace(/[^a-zA-Z0-9._-]/g, '') || 'suvra-e2e-persist-';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), safePrefix));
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

function assertSafeRecursiveTreeForCleanup(dirPath) {
  const rootLst = fs.lstatSync(dirPath);
  if (rootLst.isSymbolicLink() || !rootLst.isDirectory()) {
    throw new Error(`E2E CLEANUP SECURITY ERROR: Target is not a real directory (${dirPath}).`);
  }
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        throw new Error(`E2E CLEANUP SECURITY ERROR: Refusing cleanup over symbolic link (${full}).`);
      }
      if (st.isFile() && st.nlink > 1) {
        throw new Error(
          `E2E CLEANUP SECURITY ERROR: Refusing cleanup over hard-linked sensitive file (${full}, nlink=${st.nlink}).`
        );
      }
      if (st.isDirectory()) {
        stack.push(full);
      }
    }
  }
}

export function cleanupIsolatedPersistDir(persistDir) {
  if (!persistDir) return;
  const safePersistDir = assertIsolatedPersistDir(persistDir);
  if (!fs.existsSync(safePersistDir)) return;
  assertSafeRecursiveTreeForCleanup(safePersistDir);
  fs.rmSync(safePersistDir, { recursive: true, force: true });
}
