import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class PathSafetyError extends Error {
  readonly code = 'PATH_SAFETY_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'PathSafetyError';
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
    if (!fs.existsSync(current)) {
      continue;
    }
    const st = fs.lstatSync(current);
    if (st.isSymbolicLink()) {
      throw new PathSafetyError(`Refusing symlink path component: "${current}".`);
    }
  }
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
  return stagingDir;
}

export function zeroAndRemoveDir(dirPath: string): void {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return;
  }
  const st = fs.lstatSync(dirPath);
  if (st.isSymbolicLink()) {
    fs.unlinkSync(dirPath);
    return;
  }
  if (!st.isDirectory()) {
    fs.rmSync(dirPath, { force: true });
    return;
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
        if (entryStat.size > 0 && entryStat.size <= 32 * 1024 * 1024) {
          const fd = fs.openSync(full, 'r+');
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

  scrub(dirPath);
  fs.rmSync(dirPath, { recursive: true, force: true });
}

export function assertSafeIsolatedRestoreTarget(
  targetDir: string,
  repoRoot: string = process.cwd(),
  options?: { allowExistingEmpty?: boolean }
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

  // Explicitly catch any path containing .wrangler/state anywhere
  const segments = resolvedTarget.split(path.sep);
  if (segments.includes('.wrangler')) {
    throw new PathSafetyError(`Refusing .wrangler persistence path as restore target: "${resolvedTarget}".`);
  }

  assertNoSymlinksAlongPath(resolvedTarget);

  if (fs.existsSync(resolvedTarget)) {
    const st = fs.lstatSync(resolvedTarget);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new PathSafetyError(`Restore target must be a real non-symlink directory: "${resolvedTarget}".`);
    }
    const entries = fs.readdirSync(resolvedTarget);
    if (entries.length > 0 && !options?.allowExistingEmpty) {
      throw new PathSafetyError(
        `Restore target directory must be empty to prevent overwriting existing data: "${resolvedTarget}".`
      );
    }
    if (entries.length > 0 && options?.allowExistingEmpty) {
      throw new PathSafetyError(
        `Restore target directory is non-empty: "${resolvedTarget}".`
      );
    }
  }

  return resolvedTarget;
}
