import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  PathSafetyError,
  readFileNoFollow,
  resolveStrictlyInsideBase,
  writeFileExclusiveOrAtomic,
} from './pathSafety';

export interface StoredObjectStat {
  key: string;
  byteSize: number;
  sha256?: string;
}

export interface BackupStorageDestination {
  readonly provider: 'local' | 'oci';
  readonly vaultLabel: string;
  putObject: (key: string, data: Buffer) => Promise<{ requestsUsed: number; byteSize: number }>;
  getObject: (key: string) => Promise<{ data: Buffer; requestsUsed: number }>;
  putObjectFromFile?: (
    key: string,
    filePath: string,
    signal?: AbortSignal
  ) => Promise<{ requestsUsed: number; byteSize: number }>;
  getObjectToFile?: (
    key: string,
    outPath: string,
    options?: { maxBytes?: number; signal?: AbortSignal }
  ) => Promise<{ byteSize: number; requestsUsed: number; sha256: string }>;
  headObject: (key: string) => Promise<{ exists: boolean; byteSize: number; requestsUsed: number }>;
  deleteObject: (key: string) => Promise<{ deleted: boolean; requestsUsed: number }>;
  listObjects: (prefix?: string) => Promise<{ keys: StoredObjectStat[]; requestsUsed: number }>;
  getTotalUsageBytes: () => Promise<{ totalBytes: number; requestsUsed: number }>;
}

const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

