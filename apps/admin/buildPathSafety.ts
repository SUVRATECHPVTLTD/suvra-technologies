import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
] as const;

const FORBIDDEN_PATH_TOKENS = [
  '.wrangler',
  '.backup-state',
  '.suvra-backup-vault',
  '.keystore',
  'keystore.json',
  '.sqlite',
  '.db',
] as const;

function isInsideOrEqual(candidate: string, base: string): boolean {
  return candidate === base || candidate.startsWith(`${base}${path.sep}`);
}

export function resolveCanonicalTargetPath(rawTarget: string): string {
  if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw new Error('SECURITY BUILD ERROR: Output directory path cannot be empty.');
  }
  if (rawTarget.includes('\0') || /[\r\n]/.test(rawTarget)) {
    throw new Error('SECURITY BUILD ERROR: Output directory contains control characters.');
  }

  const abs = path.resolve(rawTarget);
  const parsed = path.parse(abs);
  const parts = abs.slice(parsed.root.length).split(path.sep).filter(Boolean);

  let probe = parsed.root;
  let lastExisting = parsed.root;
  const remaining: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    probe = path.join(probe, parts[i]!);
    let lst: fs.Stats | null = null;
    try {
      lst = fs.lstatSync(probe);
    } catch {
      lst = null;
    }

    if (lst) {
      if (lst.isSymbolicLink()) {
        // Allow standard macOS /tmp or /var OS symlinks only at top-level system mountpoints
        const isOsTopSymlink = probe === '/tmp' || probe === '/var' || probe === '/etc';
        if (!isOsTopSymlink) {
          throw new Error(
            `SECURITY BUILD ERROR: Symbolic link detected along output path (${probe}).`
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

export interface ValidateAdminOutDirParams {
  configuredOutDirRaw: string;
  adminRoot: string;
  isE2eMode: boolean;
}

export function validateAdminBuildOutDir(params: ValidateAdminOutDirParams): string {
  const canonicalRepoRoot = fs.realpathSync(path.resolve(params.adminRoot, '../..'));
  const canonicalProdAdminDir = path.join(canonicalRepoRoot, 'dist-admin');
  const rawCandidate = params.configuredOutDirRaw.trim()
    ? path.resolve(params.adminRoot, params.configuredOutDirRaw.trim())
    : canonicalProdAdminDir;

  const canonicalOutDir = resolveCanonicalTargetPath(rawCandidate);
  const parsedRoot = path.parse(canonicalOutDir).root;

  if (canonicalOutDir === parsedRoot) {
    throw new Error('SECURITY BUILD ERROR: Build output directory cannot be filesystem root.');
  }

  if (canonicalOutDir === canonicalRepoRoot) {
    throw new Error(
      `SECURITY BUILD ERROR: Build output directory (${canonicalOutDir}) must not target repository root.`
    );
  }

  if (canonicalRepoRoot.startsWith(`${canonicalOutDir}${path.sep}`)) {
    throw new Error(
      `SECURITY BUILD ERROR: Build output directory (${canonicalOutDir}) must not target a repository ancestor.`
    );
  }

  const normalizedLower = canonicalOutDir.toLowerCase();
  for (const token of FORBIDDEN_PATH_TOKENS) {
    if (normalizedLower.includes(token)) {
      throw new Error(
        `SECURITY BUILD ERROR: Build output directory (${canonicalOutDir}) targets protected credential, backup, or database path (${token}).`
      );
    }
  }

  for (const subdir of PROTECTED_REPO_SUBDIRS) {
    const protectedAbs = path.join(canonicalRepoRoot, subdir);
    if (isInsideOrEqual(canonicalOutDir, protectedAbs)) {
      throw new Error(
        `SECURITY BUILD ERROR: Build output directory (${canonicalOutDir}) must not target protected directory "${subdir}/".`
      );
    }
  }

  if (!params.isE2eMode) {
    if (canonicalOutDir !== canonicalProdAdminDir) {
      throw new Error(
        `SECURITY BUILD ERROR: Production Admin build output must target dist-admin/ (${canonicalProdAdminDir}), got ${canonicalOutDir}.`
      );
    }
    return canonicalOutDir;
  }

  // Isolated E2E mode checks
  if (isInsideOrEqual(canonicalOutDir, canonicalProdAdminDir)) {
    throw new Error(
      `SECURITY BUILD ERROR: E2E build output directory (${canonicalOutDir}) must not target production dist/ or dist-admin/.`
    );
  }

  const canonicalTmpRoot = fs.realpathSync(os.tmpdir());
  const isInsideTmp =
    canonicalOutDir !== canonicalTmpRoot &&
    canonicalOutDir.startsWith(`${canonicalTmpRoot}${path.sep}`);
  const isApprovedRepoE2eDir =
    canonicalOutDir.startsWith(`${canonicalRepoRoot}${path.sep}dist-admin-e2e`) ||
    canonicalOutDir.startsWith(`${canonicalRepoRoot}${path.sep}.tmp-`);

  if (!isInsideTmp && !isApprovedRepoE2eDir) {
    throw new Error(
      `SECURITY BUILD ERROR: E2E build output directory (${canonicalOutDir}) must live in an approved temporary directory or repo dist-admin-e2e* path.`
    );
  }

  return canonicalOutDir;
}
