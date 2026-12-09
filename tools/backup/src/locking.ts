import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertNoSymlinksAlongPath,
  lstatIfExists,
  readFileNoFollow,
  writeFileExclusiveOrAtomic,
} from './pathSafety';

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
  lastRenewedAt: string;
  expiresAt: string;
}

export interface AcquiredLock {
  lockFilePath: string;
  record: LockRecord;
  recoveredStaleLock: boolean;
  previousStaleLock?: LockRecord;
  renew: (extendTtlMs?: number) => LockRecord;
  verifyOwnership: () => void;
  release: () => void;
}

const DEFAULT_LOCK_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MALFORMED_GRACE_MS = 5_000;
const O_NOFOLLOW_FLAG =
  typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parseLockRecordSafe(raw: string): LockRecord | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LockRecord>;
    if (
      typeof parsed.lockId !== 'string' ||
      !parsed.lockId ||
      typeof parsed.runId !== 'string' ||
      typeof parsed.operation !== 'string' ||
      typeof parsed.pid !== 'number' ||
      !Number.isInteger(parsed.pid) ||
      typeof parsed.hostname !== 'string' ||
      typeof parsed.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(parsed.expiresAt))
    ) {
      return null;
    }
    return {
      lockId: parsed.lockId,
      runId: parsed.runId,
      operation: parsed.operation,
      pid: parsed.pid,
      hostname: parsed.hostname,
      acquiredAt: parsed.acquiredAt ?? parsed.expiresAt,
      lastRenewedAt: parsed.lastRenewedAt ?? parsed.acquiredAt ?? parsed.expiresAt,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function tryAcquireRecoveryCoordinator(
  recoveryLockPath: string,
  ownerId: string,
  graceMs: number
): boolean {
  try {
    const fd = fs.openSync(
      recoveryLockPath,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
      0o600
    );
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ ownerId, pid: process.pid, createdAtMs: Date.now() }),
        'utf8'
      );
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw err;
    }
    const st = lstatIfExists(recoveryLockPath);
    if (st && !st.isSymbolicLink() && Date.now() - st.mtimeMs > graceMs) {
      // Old crashed recovery coordinator; try removing once cleanly
      try {
        const raw = readFileNoFollow(recoveryLockPath, 4096).toString('utf8');
        const rec = JSON.parse(raw) as { pid?: number };
        if (typeof rec.pid === 'number' && !isProcessAlive(rec.pid)) {
          fs.unlinkSync(recoveryLockPath);
        }
      } catch {
        // Another cleaner owns it
      }
    }
    return false;
  }
}

