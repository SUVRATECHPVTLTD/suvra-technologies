import { and, eq, lte, sql } from 'drizzle-orm';
import {
  DEFAULT_IDEMPOTENCY_TTL_MS,
  type CachedIdempotentResponse,
  type IdempotencyAdapter,
  type IdempotencyBeginOutcome,
} from '../../lib/security/idempotency';
import type { SuvraDatabase } from '../client';
import { idempotencyKeys } from '../schema';

function deriveScopeParts(
  scopedKey: string,
  metadata?: { operation?: string; scopeHash?: string; idempotencyKey?: string }
): { operation: string; scopeHash: string; idempotencyKey: string } {
  if (metadata?.operation && metadata?.scopeHash && metadata?.idempotencyKey) {
    return {
      operation: metadata.operation.slice(0, 120),
      scopeHash: metadata.scopeHash.slice(0, 128),
      idempotencyKey: metadata.idempotencyKey.slice(0, 64),
    };
  }

  const parts = scopedKey.split(':');
  const operation =
    metadata?.operation ??
    (parts.length >= 2 ? `${parts[0]}:${parts[1]}` : 'UNKNOWN:route').slice(0, 120);
  const idempotencyKey = (
    metadata?.idempotencyKey ?? (parts.at(-1) || scopedKey)
  ).slice(0, 64);
  const scopeHash = (
    metadata?.scopeHash ??
    (parts.length > 3 ? parts.slice(2, -1).join(':') : 'scope:default')
  ).slice(0, 128);

  return {
    operation: operation.length >= 3 ? operation : 'op:default',
    scopeHash: scopeHash.length >= 6 ? scopeHash : 'scope:default',
    idempotencyKey: idempotencyKey.length >= 8 ? idempotencyKey : idempotencyKey.padEnd(8, '0'),
  };
}

export class D1IdempotencyAdapter implements IdempotencyAdapter {
  private readonly db: SuvraDatabase;

  constructor(db: SuvraDatabase) {
    this.db = db;
  }

  async begin(
    scopedKey: string,
    fingerprint: string,
    ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
    nowMs = Date.now(),
    metadata?: { operation?: string; scopeHash?: string; idempotencyKey?: string }
  ): Promise<IdempotencyBeginOutcome> {
    const reservationId = crypto.randomUUID();
    const reservationToken = crypto.randomUUID();
    const reservedAtIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + Math.max(1_000, ttlMs)).toISOString();
    const parts = deriveScopeParts(scopedKey, metadata);

