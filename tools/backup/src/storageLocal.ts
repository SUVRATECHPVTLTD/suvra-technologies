import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex } from './crypto';
import { assertNoSymlinksAlongPath, resolveStrictlyInsideBase } from './pathSafety';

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
  headObject: (key: string) => Promise<{ exists: boolean; byteSize: number; requestsUsed: number }>;
  deleteObject: (key: string) => Promise<{ deleted: boolean; requestsUsed: number }>;
  listObjects: (prefix?: string) => Promise<{ keys: StoredObjectStat[]; requestsUsed: number }>;
  getTotalUsageBytes: () => Promise<{ totalBytes: number; requestsUsed: number }>;
}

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

      const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const fd = fs.openSync(tmp, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
      try {
        fs.writeFileSync(fd, data);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, target);
      return { requestsUsed: 1, byteSize: data.length };
    },

    async getObject(key) {
      const target = resolveKey(key);
      assertNoSymlinksAlongPath(target);
      const data = fs.readFileSync(target);
      return { data, requestsUsed: 1 };
    },

    async headObject(key) {
      const target = resolveKey(key);
      if (!fs.existsSync(target)) {
        return { exists: false, byteSize: 0, requestsUsed: 1 };
      }
      assertNoSymlinksAlongPath(target);
      const st = fs.lstatSync(target);
      if (!st.isFile()) {
        return { exists: false, byteSize: 0, requestsUsed: 1 };
      }
      return { exists: true, byteSize: st.size, requestsUsed: 1 };
    },

    async deleteObject(key) {
      const target = resolveKey(key);
      if (!fs.existsSync(target)) {
        return { deleted: false, requestsUsed: 1 };
      }
      assertNoSymlinksAlongPath(target);
      fs.unlinkSync(target);
      return { deleted: true, requestsUsed: 1 };
    },

    async listObjects(prefix = '') {
      const results: StoredObjectStat[] = [];
      function walk(dir: string) {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          assertNoSymlinksAlongPath(full);
          if (entry.isDirectory()) {
            walk(full);
          } else if (entry.isFile() && !entry.name.includes('.tmp-')) {
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (!prefix || rel.startsWith(prefix)) {
              const buf = fs.readFileSync(full);
              results.push({
                key: rel,
                byteSize: buf.length,
                sha256: sha256Hex(buf),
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
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          assertNoSymlinksAlongPath(full);
          if (entry.isDirectory()) {
            sumDir(full);
          } else if (entry.isFile() && !entry.name.includes('.tmp-')) {
            total += fs.statSync(full).size;
          }
        }
      }
      sumDir(root);
      return { totalBytes: total, requestsUsed: 1 };
    },
  };
}