export function createLocalVaultDestination(vaultDir: string): BackupStorageDestination {
  const root = path.resolve(vaultDir);
  assertNoSymlinksAlongPath(root);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });

  function resolveKey(key: string): string {
    return resolveStrictlyInsideBase(root, key);
  }

  return {
    provider: 'local',
    vaultLabel: root,

    async putObject(key, data) {
      const target = resolveKey(key);
      const parent = path.dirname(target);
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
      assertNoSymlinksAlongPath(parent);
      writeFileExclusiveOrAtomic(target, data, 0o600);
      return { requestsUsed: 1, byteSize: data.length };
    },

    async putObjectFromFile(key, filePath, signal) {
      if (signal?.aborted) {
        throw new PathSafetyError('Local vault write aborted.', 'ABORTED');
      }
      assertNoSymlinksAlongPath(filePath);
      const srcStat = lstatIfExists(filePath);
      if (!srcStat || srcStat.isSymbolicLink() || !srcStat.isFile()) {
        throw new PathSafetyError(`Invalid regular file for vault upload: "${filePath}".`);
      }

      const target = resolveKey(key);
      const parent = path.dirname(target);
      fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
      assertNoSymlinksAlongPath(parent);

      const existing = lstatIfExists(target);
      if (existing) {
        if (existing.isSymbolicLink()) {
          throw new PathSafetyError(`Refusing overwrite of symlink: "${target}".`, 'SYMLINK_REJECTED');
        }
        if (existing.nlink > 1) {
          throw new PathSafetyError(`Refusing overwrite of hard-linked file: "${target}".`, 'HARDLINK_REJECTED');
        }
      }

      const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const inFd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
      const outFd = fs.openSync(
        tmp,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
        0o600
      );
      let byteSize = 0;
      try {
        const buf = Buffer.allocUnsafe(65_536);
        while (true) {
          if (signal?.aborted) {
            throw new PathSafetyError('Local vault file write aborted.', 'ABORTED');
          }
          const n = fs.readSync(inFd, buf, 0, buf.length, null);
          if (n === 0) break;
          byteSize += n;
          let off = 0;
          while (off < n) {
            off += fs.writeSync(outFd, buf, off, n - off);
          }
        }
        fs.fsyncSync(outFd);
      } catch (err) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          // Ignore cleanup
        }
        throw err;
      } finally {
        fs.closeSync(inFd);
        fs.closeSync(outFd);
      }
      fs.renameSync(tmp, target);
      fs.chmodSync(target, 0o600);
      return { requestsUsed: 1, byteSize };
    },

    async getObject(key) {
      const target = resolveKey(key);
      const data = readFileNoFollow(target);
      return { data, requestsUsed: 1 };
    },

    async getObjectToFile(key, outPath, options) {
      if (options?.signal?.aborted) {
        throw new PathSafetyError('Local vault download aborted.', 'ABORTED');
      }
      const target = resolveKey(key);
      assertNoSymlinksAlongPath(target);
      assertNoSymlinksAlongPath(outPath);

      const srcStat = lstatIfExists(target);
      if (!srcStat || srcStat.isSymbolicLink() || !srcStat.isFile()) {
        throw new PathSafetyError(`Missing or non-regular vault object: "${target}".`);
      }
      if (options?.maxBytes !== undefined && srcStat.size > options.maxBytes) {
        throw new PathSafetyError(
          `Vault object (${srcStat.size} B) exceeds limit (${options.maxBytes} B).`,
          'FILE_SIZE_LIMIT_EXCEEDED'
        );
      }
      const outStat = lstatIfExists(outPath);
      if (outStat?.isSymbolicLink() || (outStat && outStat.nlink > 1)) {
        throw new PathSafetyError(`Refusing unsafe output path: "${outPath}".`);
      }

      const inFd = fs.openSync(target, fs.constants.O_RDONLY | O_NOFOLLOW_FLAG);
      const outFd = fs.openSync(
        outPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
        0o600
      );
      const hash = crypto.createHash('sha256');
      let byteSize = 0;
      try {
        const buf = Buffer.allocUnsafe(65_536);
        while (true) {
          if (options?.signal?.aborted) {
            throw new PathSafetyError('Local vault download aborted.', 'ABORTED');
          }
          const n = fs.readSync(inFd, buf, 0, buf.length, null);
          if (n === 0) break;
          byteSize += n;
          if (options?.maxBytes !== undefined && byteSize > options.maxBytes) {
            throw new PathSafetyError('Vault object exceeded maxBytes while streaming.', 'FILE_SIZE_LIMIT_EXCEEDED');
          }
          const slice = buf.subarray(0, n);
          hash.update(slice);
          let off = 0;
          while (off < n) {
            off += fs.writeSync(outFd, slice, off, n - off);
          }
        }
        fs.fsyncSync(outFd);
      } catch (err) {
        try {
          fs.unlinkSync(outPath);
        } catch {
          // Ignore cleanup
        }
        throw err;
      } finally {
        fs.closeSync(inFd);
        fs.closeSync(outFd);
      }

      return {
        byteSize,
        requestsUsed: 1,
        sha256: hash.digest('hex'),
      };
    },

    async headObject(key) {
      const target = resolveKey(key);
      assertNoSymlinksAlongPath(target);
      const st = lstatIfExists(target);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        return { exists: false, byteSize: 0, requestsUsed: 1 };
      }
      return { exists: true, byteSize: st.size, requestsUsed: 1 };
    },

    async deleteObject(key) {
      const target = resolveKey(key);
      assertNoSymlinksAlongPath(target);
      const st = lstatIfExists(target);
      if (!st) {
        return { deleted: false, requestsUsed: 1 };
      }
      if (st.isSymbolicLink()) {
        throw new PathSafetyError(`Refusing deletion of symlink: "${target}".`, 'SYMLINK_REJECTED');
      }
      if (st.nlink > 1) {
        throw new PathSafetyError(`Refusing deletion of hard-linked file: "${target}".`, 'HARDLINK_REJECTED');
      }
      fs.unlinkSync(target);
      return { deleted: true, requestsUsed: 1 };
    },

    async listObjects(prefix = '') {
      const results: StoredObjectStat[] = [];
      function walk(dir: string) {
        if (!lstatIfExists(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          assertNoSymlinksAlongPath(full);
          const st = fs.lstatSync(full);
          if (st.isSymbolicLink()) {
            throw new PathSafetyError(`Refusing symlink in vault directory: "${full}".`, 'SYMLINK_REJECTED');
          }
          if (st.isDirectory()) {
            walk(full);
          } else if (st.isFile() && !entry.name.includes('.tmp-')) {
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (!prefix || rel.startsWith(prefix)) {
              results.push({
                key: rel,
                byteSize: st.size,
              });
            }
          }
        }
      }
      walk(root);
      results.sort((a, b) => a.key.localeCompare(b.key));
      return { keys: results, requestsUsed: 1 };
    },

    async getTotalUsageBytes() {
      let total = 0;
      function sumDir(dir: string) {
        if (!lstatIfExists(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          assertNoSymlinksAlongPath(full);
          const st = fs.lstatSync(full);
          if (st.isSymbolicLink()) {
            throw new PathSafetyError(`Refusing symlink in vault directory: "${full}".`, 'SYMLINK_REJECTED');
          }
          if (st.isDirectory()) {
            sumDir(full);
          } else if (st.isFile() && !entry.name.includes('.tmp-')) {
            total += st.size;
          }
        }
      }
      sumDir(root);
      return { totalBytes: total, requestsUsed: 1 };
    },
  };
}
