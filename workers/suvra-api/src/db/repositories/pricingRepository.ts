import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  computeContentHash,
  PricingDraftPayloadSchema,
} from '../../lib/cms/contentValidation';
import {
  buildConditionalAuditInsertStatement,
  createPublicationService,
  type AuditActorContext,
} from '../../lib/cms/publicationService';
import type { SuvraDatabase } from '../client';
import {
  BILLING_INTERVALS,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  PRICING_STATUSES,
  PRICING_TYPES,
  VERIFIED_SERVICE_SLUGS,
  type VerifiedServiceSlug,
} from '../constants';
import { pricingConfigs, pricingRevisions } from '../schema';
import type {
  PricingConfigRow,
  PricingRevisionRow,
  PublicSafePricingProjection,
} from '../types';

const UpdatePricingInputSchema = z
  .object({
    serviceId: z.enum(VERIFIED_SERVICE_SLUGS),
    pricingType: z.enum(PRICING_TYPES),
    startingPrice: z.number().int().positive().nullable(),
    billingInterval: z.enum(BILLING_INTERVALS),
    pricingStatus: z.enum(PRICING_STATUSES),
    estimatedDuration: z.string().trim().min(1).max(120).nullable().optional(),
    includedDeliverables: z.array(z.string().trim().min(1).max(200)).max(25),
    exclusions: z.array(z.string().trim().min(1).max(200)).max(25),
    isPublished: z.boolean(),
    updatedByIdentityId: z.string().trim().min(8).max(64).nullable().optional(),
    updatedByActor: z.string().trim().min(1).max(160),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.isPublished) {
      if (val.pricingStatus !== 'approved') {
        ctx.addIssue({
          code: 'custom',
          path: ['pricingStatus'],
          message: 'Published pricing requires explicit approved status.',
        });
      }
      if (val.pricingType === 'unpublished') {
        ctx.addIssue({
          code: 'custom',
          path: ['pricingType'],
          message: 'Published pricing cannot use pricingType unpublished.',
        });
      }
      if (val.pricingType === 'custom_quotation' && val.startingPrice !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['startingPrice'],
          message: 'Published custom_quotation pricing must keep startingPrice null.',
        });
      }
      if (
        val.pricingType !== 'custom_quotation' &&
        (val.startingPrice === null || val.startingPrice <= 0)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['startingPrice'],
          message: 'Published numeric pricing requires a positive whole-rupee INR integer.',
        });
      }
    }
  });

export type UpdatePricingInput = z.infer<typeof UpdatePricingInputSchema>;

export interface AdminPricingDetail {
  config: PricingConfigRow;
  currentDraftRevision: PricingRevisionRow | null;
  publishedRevision: PricingRevisionRow | null;
}

export type WorkflowOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: 'NOT_FOUND' | 'VERSION_CONFLICT' | 'PRECONDITION_FAILED'; message: string };

function mapPublicRow(row: {
  serviceId: string;
  pricingType: string;
  startingPrice: number | null;
  currency: string;
  locale: string;
  billingInterval: string;
  estimatedDuration: string | null;
  includedDeliverablesJson: string;
  exclusionsJson: string;
  publishedSnapshotJson?: string | null;
  updatedAt: string;
}): PublicSafePricingProjection {
  if (row.publishedSnapshotJson) {
    try {
      const parsed = JSON.parse(row.publishedSnapshotJson) as Record<string, unknown>;
      if (parsed.currency === PRICING_CURRENCY && parsed.locale === PRICING_LOCALE) {
        return {
          serviceId: row.serviceId,
          pricingType: String(parsed.pricingType ?? row.pricingType),
          startingPrice:
            typeof parsed.startingPrice === 'number' ? parsed.startingPrice : row.startingPrice,
          currency: 'INR',
          locale: PRICING_LOCALE,
          billingInterval: String(parsed.billingInterval ?? row.billingInterval),
          estimatedDuration:
            typeof parsed.estimatedDuration === 'string'
              ? parsed.estimatedDuration
              : row.estimatedDuration,
          includedDeliverables: Array.isArray(parsed.includedDeliverables)
            ? (parsed.includedDeliverables as string[])
            : (JSON.parse(row.includedDeliverablesJson) as string[]),
          exclusions: Array.isArray(parsed.exclusions)
            ? (parsed.exclusions as string[])
            : (JSON.parse(row.exclusionsJson) as string[]),
          updatedAt:
            typeof parsed.publishedAt === 'string' ? parsed.publishedAt : row.updatedAt,
        };
      }
    } catch {
      // Fallback to verified live columns below
    }
  }

  return {
    serviceId: row.serviceId,
    pricingType: row.pricingType,
    startingPrice: row.startingPrice,
    currency: 'INR',
    locale: PRICING_LOCALE,
    billingInterval: row.billingInterval,
    estimatedDuration: row.estimatedDuration,
    includedDeliverables: JSON.parse(row.includedDeliverablesJson) as string[],
    exclusions: JSON.parse(row.exclusionsJson) as string[],
    updatedAt: row.updatedAt,
  };
}

