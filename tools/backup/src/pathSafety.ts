import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class PathSafetyError extends Error {
  readonly code: string;
  constructor(message: string, code = 'PATH_SAFETY_ERROR') {
    super(message);
    this.name = 'PathSafetyError';
    this.code = code;
  }
}

interface OwnedDirRecord {
  canonicalPath: string;
  dev: number;
  ino: number;
  createdAtMs: number;
}

const OWNED_OPERATION_DIRS = new Map<string, OwnedDirRecord>();

const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

export function lstatIfExists(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export function assertNoSymlinksAlongPath(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  const parsedRoot = path.parse(resolved).root;
  const relative = path.relative(parsedRoot, resolved);
  const segments = relative.split(path.sep).filter(Boolean);

  let current = parsedRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    const st = lstatIfExists(current);
    if (!st) {
      continue;
    }
    if (st.isSymbolicLink()) {
      throw new PathSafetyError(
        `Refusing symlink path component (including dangling symlinks): "${current}".`,
        'SYMLINK_REJECTED'
      );
    }
  }
}

export function readFileNoFollow(filePath: string, maxBytes?: number): Buffer {
  assertNoSymlinksAlongPath(filePath);
  const st = lstatIfExists(filePath);
  if (!st) {
    const err = new Error(`ENOENT: no such file "${filePath}"`) as NodeJS.ErrnoException;
    err.code = 'ENOENT';
    throw err;
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new PathSafetyError(`Refusing non-regular or symlinked file read: "${filePath}".`);
  }
  if (maxBytes !== undefined && st.size > maxBytes) {
    throw new PathSafetyError(
      `File "${filePath}" size (${st.size} B) exceeds limit (${maxBytes} B).`,
      'FILE_SIZE_LIMIT_EXCEEDED'
    );
  }
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
  try {
    const buf = Buffer.allocUnsafe(st.size);
    let offset = 0;
    while (offset < st.size) {
      const n = fs.readSync(fd, buf, offset, st.size - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    return offset === st.size ? buf : buf.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

export function writeFileExclusiveOrAtomic(filePath: string, data: Buffer | string, mode = 0o600): void {
  const resolved = path.resolve(filePath);
  assertNoSymlinksAlongPath(resolved);
  const existing = lstatIfExists(resolved);
  if (existing) {
    if (existing.isSymbolicLink()) {
      throw new PathSafetyError(`Refusing overwrite of symlink: "${resolved}".`, 'SYMLINK_REJECTED');
    }
    if (existing.nlink > 1) {
      throw new PathSafetyError(
        `Refusing overwrite of hard-linked file (nlink=${existing.nlink}): "${resolved}".`,
        'HARDLINK_REJECTED'
      );
    }
  }

  const tmp = `${resolved}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const fd = fs.openSync(
    tmp,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
    mode
  );
  try {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    let written = 0;
    while (written < buf.length) {
      written += fs.writeSync(fd, buf, written, buf.length - written);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, resolved);
  fs.chmodSync(resolved, mode);
}

export function resolveStrictlyInsideBase(baseDir: string, unsafeRelativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  assertNoSymlinksAlongPath(normalizedBase);

  const normalizedInput = unsafeRelativePath.replace(/\\/g, '/').trim();
  if (!normalizedInput || normalizedInput.startsWith('/') || normalizedInput.includes('\0')) {
    throw new PathSafetyError(`Unsafe relative path rejected: "${unsafeRelativePath}".`);
  }
  const parts = normalizedInput.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new PathSafetyError(`Path traversal or empty segment rejected: "${unsafeRelativePath}".`);
  }

  const candidate = path.resolve(normalizedBase, ...parts);
  if (!candidate.startsWith(`${normalizedBase}${path.sep}`)) {
    throw new PathSafetyError(`Resolved path escapes base directory: "${unsafeRelativePath}".`);
  }
  assertNoSymlinksAlongPath(candidate);
  return candidate;
}

export function createPrivateStagingDir(prefix = 'suvra-b09-stage-'): string {
  const tmpBase = path.resolve(os.tmpdir());
  assertNoSymlinksAlongPath(tmpBase);
  const stagingDir = fs.mkdtempSync(path.join(tmpBase, prefix));
  fs.chmodSync(stagingDir, 0o700);
  const st = fs.lstatSync(stagingDir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new PathSafetyError('Created staging directory failed non-symlink directory verification.');
  }
  if ((st.mode & 0o077) !== 0) {
    fs.chmodSync(stagingDir, 0o700);
  }
  const canonicalPath = fs.realpathSync(stagingDir);
  OWNED_OPERATION_DIRS.set(canonicalPath, {
    canonicalPath,
    dev: st.dev,
    ino: st.ino,
    createdAtMs: Date.now(),
  });
  return canonicalPath;
}

export function isOwnedOperationDir(dirPath: string): boolean {
  const resolved = path.resolve(dirPath);
  const st = lstatIfExists(resolved);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return false;
  }
  const canonical = fs.realpathSync(resolved);
  const rec = OWNED_OPERATION_DIRS.get(canonical);
  return Boolean(rec && rec.dev === st.dev && rec.ino === st.ino);
}

export function zeroAndRemoveDir(dirPath: string): void {
  if (!dirPath) {
    throw new PathSafetyError('Cleanup target path must be non-empty.', 'UNAUTHORIZED_CLEANUP_TARGET');
  }
  const resolved = path.resolve(dirPath);
  assertNoSymlinksAlongPath(resolved);

  const st = lstatIfExists(resolved);
  if (!st) {
    OWNED_OPERATION_DIRS.delete(resolved);
    return;
  }
  if (st.isSymbolicLink()) {
    throw new PathSafetyError(
      `Refusing symlink cleanup target: "${resolved}".`,
      'SYMLINK_REJECTED'
    );
  }
  if (!st.isDirectory()) {
    throw new PathSafetyError(
      `Cleanup target must be an operation-owned directory: "${resolved}".`,
      'UNAUTHORIZED_CLEANUP_TARGET'
    );
  }

  const canonical = fs.realpathSync(resolved);
  const owned = OWNED_OPERATION_DIRS.get(canonical);
  if (!owned || owned.dev !== st.dev || owned.ino !== st.ino) {
    throw new PathSafetyError(
      `Refusing cleanup of directory not created by the current operation: "${resolved}".`,
      'UNAUTHORIZED_CLEANUP_TARGET'
    );
  }

  function scrub(current: string) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const entryStat = fs.lstatSync(full);
      if (entryStat.isSymbolicLink()) {
        fs.unlinkSync(full);
      } else if (entryStat.isDirectory()) {
        scrub(full);
        fs.rmdirSync(full);
      } else if (entryStat.isFile()) {
        if (entryStat.nlink > 1) {
          throw new PathSafetyError(
            `Refusing overwrite/deletion of hard-linked file during cleanup (nlink=${entryStat.nlink}): "${full}".`,
            'HARDLINK_REJECTED'
          );
        }
        if (entryStat.size > 0 && entryStat.size <= 32 * 1024 * 1024) {
          const fd = fs.openSync(full, fs.constants.O_RDWR | O_NOFOLLOW_FLAG);
          try {
            const zeros = Buffer.alloc(Math.min(65_536, entryStat.size), 0);
            let remaining = entryStat.size;
            let offset = 0;
            while (remaining > 0) {
              const chunk = remaining >= zeros.length ? zeros : zeros.subarray(0, remaining);
              fs.writeSync(fd, chunk, 0, chunk.length, offset);
              offset += chunk.length;
              remaining -= chunk.length;
            }
          } finally {
            fs.closeSync(fd);
          }
        }
        fs.unlinkSync(full);
      }
    }
  }

  scrub(canonical);
  fs.rmSync(canonical, { recursive: true, force: true });
  OWNED_OPERATION_DIRS.delete(canonical);
}

export function assertSafeIsolatedRestoreTarget(
  targetDir: string,
  repoRoot: string = process.cwd(),
  options?: { allowExistingEmpty?: boolean; protectedPaths?: string[] }
): string {
  if (!targetDir || !targetDir.trim()) {
    throw new PathSafetyError('Restore target directory must be explicitly provided.');
  }
  const resolvedTarget = path.resolve(targetDir);
  const resolvedRepo = path.resolve(repoRoot);
  const resolvedHome = path.resolve(os.homedir());
  const parsedRoot = path.parse(resolvedTarget).root;

  if (resolvedTarget === parsedRoot || resolvedTarget === resolvedHome || resolvedTarget === resolvedRepo) {
    throw new PathSafetyError(`Refusing dangerous restore target root/home/repo directory: "${resolvedTarget}".`);
  }

  // Refuse ancestors of repo root
  if (resolvedRepo.startsWith(`${resolvedTarget}${path.sep}`)) {
    throw new PathSafetyError(`Refusing restore target that is an ancestor of repository root: "${resolvedTarget}".`);
  }

  // Block protected workspace folders (.wrangler, state, source, builds, tools, docs, scripts)
  const blockedSubdirs = [
    '.git',
    '.wrangler',
    'workers',
    'apps',
    'src',
    'public',
    'dist',
    'dist-admin',
    'tools',
    'docs',
    'scripts',
    'node_modules',
    'Suvra-Technologies-Brand-Assets',
  ];
  for (const sub of blockedSubdirs) {
    const blockedPath = path.join(resolvedRepo, sub);
    if (resolvedTarget === blockedPath || resolvedTarget.startsWith(`${blockedPath}${path.sep}`)) {
      throw new PathSafetyError(
        `Refusing protected workspace restore target inside "${sub}": "${resolvedTarget}".`
      );
    }
  }

  for (const extra of options?.protectedPaths ?? []) {
    if (!extra) continue;
    const resolvedExtra = path.resolve(extra);
    if (
      resolvedTarget === resolvedExtra ||
      resolvedTarget.startsWith(`${resolvedExtra}${path.sep}`) ||
      resolvedExtra.startsWith(`${resolvedTarget}${path.sep}`)
    ) {
      throw new PathSafetyError(
        `Refusing protected backup vault/state/keystore path as restore target: "${resolvedTarget}".`
      );
    }
  }

  // Explicitly catch any path containing .wrangler anywhere
  const segments = resolvedTarget.split(path.sep);
  if (segments.includes('.wrangler')) {
    throw new PathSafetyError(`Refusing .wrangler persistence path as restore target: "${resolvedTarget}".`);
  }

  assertNoSymlinksAlongPath(resolvedTarget);

  const st = lstatIfExists(resolvedTarget);
  if (st) {
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new PathSafetyError(`Restore target must be a real non-symlink directory: "${resolvedTarget}".`);
    }
    const entries = fs.readdirSync(resolvedTarget);
    if (entries.length > 0) {
      throw new PathSafetyError(
        `Restore target directory must be empty to prevent overwriting existing data: "${resolvedTarget}".`
      );
    }
  }

  return resolvedTarget;
}

export function createIsolatedRestoreTargetDir(
  targetDir: string,
  repoRoot: string = process.cwd(),
  options?: { protectedPaths?: string[] }
): string {
  const safeTarget = assertSafeIsolatedRestoreTarget(targetDir, repoRoot, options);
  const existing = lstatIfExists(safeTarget);
  if (!existing) {
    fs.mkdirSync(path.dirname(safeTarget), { recursive: true, mode: 0o700 });
    assertNoSymlinksAlongPath(path.dirname(safeTarget));
    fs.mkdirSync(safeTarget, { recursive: false, mode: 0o700 });
  } else {
    fs.chmodSync(safeTarget, 0o700);
  }
  const st = fs.lstatSync(safeTarget);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new PathSafetyError(`Restore target failed post-creation directory check: "${safeTarget}".`);
  }
  return fs.realpathSync(safeTarget);
}