export function acquireExclusiveLock(params: {
  stateDir: string;
  runId: string;
  operation: string;
  ttlMs?: number;
  malformedGraceMs?: number;
  enableAutoRenew?: boolean;
}): AcquiredLock {
  const stateDir = path.resolve(params.stateDir);
  assertNoSymlinksAlongPath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });

  const lockFilePath = path.join(stateDir, 'backup.lock');
  const recoveryLockPath = path.join(stateDir, 'backup.lock.recovery');
  assertNoSymlinksAlongPath(lockFilePath);

  const ttlMs = Math.max(20, params.ttlMs ?? DEFAULT_LOCK_TTL_MS);
  const malformedGraceMs = params.malformedGraceMs ?? DEFAULT_MALFORMED_GRACE_MS;
  const nowMs = Date.now();
  const record: LockRecord = {
    lockId: crypto.randomUUID(),
    runId: params.runId,
    operation: params.operation,
    pid: process.pid,
    hostname: os.hostname(),
    acquiredAt: new Date(nowMs).toISOString(),
    lastRenewedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };

  let recoveredStaleLock = false;
  let previousStaleLock: LockRecord | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(
        lockFilePath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | O_NOFOLLOW_FLAG,
        0o600
      );
      try {
        fs.writeFileSync(fd, JSON.stringify(record, null, 2), 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }

      let released = false;
      let renewTimer: NodeJS.Timeout | undefined;

      const verifyOwnership = (): void => {
        if (released) {
          throw new BackupLockError('LOCK_RELEASED', 'Lock has already been released.');
        }
        assertNoSymlinksAlongPath(lockFilePath);
        let raw: string;
        try {
          raw = readFileNoFollow(lockFilePath, 65_536).toString('utf8');
        } catch (err) {
          throw new BackupLockError(
            'LOCK_OWNERSHIP_LOST',
            `Exclusive lock file missing or unreadable during ownership verification: ${(err as Error).message}`
          );
        }
        const current = parseLockRecordSafe(raw);
        if (!current || current.lockId !== record.lockId) {
          throw new BackupLockError(
            'LOCK_OWNERSHIP_LOST',
            `Exclusive lock superseded by another runner (expected lockId=${record.lockId}).`
          );
        }
      };

      const renew = (extendTtlMs?: number): LockRecord => {
        verifyOwnership();
        const nextMs = Date.now();
        const effectiveTtl = Math.max(20, extendTtlMs ?? ttlMs);
        record.lastRenewedAt = new Date(nextMs).toISOString();
        record.expiresAt = new Date(nextMs + effectiveTtl).toISOString();
        writeFileExclusiveOrAtomic(lockFilePath, JSON.stringify(record, null, 2), 0o600);
        return { ...record };
      };

      if (params.enableAutoRenew !== false && ttlMs >= 60) {
        const intervalMs = Math.max(20, Math.floor(ttlMs / 3));
        renewTimer = setInterval(() => {
          if (released) return;
          try {
            renew(ttlMs);
          } catch {
            // If ownership is lost, next verifyOwnership() fails closed
          }
        }, intervalMs);
        renewTimer.unref();
      }

      return {
        lockFilePath,
        record,
        recoveredStaleLock,
        ...(previousStaleLock ? { previousStaleLock } : {}),
        renew,
        verifyOwnership,
        release() {
          if (released) return;
          released = true;
          if (renewTimer) {
            clearInterval(renewTimer);
            renewTimer = undefined;
          }
          try {
            const st = lstatIfExists(lockFilePath);
            if (st && !st.isSymbolicLink() && st.isFile()) {
              const currentRaw = readFileNoFollow(lockFilePath, 65_536).toString('utf8');
              const parsed = parseLockRecordSafe(currentRaw);
              if (parsed?.lockId === record.lockId) {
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

      const lockStat = lstatIfExists(lockFilePath);
      if (lockStat?.isSymbolicLink()) {
        throw new BackupLockError('LOCK_SYMLINK_REJECTED', 'Refusing symlinked backup.lock file.');
      }

      let raw = '';
      try {
        raw = readFileNoFollow(lockFilePath, 65_536).toString('utf8');
      } catch {
        raw = '';
      }

      const existing = parseLockRecordSafe(raw);
      if (!existing) {
        const ageMs = lockStat ? Math.max(0, Date.now() - lockStat.mtimeMs) : 0;
        if (ageMs < malformedGraceMs) {
          throw new BackupLockError(
            'LOCK_HELD',
            'Lock file is empty or mid-initialization within grace window; refusing unsafe override.'
          );
        }
      }

      if (existing) {
        const isExpired = Date.now() > Date.parse(existing.expiresAt);
        const sameHost = existing.hostname === os.hostname();
        const pidAlive = sameHost ? isProcessAlive(existing.pid) : false;

        if (sameHost && pidAlive) {
          throw new BackupLockError(
            'LOCK_HELD',
            `Exclusive backup lock held by active live local process (run="${existing.runId}", op=${existing.operation}, pid=${existing.pid}).`
          );
        }
        if (!isExpired) {
          throw new BackupLockError(
            'LOCK_HELD',
            `Exclusive backup lock already held by run "${existing.runId}" (${existing.operation}, pid=${existing.pid}, expiresAt=${existing.expiresAt}).`
          );
        }
      }

      // Guard stale-lock recovery with an exclusive atomic recovery coordinator so two cleaners cannot race and delete a freshly acquired lock
      const coordAcquired = tryAcquireRecoveryCoordinator(
        recoveryLockPath,
        record.lockId,
        malformedGraceMs
      );
      if (!coordAcquired) {
        throw new BackupLockError(
          'LOCK_CONTENTION',
          'Another process is concurrently recovering stale backup lock; refusing race.'
        );
      }

      try {
        const recheckStat = lstatIfExists(lockFilePath);
        if (recheckStat && !recheckStat.isSymbolicLink()) {
          let recheckRaw = '';
          try {
            recheckRaw = readFileNoFollow(lockFilePath, 65_536).toString('utf8');
          } catch {
            recheckRaw = '';
          }
          const recheckExisting = parseLockRecordSafe(recheckRaw);
          if (recheckExisting) {
            const recheckSameHost = recheckExisting.hostname === os.hostname();
            const recheckAlive = recheckSameHost ? isProcessAlive(recheckExisting.pid) : false;
            const recheckExpired = Date.now() > Date.parse(recheckExisting.expiresAt);
            if ((recheckSameHost && recheckAlive) || !recheckExpired) {
              throw new BackupLockError(
                'LOCK_HELD',
                `Lock refreshed before stale recovery (run="${recheckExisting.runId}").`
              );
            }
            if (existing && recheckExisting.lockId !== existing.lockId) {
              throw new BackupLockError(
                'LOCK_CONTENTION',
                'Stale lock was already rotated before recovery completed.'
              );
            }
          }
          recoveredStaleLock = true;
          previousStaleLock = recheckExisting ?? existing ?? undefined;
          fs.unlinkSync(lockFilePath);
        }
      } finally {
        try {
          fs.unlinkSync(recoveryLockPath);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }

  throw new BackupLockError(
    'LOCK_CONTENTION',
    'Failed to acquire exclusive backup lock after stale recovery.'
  );
}