export function createPricingRepository(db: SuvraDatabase, d1?: D1Database) {
  return {
    /**
     * Public-safe projection filtering strictly `pricingStatus = 'approved' AND isPublished = 1`
     * at query level and projecting only approved commercial fields (never drafts or internal actor IDs).
     */
    async listPublicPublished(): Promise<PublicSafePricingProjection[]> {
      const rows = await db
        .select({
          serviceId: pricingConfigs.serviceId,
          pricingType: pricingConfigs.pricingType,
          startingPrice: pricingConfigs.startingPrice,
          currency: pricingConfigs.currency,
          locale: pricingConfigs.locale,
          billingInterval: pricingConfigs.billingInterval,
          estimatedDuration: pricingConfigs.estimatedDuration,
          includedDeliverablesJson: pricingConfigs.includedDeliverablesJson,
          exclusionsJson: pricingConfigs.exclusionsJson,
          publishedSnapshotJson: pricingConfigs.publishedSnapshotJson,
          updatedAt: pricingConfigs.updatedAt,
        })
        .from(pricingConfigs)
        .where(
          and(
            eq(pricingConfigs.pricingStatus, 'approved'),
            eq(pricingConfigs.isPublished, 1),
            eq(pricingConfigs.currency, PRICING_CURRENCY)
          )
        )
        .orderBy(asc(pricingConfigs.serviceId))
        .limit(VERIFIED_SERVICE_SLUGS.length);

      return rows.map(mapPublicRow);
    },

    async getPublicPublishedByServiceId(
      serviceId: string
    ): Promise<PublicSafePricingProjection | null> {
      const [row] = await db
        .select({
          serviceId: pricingConfigs.serviceId,
          pricingType: pricingConfigs.pricingType,
          startingPrice: pricingConfigs.startingPrice,
          currency: pricingConfigs.currency,
          locale: pricingConfigs.locale,
          billingInterval: pricingConfigs.billingInterval,
          estimatedDuration: pricingConfigs.estimatedDuration,
          includedDeliverablesJson: pricingConfigs.includedDeliverablesJson,
          exclusionsJson: pricingConfigs.exclusionsJson,
          publishedSnapshotJson: pricingConfigs.publishedSnapshotJson,
          updatedAt: pricingConfigs.updatedAt,
        })
        .from(pricingConfigs)
        .where(
          and(
            eq(pricingConfigs.serviceId, serviceId),
            eq(pricingConfigs.pricingStatus, 'approved'),
            eq(pricingConfigs.isPublished, 1),
            eq(pricingConfigs.currency, PRICING_CURRENCY)
          )
        )
        .limit(1);

      return row ? mapPublicRow(row) : null;
    },

    async listAllForAdmin(): Promise<PricingConfigRow[]> {
      return db
        .select()
        .from(pricingConfigs)
        .orderBy(asc(pricingConfigs.serviceId))
        .limit(VERIFIED_SERVICE_SLUGS.length);
    },

    async getByServiceIdForAdmin(serviceId: string): Promise<PricingConfigRow | null> {
      const [row] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, serviceId))
        .limit(1);

      return row ?? null;
    },

    async getAdminDetailWithRevisions(serviceId: string): Promise<AdminPricingDetail | null> {
      const config = await this.getByServiceIdForAdmin(serviceId);
      if (!config) return null;

      let currentDraftRevision: PricingRevisionRow | null = null;
      if (config.currentDraftRevisionId) {
        const [draftRow] = await db
          .select()
          .from(pricingRevisions)
          .where(eq(pricingRevisions.id, config.currentDraftRevisionId))
          .limit(1);
        currentDraftRevision = draftRow ?? null;
      }

      let publishedRevision: PricingRevisionRow | null = null;
      if (config.publishedRevisionId) {
        const [pubRow] = await db
          .select()
          .from(pricingRevisions)
          .where(eq(pricingRevisions.id, config.publishedRevisionId))
          .limit(1);
        publishedRevision = pubRow ?? null;
      }

      return { config, currentDraftRevision, publishedRevision };
    },

    async listRevisionsForService(
      serviceId: string,
      limit = 25,
      offset = 0
    ): Promise<{ items: PricingRevisionRow[]; hasMore: boolean; limit: number; offset: number }> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
      const safeOffset = Math.max(0, Math.trunc(offset));

      const rows = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.serviceId, serviceId))
        .orderBy(desc(pricingRevisions.revisionNumber))
        .limit(safeLimit + 1)
        .offset(safeOffset);

      return {
        items: rows.slice(0, safeLimit),
        limit: safeLimit,
        offset: safeOffset,
        hasMore: rows.length > safeLimit,
      };
    },

    /**
     * Direct B03/unit update helper preserved for backwards regression compatibility.
     * Production admin endpoints must use the versioned draft/approval/publish workflow below.
     */
    async updatePricingConfig(
      rawInput: UpdatePricingInput,
      nowIso = new Date().toISOString()
    ): Promise<PricingConfigRow | null> {
      const input = UpdatePricingInputSchema.parse(rawInput);

      const updated = await db
        .update(pricingConfigs)
        .set({
          pricingType: input.pricingType,
          startingPrice: input.startingPrice,
          currency: PRICING_CURRENCY,
          locale: PRICING_LOCALE,
          billingInterval: input.billingInterval,
          pricingStatus: input.pricingStatus,
          estimatedDuration: input.estimatedDuration ?? null,
          includedDeliverablesJson: JSON.stringify(input.includedDeliverables),
          exclusionsJson: JSON.stringify(input.exclusions),
          isPublished: input.isPublished ? 1 : 0,
          updatedByIdentityId: input.updatedByIdentityId ?? null,
          updatedByActor: input.updatedByActor,
          updatedAt: nowIso,
        })
        .where(eq(pricingConfigs.serviceId, input.serviceId))
        .returning();

      return updated[0] ?? null;
    },

    async saveDraftRevision(params: {
      serviceId: VerifiedServiceSlug;
      payload: z.input<typeof PricingDraftPayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow; createdNewRevision: boolean }>
    > {
      if (!d1) {
        throw new Error('D1Database binding is required for transactional pricing draft operations.');
      }

      const nowIso = params.nowIso ?? new Date().toISOString();
      const input = PricingDraftPayloadSchema.parse(params.payload);

      const currentConfig = await this.getByServiceIdForAdmin(params.serviceId);
      if (!currentConfig) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }

      if (currentConfig.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${input.expectedVersion}, current version is ${currentConfig.version}.`,
        };
      }

      const contentHash = await computeContentHash({
        serviceId: params.serviceId,
        pricingType: input.pricingType,
        startingPrice: input.startingPrice,
        currency: PRICING_CURRENCY,
        locale: PRICING_LOCALE,
        billingInterval: input.billingInterval,
        estimatedDuration: input.estimatedDuration ?? null,
        includedDeliverables: input.includedDeliverables,
        exclusions: input.exclusions,
      });

      const currentDraftRev = currentConfig.currentDraftRevisionId
        ? (
            await db
              .select()
              .from(pricingRevisions)
              .where(eq(pricingRevisions.id, currentConfig.currentDraftRevisionId))
              .limit(1)
          )[0] ?? null
        : null;

      // Preserve immutability: once a revision is submitted, approved, rejected, or published,
      // any subsequent edit MUST create a brand-new unapproved 'draft' revision rather than mutating history.
      const canUpdateInPlace =
        currentDraftRev !== null &&
        currentDraftRev.reviewStatus === 'draft' &&
        currentConfig.publishedRevisionId !== currentDraftRev.id;

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM pricing_revisions WHERE service_id = ?')
        .bind(params.serviceId)
        .first<{ max_rev: number }>();

      const nextRevNumber = (maxRevRow?.max_rev ?? 0) + 1;
      const targetRevisionId = canUpdateInPlace ? currentDraftRev.id : crypto.randomUUID();
      const parentRevisionId = canUpdateInPlace
        ? currentDraftRev.parentRevisionId
        : (currentDraftRev?.id ?? currentConfig.publishedRevisionId ?? null);

      const deliverablesJson = JSON.stringify(input.includedDeliverables);
      const exclusionsJson = JSON.stringify(input.exclusions);

      // IMPORTANT CONFIDENTIALITY INVARIANT:
      // If `currentConfig.isPublished === 1`, leave the public-facing pricing snapshot columns on `pricing_configs`
      // completely unchanged while only advancing `current_draft_revision_id` and `version`.
      const updateConfigStmt =
        currentConfig.isPublished === 1
          ? d1
              .prepare(
                `UPDATE pricing_configs
                 SET version = version + 1,
                     current_draft_revision_id = ?,
                     updated_by_identity_id = ?,
                     updated_by_actor = ?,
                     updated_at = ?
                 WHERE service_id = ? AND version = ?`
              )
              .bind(
                targetRevisionId,
                params.actor.identityId ?? null,
                params.actor.email,
                nowIso,
                params.serviceId,
                input.expectedVersion
              )
          : d1
              .prepare(
                `UPDATE pricing_configs
                 SET pricing_status = 'internal_draft',
                     version = version + 1,
                     current_draft_revision_id = ?,
                     updated_by_identity_id = ?,
                     updated_by_actor = ?,
                     updated_at = ?
                 WHERE service_id = ? AND version = ? AND is_published = 0`
              )
              .bind(
                targetRevisionId,
                params.actor.identityId ?? null,
                params.actor.email,
                nowIso,
                params.serviceId,
                input.expectedVersion
              );

      const revisionStmt = canUpdateInPlace
        ? d1
            .prepare(
              `UPDATE pricing_revisions
               SET pricing_type = ?,
                   starting_price = ?,
                   currency = ?,
                   locale = ?,
                   billing_interval = ?,
                   estimated_duration = ?,
                   included_deliverables_json = ?,
                   exclusions_json = ?,
                   change_summary = ?,
                   content_hash = ?,
                   updated_at = ?
               WHERE id = ? AND service_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
            )
            .bind(
              input.pricingType,
              input.startingPrice,
              PRICING_CURRENCY,
              PRICING_LOCALE,
              input.billingInterval,
              input.estimatedDuration ?? null,
              deliverablesJson,
              exclusionsJson,
              input.changeSummary,
              contentHash,
              nowIso,
              targetRevisionId,
              params.serviceId
            )
        : d1
            .prepare(
              `INSERT INTO pricing_revisions (
                id, service_id, revision_number, parent_revision_id,
                pricing_type, starting_price, currency, locale, billing_interval,
                estimated_duration, included_deliverables_json, exclusions_json,
                review_status, change_summary, content_hash,
                created_by_identity_id, created_by_actor, created_at, updated_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
              WHERE (SELECT changes()) = 1`
            )
            .bind(
              targetRevisionId,
              params.serviceId,
              nextRevNumber,
              parentRevisionId,
              input.pricingType,
              input.startingPrice,
              PRICING_CURRENCY,
              PRICING_LOCALE,
              input.billingInterval,
              input.estimatedDuration ?? null,
              deliverablesJson,
              exclusionsJson,
              input.changeSummary,
              contentHash,
              params.actor.identityId ?? null,
              params.actor.email,
              nowIso,
              nowIso
            );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: canUpdateInPlace ? 'PRICING_DRAFT_UPDATED' : 'PRICING_DRAFT_CREATED',
          targetCategory: 'pricing_revision',
          targetId: `${params.serviceId}:${targetRevisionId}`,
          metadata: {
            serviceId: params.serviceId,
            revisionId: targetRevisionId,
            revisionNumber: canUpdateInPlace ? currentDraftRev.revisionNumber : nextRevNumber,
            pricingType: input.pricingType,
            currency: PRICING_CURRENCY,
            newVersion: input.expectedVersion + 1,
          },
        },
        nowIso
      );

      const batchResults = await d1.batch([updateConfigStmt, revisionStmt, auditStmt]);
      if ((batchResults[0]?.meta.changes ?? 0) !== 1 || (batchResults[2]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Pricing record was updated concurrently. Fetch latest state and retry.',
        };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [savedRevision] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, targetRevisionId))
        .limit(1);

      return {
        ok: true,
        data: {
          config: updatedConfig!,
          revision: savedRevision!,
          createdNewRevision: !canUpdateInPlace,
        },
      };
    },

    async submitRevisionForReview(params: {
      serviceId: VerifiedServiceSlug;
      revisionId?: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const config = await this.getByServiceIdForAdmin(params.serviceId);
      if (!config) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }
      if (config.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${config.version}.`,
        };
      }

      const targetRevId = params.revisionId ?? config.currentDraftRevisionId;
      if (!targetRevId) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'No pricing draft revision exists to submit for review.',
        };
      }

      const [rev] = await db
        .select()
        .from(pricingRevisions)
        .where(and(eq(pricingRevisions.id, targetRevId), eq(pricingRevisions.serviceId, params.serviceId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target pricing revision was not found.' };
      }
      if (rev.reviewStatus !== 'draft') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: `Revision in status '${rev.reviewStatus}' cannot be submitted for review.`,
        };
      }

      const updateCfg = d1
        .prepare(
          `UPDATE pricing_configs
           SET version = version + 1,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ? AND version = ?
             AND EXISTS (SELECT 1 FROM pricing_revisions WHERE id = ? AND service_id = ? AND review_status = 'draft')`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion,
          rev.id,
          params.serviceId
        );

      const updateRev = d1
        .prepare(
          `UPDATE pricing_revisions
           SET review_status = 'submitted_for_review',
               submitted_by_identity_id = ?,
               submitted_by_actor = ?,
               submitted_at = ?,
               updated_at = ?
           WHERE id = ? AND service_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.serviceId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_REVIEW_SUBMITTED',
          targetCategory: 'pricing_revision',
          targetId: `${params.serviceId}:${rev.id}`,
          metadata: {
            serviceId: params.serviceId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCfg, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent pricing update detected.' };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [updatedRev] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { config: updatedConfig!, revision: updatedRev! } };
    },

    async approveRevision(params: {
      serviceId: VerifiedServiceSlug;
      revisionId: string;
      expectedVersion: number;
      approvalNote?: string | null;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can approve commercial pricing revisions.',
        };
      }

      const nowIso = params.nowIso ?? new Date().toISOString();
      const config = await this.getByServiceIdForAdmin(params.serviceId);
      if (!config) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }
      if (config.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${config.version}.`,
        };
      }

      const [rev] = await db
        .select()
        .from(pricingRevisions)
        .where(and(eq(pricingRevisions.id, params.revisionId), eq(pricingRevisions.serviceId, params.serviceId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target pricing revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Pricing revision must be submitted for review before Owner approval.',
        };
      }

      const updateCfg = d1
        .prepare(
          `UPDATE pricing_configs
           SET version = version + 1,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ? AND version = ?
             AND EXISTS (SELECT 1 FROM pricing_revisions WHERE id = ? AND service_id = ? AND review_status = 'submitted_for_review')`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion,
          rev.id,
          params.serviceId
        );

      const updateRev = d1
        .prepare(
          `UPDATE pricing_revisions
           SET review_status = 'approved',
               approved_by_identity_id = ?,
               approved_by_actor = ?,
               approved_at = ?,
               approval_note = ?,
               updated_at = ?
           WHERE id = ? AND service_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.approvalNote ?? null,
          nowIso,
          rev.id,
          params.serviceId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_APPROVED',
          targetCategory: 'pricing_revision',
          targetId: `${params.serviceId}:${rev.id}`,
          metadata: {
            serviceId: params.serviceId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCfg, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent pricing update prevented approval.' };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [updatedRev] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { config: updatedConfig!, revision: updatedRev! } };
    },

    async rejectRevision(params: {
      serviceId: VerifiedServiceSlug;
      revisionId: string;
      expectedVersion: number;
      reason: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can reject submitted pricing revisions.',
        };
      }

      const nowIso = params.nowIso ?? new Date().toISOString();
      const config = await this.getByServiceIdForAdmin(params.serviceId);
      if (!config) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }
      if (config.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${config.version}.`,
        };
      }

      const [rev] = await db
        .select()
        .from(pricingRevisions)
        .where(and(eq(pricingRevisions.id, params.revisionId), eq(pricingRevisions.serviceId, params.serviceId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target pricing revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only submitted pricing revisions can be rejected.',
        };
      }

      const updateCfg = d1
        .prepare(
          `UPDATE pricing_configs
           SET version = version + 1,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ? AND version = ?`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion
        );

      const updateRev = d1
        .prepare(
          `UPDATE pricing_revisions
           SET review_status = 'rejected',
               rejected_by_identity_id = ?,
               rejected_reason = ?,
               rejected_at = ?,
               updated_at = ?
           WHERE id = ? AND service_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.reason,
          nowIso,
          nowIso,
          rev.id,
          params.serviceId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_REJECTED',
          targetCategory: 'pricing_revision',
          targetId: `${params.serviceId}:${rev.id}`,
          metadata: {
            serviceId: params.serviceId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCfg, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent pricing update detected.' };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [updatedRev] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { config: updatedConfig!, revision: updatedRev! } };
    },

    async publishRevision(params: {
      serviceId: VerifiedServiceSlug;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      enablePricingPublication: boolean;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }

      const pubService = createPublicationService(d1, db);
      const outcome = await pubService.publishApprovedPricingRevision(params);
      if (!outcome.ok) {
        return {
          ok: false,
          code:
            outcome.code === 'DB_ERROR'
              ? 'PRECONDITION_FAILED'
              : (outcome.code ?? 'PRECONDITION_FAILED'),
          message: outcome.message ?? 'Pricing publication failed.',
        };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [updatedRev] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, params.revisionId))
        .limit(1);

      return { ok: true, data: { config: updatedConfig!, revision: updatedRev! } };
    },

    async unpublishServicePricing(params: {
      serviceId: VerifiedServiceSlug;
      expectedVersion: number;
      reason?: string | null;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can unpublish commercial pricing.',
        };
      }

      const nowIso = params.nowIso ?? new Date().toISOString();
      const config = await this.getByServiceIdForAdmin(params.serviceId);
      if (!config) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }
      if (config.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${config.version}.`,
        };
      }
      if (config.isPublished === 0) {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Pricing for this service is not currently published.',
        };
      }

      const updateCfg = d1
        .prepare(
          `UPDATE pricing_configs
           SET pricing_type = 'unpublished',
               starting_price = NULL,
               billing_interval = 'custom',
               pricing_status = 'unpublished',
               estimated_duration = NULL,
               included_deliverables_json = '[]',
               exclusions_json = '[]',
               is_published = 0,
               version = version + 1,
               published_revision_id = NULL,
               published_snapshot_json = NULL,
               unpublished_at = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ? AND version = ? AND is_published = 1`
        )
        .bind(
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_UNPUBLISHED',
          targetCategory: 'pricing',
          targetId: params.serviceId,
          ...(params.reason ? { reasonCode: 'OWNER_UNPUBLISH' } : {}),
          metadata: {
            serviceId: params.serviceId,
            previousPublishedRevisionId: config.publishedRevisionId,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCfg, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent update prevented unpublish.' };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);

      return { ok: true, data: { config: updatedConfig! } };
    },

    async restoreRevisionToDraft(params: {
      serviceId: VerifiedServiceSlug;
      revisionNumber: number;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ config: PricingConfigRow; revision: PricingRevisionRow }>> {
      if (!d1) {
        throw new Error('D1Database binding is required.');
      }

      const nowIso = params.nowIso ?? new Date().toISOString();
      const config = await this.getByServiceIdForAdmin(params.serviceId);
      if (!config) {
        return { ok: false, code: 'NOT_FOUND', message: 'Service pricing configuration was not found.' };
      }
      if (config.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${config.version}.`,
        };
      }

      const [sourceRev] = await db
        .select()
        .from(pricingRevisions)
        .where(
          and(
            eq(pricingRevisions.serviceId, params.serviceId),
            eq(pricingRevisions.revisionNumber, params.revisionNumber)
          )
        )
        .limit(1);

      if (!sourceRev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Requested historical pricing revision was not found.' };
      }

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM pricing_revisions WHERE service_id = ?')
        .bind(params.serviceId)
        .first<{ max_rev: number }>();

      const nextRevNumber = (maxRevRow?.max_rev ?? 0) + 1;
      const restoredRevisionId = crypto.randomUUID();
      const changeSummary = `Restored draft from pricing revision v${sourceRev.revisionNumber} (requires approval)`;

      const updateCfg = d1
        .prepare(
          `UPDATE pricing_configs
           SET version = version + 1,
               current_draft_revision_id = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE service_id = ? AND version = ?`
        )
        .bind(
          restoredRevisionId,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.serviceId,
          params.expectedVersion
        );

      const insertRev = d1
        .prepare(
          `INSERT INTO pricing_revisions (
            id, service_id, revision_number, parent_revision_id,
            pricing_type, starting_price, currency, locale, billing_interval,
            estimated_duration, included_deliverables_json, exclusions_json,
            review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
          WHERE (SELECT changes()) = 1`
        )
        .bind(
          restoredRevisionId,
          params.serviceId,
          nextRevNumber,
          sourceRev.id,
          sourceRev.pricingType,
          sourceRev.startingPrice,
          sourceRev.currency,
          sourceRev.locale,
          sourceRev.billingInterval,
          sourceRev.estimatedDuration,
          sourceRev.includedDeliverablesJson,
          sourceRev.exclusionsJson,
          changeSummary,
          sourceRev.contentHash,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'commercial',
          eventType: 'PRICING_REVISION_RESTORED',
          targetCategory: 'pricing_revision',
          targetId: `${params.serviceId}:${restoredRevisionId}`,
          metadata: {
            serviceId: params.serviceId,
            restoredFromRevisionNumber: sourceRev.revisionNumber,
            newRevisionNumber: nextRevNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCfg, insertRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent pricing update prevented restore.' };
      }

      const [updatedConfig] = await db
        .select()
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, params.serviceId))
        .limit(1);
      const [restoredRev] = await db
        .select()
        .from(pricingRevisions)
        .where(eq(pricingRevisions.id, restoredRevisionId))
        .limit(1);

      return { ok: true, data: { config: updatedConfig!, revision: restoredRev! } };
    },
  };
}
