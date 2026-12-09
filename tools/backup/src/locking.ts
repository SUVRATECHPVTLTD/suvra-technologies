import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertNoSymlinksAlongPath } from './pathSafety';

export class BackupLockError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupLockError';
    this.code = code;
  }
}

export interface LockRecord {
  lockId: string;
  runId: string;
  operation: string;
  pid: number;
  hostname: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface AcquiredLock {
  lockFilePath: string;
  record: LockRecord;
  recoveredStaleLock: boolean;
  previousStaleLock?: LockRecord;
  release: () => void;
}

const DEFAULT_LOCK_TTL_MS = 15 * 60 * 1000;

export function acquireExclusiveLock(params: {
  stateDir: string;
  runId: string;
  operation: string;
  ttlMs?: number;
}): AcquiredLock {
  const stateDir = path.resolve(params.stateDir);
  assertNoSymlinksAlongPath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });

  const lockFilePath = path.join(stateDir, 'backup.lock');
  assertNoSymlinksAlongPath(lockFilePath);

  const ttlMs = params.ttlMs ?? DEFAULT_LOCK_TTL_MS;
  const nowMs = Date.now();
  const record: LockRecord = {
    lockId: crypto.randomUUID(),
    runId: params.runId,
    operation: params.operation,
    pid: process.pid,
    hostname: os.hostname(),
    acquiredAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };

  let recoveredStaleLock = false;
  let previousStaleLock: LockRecord | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(
        lockFilePath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600
      );
      try {
        fs.writeFileSync(fd, JSON.stringify(record, null, 2), 'utf8');
      } finally {
        fs.closeSync(fd);
      }

      let released = false;
      return {
        lockFilePath,
        record,
        recoveredStaleLock,
        ...(previousStaleLock ? { previousStaleLock } : {}),
        release() {
          if (released) return;
          released = true;
          try {
            if (fs.existsSync(lockFilePath)) {
              const currentRaw = fs.readFileSync(lockFilePath, 'utf8');
              const parsed = JSON.parse(currentRaw) as Partial<LockRecord>;
              if (parsed.lockId === record.lockId) {
                fs.unlinkSync(lockFilePath);
              }
            }
          } catch {
            // Do not mask primary errors during cleanup
          }
        },
      };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code !== 'EEXIST') {
        throw err;
      }

      let existing: LockRecord | undefined;
      try {
        const raw = fs.readFileSync(lockFilePath, 'utf8');
        existing = JSON.parse(raw) as LockRecord;
      } catch {
        existing = undefined;
      }

      const isExpired = existing?.expiresAt
        ? Date.now() > Date.parse(existing.expiresAt)
        : true;

      if (!isExpired && existing) {
        throw new BackupLockError(
          'LOCK_HELD',
          `Exclusive backup lock already held by run "${existing.runId}" (${existing.operation}, pid=${existing.pid}, expiresAt=${existing.expiresAt}).`
        );
      }

      // Stale lock recovery
      recoveredStaleLock = true;
      previousStaleLock = existing;
      try {
        fs.unlinkSync(lockFilePath);
      } catch {
        // Race with another cleaner; next iteration handles atomically
      }
    }
  }

  throw new BackupLockError('LOCK_CONTENTION', 'Failed to acquire exclusive backup lock after stale recovery.');
}
