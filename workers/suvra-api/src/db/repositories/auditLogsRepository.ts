import { and, desc, eq, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { sanitizeLogMeta } from '../../lib/logger';
import {
  inferEventCategory,
  maskEmailForAudit,
  type SecurityAuditEvent,
  type SecurityAuditSink,
} from '../../lib/security/audit';
import type { SuvraDatabase } from '../client';
import {
  AUDIT_CATEGORIES,
  AUDIT_EVENT_TYPES,
  AUDIT_OUTCOMES,
  AUDIT_TARGET_CATEGORIES,
} from '../constants';
import { auditLogs } from '../schema';
import type { AuditLogRow, PaginatedResult } from '../types';
import { clampPagination } from './enquiriesRepository';

const AppendAuditEventSchema = z
  .object({
    id: z.string().trim().min(8).max(64).optional(),
    requestId: z.string().trim().min(8).max(64),
    eventCategory: z.enum(AUDIT_CATEGORIES),
    eventType: z.enum(AUDIT_EVENT_TYPES),
    actorIdentityId: z.string().trim().min(8).max(64).nullable().optional(),
    actorEmail: z.string().trim().max(160).nullable().optional(),
    actorRole: z.enum(['owner', 'editor']).nullable().optional(),
    targetCategory: z.enum(AUDIT_TARGET_CATEGORIES),
    targetId: z.string().trim().min(1).max(128),
    outcome: z.enum(AUDIT_OUTCOMES),
    reasonCode: z.string().trim().min(1).max(80).nullable().optional(),
    ipHash: z.string().trim().min(12).max(128).nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
    createdAt: z.string().datetime({ offset: false }).optional(),
  })
  .strict();

export type AppendAuditEventInput = z.input<typeof AppendAuditEventSchema>;

/**
 * Application-level append-only audit repository.
 * Note: This provides application-level append-only discipline within D1;
 * genuine WORM/tamper-resistant immutability requires external archive shipping (Phase B07+ OCI/R2 Object Lock).
 * Intentionally omits historical `update` methods.
 */
export function createAuditLogsRepository(db: SuvraDatabase) {
  return {
    async append(rawInput: AppendAuditEventInput): Promise<void> {
      const input = AppendAuditEventSchema.parse(rawInput);
      const createdAt = input.createdAt ?? new Date().toISOString();
      const id = input.id ?? crypto.randomUUID();
      const sanitizedMeta = input.metadata ? sanitizeLogMeta(input.metadata) : undefined;
      const serializedMeta =
        sanitizedMeta && Object.keys(sanitizedMeta).length > 0
          ? JSON.stringify(sanitizedMeta).slice(0, 2048)
          : null;

      await db.insert(auditLogs).values({
        id,
        requestId: input.requestId,
        eventCategory: input.eventCategory,
        eventType: input.eventType,
        actorIdentityId: input.actorIdentityId ?? null,
        actorEmailMasked: input.actorEmail ? maskEmailForAudit(input.actorEmail) : null,
        actorRole: input.actorRole ?? null,
        targetCategory: input.targetCategory,
        targetId: input.targetId,
        outcome: input.outcome,
        reasonCode: input.reasonCode ?? null,
        ipHashPrefix: input.ipHash ? input.ipHash.slice(0, 12) : null,
        metadataJson: serializedMeta,
        createdAt,
      });
    },

    async listBounded(params?: {
      eventCategory?: (typeof AUDIT_CATEGORIES)[number];
      eventType?: (typeof AUDIT_EVENT_TYPES)[number];
      outcome?: (typeof AUDIT_OUTCOMES)[number];
      limit?: number;
      offset?: number;
    }): Promise<PaginatedResult<AuditLogRow>> {
      const { limit, offset } = clampPagination(params?.limit ?? 25, params?.offset ?? 0);
      const clauses: SQL[] = [];
      if (params?.eventCategory) {
        clauses.push(eq(auditLogs.eventCategory, params.eventCategory));
      }
      if (params?.eventType) {
        clauses.push(eq(auditLogs.eventType, params.eventType));
      }
      if (params?.outcome) {
        clauses.push(eq(auditLogs.outcome, params.outcome));
      }
      const condition = clauses.length > 0 ? and(...clauses) : undefined;

      const rows = await db
        .select({
          id: auditLogs.id,
          requestId: auditLogs.requestId,
          eventCategory: auditLogs.eventCategory,
          eventType: auditLogs.eventType,
          actorIdentityId: auditLogs.actorIdentityId,
          actorEmailMasked: auditLogs.actorEmailMasked,
          actorRole: auditLogs.actorRole,
          targetCategory: auditLogs.targetCategory,
          targetId: auditLogs.targetId,
          outcome: auditLogs.outcome,
          reasonCode: auditLogs.reasonCode,
          ipHashPrefix: auditLogs.ipHashPrefix,
          metadataJson: auditLogs.metadataJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(condition)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      return {
        items: rows.slice(0, limit),
        limit,
        offset,
        hasMore,
      };
    },

    async purgeOlderThan(
      cutoffIso: string,
      limit = 50
    ): Promise<{ purgedCount: number }> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
      const candidates = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(lte(auditLogs.createdAt, cutoffIso))
        .limit(safeLimit);

      if (candidates.length === 0) {
        return { purgedCount: 0 };
      }

      const ids = candidates.map((c) => c.id);
      const deleted = await db
        .delete(auditLogs)
        .where(
          sql`${auditLogs.id} IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `
          )})`
        )
        .returning({ id: auditLogs.id });

      return { purgedCount: deleted.length };
    },
  };
}

export class D1SecurityAuditSink implements SecurityAuditSink {
  private readonly repo: ReturnType<typeof createAuditLogsRepository>;

  constructor(db: SuvraDatabase) {
    this.repo = createAuditLogsRepository(db);
  }

  async record(event: SecurityAuditEvent): Promise<void> {
    await this.repo.append({
      id: event.id,
      requestId: event.requestId,
      eventCategory: event.eventCategory ?? inferEventCategory(event.eventType),
      eventType: event.eventType,
      actorIdentityId: event.actorIdentityId ?? null,
      actorEmail: event.actorEmail ?? null,
      actorRole: event.actorRole ?? null,
      targetCategory: event.targetCategory ?? 'route',
      targetId: event.target.slice(0, 128),
      outcome: event.outcome,
      reasonCode: event.reasonCode ?? null,
      ipHash: event.ipHash ?? null,
      metadata: event.metadata ?? null,
      createdAt: event.timestamp,
    });
  }
}