    const [, selectedRows] = await this.db.batch([
      this.db
        .insert(idempotencyKeys)
        .values({
          id: reservationId,
          scopedKey,
          idempotencyKey: parts.idempotencyKey,
          operation: parts.operation,
          scopeHash: parts.scopeHash,
          requestFingerprint: fingerprint,
          status: 'in_progress',
          reservationToken,
          responseStatus: null,
          responseContentType: null,
          responseRef: null,
          responseBodyJson: null,
          reservedAt: reservedAtIso,
          completedAt: null,
          expiresAt: expiresAtIso,
        })
        .onConflictDoUpdate({
          target: idempotencyKeys.scopedKey,
          set: {
            id: reservationId,
            idempotencyKey: parts.idempotencyKey,
            operation: parts.operation,
            scopeHash: parts.scopeHash,
            requestFingerprint: fingerprint,
            status: 'in_progress',
            reservationToken,
            responseStatus: null,
            responseContentType: null,
            responseRef: null,
            responseBodyJson: null,
            reservedAt: reservedAtIso,
            completedAt: null,
            expiresAt: expiresAtIso,
          },
          setWhere: sql`(${idempotencyKeys.expiresAt} <= ${reservedAtIso} OR ${idempotencyKeys.status} = 'failed')`,
        }),
      this.db
        .select({
          id: idempotencyKeys.id,
          requestFingerprint: idempotencyKeys.requestFingerprint,
          status: idempotencyKeys.status,
          reservationToken: idempotencyKeys.reservationToken,
          responseStatus: idempotencyKeys.responseStatus,
          responseContentType: idempotencyKeys.responseContentType,
          responseRef: idempotencyKeys.responseRef,
          responseBodyJson: idempotencyKeys.responseBodyJson,
        })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.scopedKey, scopedKey))
        .limit(1),
    ]);

    const current = selectedRows[0];
    if (!current || current.id === reservationId) {
      return { status: 'acquired' };
    }

    if (current.requestFingerprint !== fingerprint) {
      return { status: 'payload_mismatch' };
    }

    if (current.status === 'in_progress') {
      return { status: 'in_flight' };
    }

    return {
      status: 'replay',
      response: {
        status: current.responseStatus ?? 200,
        bodyText: current.responseBodyJson ?? '{}',
        contentType: current.responseContentType ?? 'application/json',
        ...(current.responseRef ? { responseRef: current.responseRef } : {}),
      },
    };
  }

  async complete(
    scopedKey: string,
    fingerprint: string,
    response: CachedIdempotentResponse,
    ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
    nowMs = Date.now()
  ): Promise<void> {
    const completedAtIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + Math.max(1_000, ttlMs)).toISOString();
    const safeBody = response.bodyText.slice(0, 16_384);

    await this.db
      .update(idempotencyKeys)
      .set({
        status: 'completed',
        responseStatus: response.status,
        responseContentType: response.contentType,
        responseRef: response.responseRef ?? null,
        responseBodyJson: safeBody,
        completedAt: completedAtIso,
        expiresAt: expiresAtIso,
      })
      .where(
        and(
          eq(idempotencyKeys.scopedKey, scopedKey),
          eq(idempotencyKeys.requestFingerprint, fingerprint),
          eq(idempotencyKeys.status, 'in_progress')
        )
      );
  }

  async release(scopedKey: string, fingerprint: string, reason: 'failed' | 'aborted' = 'failed'): Promise<void> {
    await this.db
      .update(idempotencyKeys)
      .set({
        status: 'failed',
        responseStatus: null,
        responseContentType: null,
        responseRef: reason,
        responseBodyJson: null,
      })
      .where(
        and(
          eq(idempotencyKeys.scopedKey, scopedKey),
          eq(idempotencyKeys.requestFingerprint, fingerprint),
          eq(idempotencyKeys.status, 'in_progress')
        )
      );
  }
}

export function createIdempotencyRepository(db: SuvraDatabase) {
  const adapter = new D1IdempotencyAdapter(db);

  return {
    adapter,

    async getByScopedKey(scopedKey: string) {
      const [row] = await db
        .select({
          id: idempotencyKeys.id,
          scopedKey: idempotencyKeys.scopedKey,
          idempotencyKey: idempotencyKeys.idempotencyKey,
          operation: idempotencyKeys.operation,
          scopeHash: idempotencyKeys.scopeHash,
          requestFingerprint: idempotencyKeys.requestFingerprint,
          status: idempotencyKeys.status,
          reservationToken: idempotencyKeys.reservationToken,
          responseStatus: idempotencyKeys.responseStatus,
          responseContentType: idempotencyKeys.responseContentType,
          responseRef: idempotencyKeys.responseRef,
          responseBodyJson: idempotencyKeys.responseBodyJson,
          reservedAt: idempotencyKeys.reservedAt,
          completedAt: idempotencyKeys.completedAt,
          expiresAt: idempotencyKeys.expiresAt,
        })
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.scopedKey, scopedKey))
        .limit(1);

      return row ?? null;
    },

    async purgeExpired(cutoffIso: string, limit = 50): Promise<{ purgedCount: number }> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
      const candidates = await db
        .select({ id: idempotencyKeys.id })
        .from(idempotencyKeys)
        .where(lte(idempotencyKeys.expiresAt, cutoffIso))
        .limit(safeLimit);

      if (candidates.length === 0) {
        return { purgedCount: 0 };
      }

      const ids = candidates.map((row) => row.id);
      const deleted = await db
        .delete(idempotencyKeys)
        .where(
          sql`${idempotencyKeys.id} IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `
          )})`
        )
        .returning({ id: idempotencyKeys.id });

      return { purgedCount: deleted.length };
    },
  };
}
