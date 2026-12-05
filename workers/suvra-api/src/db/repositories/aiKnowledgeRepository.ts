import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { computeContentHash, SafeTextField } from '../../lib/cms/contentValidation';
import {
  buildConditionalAuditInsertStatement,
  buildDirectAuditInsertStatement,
  type AuditActorContext,
} from '../../lib/cms/publicationService';
import type { SuvraDatabase } from '../client';
import {
  AI_KNOWLEDGE_CATEGORIES,
  AI_KNOWLEDGE_SOURCE_TYPES,
  VERIFIED_SERVICE_SLUGS,
  type AiKnowledgeCategory,
  type CmsResourceStatus,
} from '../constants';
import {
  aiKnowledgeEntries,
  aiKnowledgeRevisions,
  clientAuthorizations,
  cmsArticles,
  cmsCaseStudies,
  cmsCaseStudyRevisions,
} from '../schema';
import type {
  AiKnowledgeEntryRow,
  AiKnowledgeRevisionRow,
  PaginatedResult,
  PublishedAiKnowledgeItem,
} from '../types';
import { clampPagination } from './enquiriesRepository';
import type { WorkflowOutcome } from './pricingRepository';

export const CreateAiKnowledgePayloadSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(3)
      .max(120)
      .regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase alphanumeric characters and hyphens.'),
    category: z.enum(AI_KNOWLEDGE_CATEGORIES),
    serviceSlug: z.enum(VERIFIED_SERVICE_SLUGS).nullable().optional(),
    title: SafeTextField('Knowledge title', 3, 160),
    summaryEn: SafeTextField('English summary', 15, 1800),
    summaryHi: SafeTextField('Hindi summary', 10, 1800).nullable().optional(),
    summaryHinglish: SafeTextField('Hinglish summary', 10, 1800).nullable().optional(),
    keywords: z.array(SafeTextField('Keyword', 2, 48)).min(1).max(20),
    internalRoute: z
      .string()
      .trim()
      .max(160)
      .regex(/^\/[a-zA-Z0-9/_-]*$/, 'Internal route must start with /.')
      .nullable()
      .optional(),
    sourceType: z.enum(AI_KNOWLEDGE_SOURCE_TYPES).default('curated'),
    sourceId: z.string().trim().min(1).max(64).nullable().optional(),
    sourceRevisionId: z.string().trim().min(1).max(64).nullable().optional(),
    clientAuthorizationId: z.string().trim().min(1).max(64).nullable().optional(),
    changeSummary: SafeTextField('Change summary', 3, 240).default('Initial knowledge draft'),
  })
  .strict();

export const UpdateAiKnowledgeDraftPayloadSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    category: z.enum(AI_KNOWLEDGE_CATEGORIES),
    serviceSlug: z.enum(VERIFIED_SERVICE_SLUGS).nullable().optional(),
    title: SafeTextField('Knowledge title', 3, 160),
    summaryEn: SafeTextField('English summary', 15, 1800),
    summaryHi: SafeTextField('Hindi summary', 10, 1800).nullable().optional(),
    summaryHinglish: SafeTextField('Hinglish summary', 10, 1800).nullable().optional(),
    keywords: z.array(SafeTextField('Keyword', 2, 48)).min(1).max(20),
    internalRoute: z
      .string()
      .trim()
      .max(160)
      .regex(/^\/[a-zA-Z0-9/_-]*$/, 'Internal route must start with /.')
      .nullable()
      .optional(),
    sourceType: z.enum(AI_KNOWLEDGE_SOURCE_TYPES).optional(),
    sourceId: z.string().trim().min(1).max(64).nullable().optional(),
    sourceRevisionId: z.string().trim().min(1).max(64).nullable().optional(),
    clientAuthorizationId: z.string().trim().min(1).max(64).nullable().optional(),
    changeSummary: SafeTextField('Change summary', 3, 240).default('Updated knowledge draft'),
  })
  .strict();

export interface AdminAiKnowledgeDetail {
  entry: AiKnowledgeEntryRow;
  currentRevision: AiKnowledgeRevisionRow | null;
  publishedRevision: AiKnowledgeRevisionRow | null;
}

export interface AdminAiKnowledgeListItem {
  entry: AiKnowledgeEntryRow;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export function createAiKnowledgeRepository(db: SuvraDatabase, d1: D1Database) {
  return {
    async listPublishedForGrounding(params?: {
      category?: AiKnowledgeCategory;
      limit?: number;
      enablePublicCmsApi?: boolean;
      nowIso?: string;
    }): Promise<PublishedAiKnowledgeItem[]> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(params?.limit ?? 60)), 100);
      const enablePublicCmsApi = params?.enablePublicCmsApi ?? false;
      const nowIso = params?.nowIso ?? new Date().toISOString();

      const rows = await db
        .select({
          id: aiKnowledgeEntries.id,
          slug: aiKnowledgeEntries.slug,
          updatedAt: aiKnowledgeEntries.updatedAt,
          category: aiKnowledgeRevisions.category,
          serviceSlug: aiKnowledgeRevisions.serviceSlug,
          title: aiKnowledgeRevisions.title,
          summaryEn: aiKnowledgeRevisions.summaryEn,
          summaryHi: aiKnowledgeRevisions.summaryHi,
          summaryHinglish: aiKnowledgeRevisions.summaryHinglish,
          keywordsJson: aiKnowledgeRevisions.keywordsJson,
          internalRoute: aiKnowledgeRevisions.internalRoute,
          sourceType: aiKnowledgeRevisions.sourceType,
          sourceId: aiKnowledgeRevisions.sourceId,
          sourceRevisionId: aiKnowledgeRevisions.sourceRevisionId,
          entryClientAuthId: aiKnowledgeRevisions.clientAuthorizationId,
          articleStatus: cmsArticles.status,
          articlePublishedRevisionId: cmsArticles.publishedRevisionId,
          caseStudyStatus: cmsCaseStudies.status,
          caseStudyPublishedRevisionId: cmsCaseStudies.publishedRevisionId,
          caseStudyRevClientAuthId: cmsCaseStudyRevisions.clientAuthorizationId,
        })
        .from(aiKnowledgeEntries)
        .innerJoin(
          aiKnowledgeRevisions,
          eq(aiKnowledgeRevisions.id, aiKnowledgeEntries.publishedRevisionId)
        )
        .leftJoin(cmsArticles, eq(cmsArticles.id, aiKnowledgeRevisions.sourceId))
        .leftJoin(cmsCaseStudies, eq(cmsCaseStudies.id, aiKnowledgeRevisions.sourceId))
        .leftJoin(
          cmsCaseStudyRevisions,
          eq(cmsCaseStudyRevisions.id, cmsCaseStudies.publishedRevisionId)
        )
        .where(
          and(
            eq(aiKnowledgeEntries.status, 'published'),
            eq(aiKnowledgeRevisions.reviewStatus, 'approved'),
            params?.category ? eq(aiKnowledgeRevisions.category, params.category) : undefined
          )
        )
        .orderBy(desc(aiKnowledgeEntries.updatedAt))
        .limit(safeLimit * 2);

      const candidateAuthIds = Array.from(
        new Set(
          rows
            .flatMap((r) => [r.entryClientAuthId, r.caseStudyRevClientAuthId])
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        )
      );

      const validAuthIds = new Set<string>();
      if (candidateAuthIds.length > 0) {
        const authRows = await db
          .select({
            id: clientAuthorizations.id,
            verificationStatus: clientAuthorizations.verificationStatus,
            revokedAt: clientAuthorizations.revokedAt,
            expiresAt: clientAuthorizations.expiresAt,
          })
          .from(clientAuthorizations)
          .where(inArray(clientAuthorizations.id, candidateAuthIds));

        for (const auth of authRows) {
          const notRevoked = auth.revokedAt === null;
          const notExpired = auth.expiresAt === null || auth.expiresAt > nowIso;
          if (auth.verificationStatus === 'verified' && notRevoked && notExpired) {
            validAuthIds.add(auth.id);
          }
        }
      }

      const eligible: PublishedAiKnowledgeItem[] = [];
      for (const row of rows) {
        if (row.sourceType === 'cms_article') {
          if (
            !enablePublicCmsApi ||
            !row.sourceId ||
            row.articleStatus !== 'published' ||
            !row.articlePublishedRevisionId ||
            (row.sourceRevisionId && row.sourceRevisionId !== row.articlePublishedRevisionId)
          ) {
            continue;
          }
        } else if (row.sourceType === 'cms_case_study') {
          if (
            !enablePublicCmsApi ||
            !row.sourceId ||
            row.caseStudyStatus !== 'published' ||
            !row.caseStudyPublishedRevisionId ||
            (row.sourceRevisionId && row.sourceRevisionId !== row.caseStudyPublishedRevisionId)
          ) {
            continue;
          }
          if (row.caseStudyRevClientAuthId && !validAuthIds.has(row.caseStudyRevClientAuthId)) {
            continue;
          }
        } else if (row.sourceType === 'client_authorization') {
          if (!row.entryClientAuthId || !validAuthIds.has(row.entryClientAuthId)) {
            continue;
          }
        }

        if (row.entryClientAuthId && !validAuthIds.has(row.entryClientAuthId)) {
          continue;
        }

        eligible.push({
          id: row.id,
          slug: row.slug,
          category: row.category,
          serviceSlug: row.serviceSlug,
          title: row.title,
          summaryEn: row.summaryEn,
          summaryHi: row.summaryHi,
          summaryHinglish: row.summaryHinglish,
          keywords: JSON.parse(row.keywordsJson) as string[],
          internalRoute: row.internalRoute,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          updatedAt: row.updatedAt,
        });

        if (eligible.length >= safeLimit) {
          break;
        }
      }

      return eligible;
    },

    async listForAdmin(params?: {
      status?: CmsResourceStatus;
      limit?: number;
      offset?: number;
    }): Promise<PaginatedResult<AdminAiKnowledgeListItem>> {
      const { limit, offset } = clampPagination(params?.limit ?? 25, params?.offset ?? 0);
      const condition = params?.status ? eq(aiKnowledgeEntries.status, params.status) : undefined;

      const rows = await db
        .select({
          entry: aiKnowledgeEntries,
          revId: aiKnowledgeRevisions.id,
          revNum: aiKnowledgeRevisions.revisionNumber,
          revTitle: aiKnowledgeRevisions.title,
          revCategory: aiKnowledgeRevisions.category,
          revReviewStatus: aiKnowledgeRevisions.reviewStatus,
          revUpdatedAt: aiKnowledgeRevisions.updatedAt,
        })
        .from(aiKnowledgeEntries)
        .leftJoin(
          aiKnowledgeRevisions,
          eq(aiKnowledgeRevisions.id, aiKnowledgeEntries.currentRevisionId)
        )
        .where(condition)
        .orderBy(desc(aiKnowledgeEntries.updatedAt))
        .limit(limit + 1)
        .offset(offset);

      return {
        items: rows.slice(0, limit).map((r) => ({
          entry: r.entry,
          currentRevision: r.revId
            ? {
                id: r.revId,
                revisionNumber: r.revNum!,
                title: r.revTitle!,
                category: r.revCategory!,
                reviewStatus: r.revReviewStatus!,
                updatedAt: r.revUpdatedAt!,
              }
            : null,
        })),
        limit,
        offset,
        hasMore: rows.length > limit,
      };
    },

    async getAdminDetail(entryId: string): Promise<AdminAiKnowledgeDetail | null> {
      const [entry] = await db
        .select()
        .from(aiKnowledgeEntries)
        .where(eq(aiKnowledgeEntries.id, entryId))
        .limit(1);

      if (!entry) return null;

      let currentRevision: AiKnowledgeRevisionRow | null = null;
      if (entry.currentRevisionId) {
        const [rev] = await db
          .select()
          .from(aiKnowledgeRevisions)
          .where(eq(aiKnowledgeRevisions.id, entry.currentRevisionId))
          .limit(1);
        currentRevision = rev ?? null;
      }

      let publishedRevision: AiKnowledgeRevisionRow | null = null;
      if (entry.publishedRevisionId) {
        const [rev] = await db
          .select()
          .from(aiKnowledgeRevisions)
          .where(eq(aiKnowledgeRevisions.id, entry.publishedRevisionId))
          .limit(1);
        publishedRevision = rev ?? null;
      }

      return { entry, currentRevision, publishedRevision };
    },

    async listRevisions(
      entryId: string,
      limit = 25,
      offset = 0
    ): Promise<PaginatedResult<AiKnowledgeRevisionRow>> {
      const { limit: safeLimit, offset: safeOffset } = clampPagination(limit, offset);
      const rows = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.entryId, entryId))
        .orderBy(desc(aiKnowledgeRevisions.revisionNumber))
        .limit(safeLimit + 1)
        .offset(safeOffset);

      return {
        items: rows.slice(0, safeLimit),
        limit: safeLimit,
        offset: safeOffset,
        hasMore: rows.length > safeLimit,
      };
    },

    async createDraft(params: {
      rawInput: z.input<typeof CreateAiKnowledgePayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      | { ok: true; data: { entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow } }
      | { ok: false; code: 'CONFLICT'; message: string }
    > {
      const input = CreateAiKnowledgePayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const existing = await db
        .select({ id: aiKnowledgeEntries.id })
        .from(aiKnowledgeEntries)
        .where(eq(aiKnowledgeEntries.slug, input.slug))
        .limit(1);

      if (existing.length > 0) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: `An AI knowledge entry with slug '${input.slug}' already exists.`,
        };
      }

      const entryId = crypto.randomUUID();
      const revisionId = crypto.randomUUID();
      const keywordsJson = JSON.stringify(input.keywords);
      const contentHash = await computeContentHash({
        slug: input.slug,
        category: input.category,
        serviceSlug: input.serviceSlug ?? null,
        title: input.title,
        summaryEn: input.summaryEn,
        summaryHi: input.summaryHi ?? null,
        summaryHinglish: input.summaryHinglish ?? null,
        keywords: input.keywords,
        internalRoute: input.internalRoute ?? null,
      });

      const insertEntry = d1
        .prepare(
          `INSERT INTO ai_knowledge_entries (
            id, slug, category, service_slug, title,
            summary_en, summary_hi, summary_hinglish, keywords_json, internal_route,
            source_type, source_id, source_revision_id, client_authorization_id,
            status, version, current_revision_id,
            created_by_identity_id, created_by_actor,
            updated_by_identity_id, updated_by_actor,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          entryId,
          input.slug,
          input.category,
          input.serviceSlug ?? null,
          input.title,
          input.summaryEn,
          input.summaryHi ?? null,
          input.summaryHinglish ?? null,
          keywordsJson,
          input.internalRoute ?? null,
          input.sourceType,
          input.sourceId ?? null,
          input.sourceRevisionId ?? null,
          input.clientAuthorizationId ?? null,
          revisionId,
          params.actor.identityId ?? null,
          params.actor.email,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso
        );

      const insertRevision = d1
        .prepare(
          `INSERT INTO ai_knowledge_revisions (
            id, entry_id, revision_number, parent_revision_id,
            title, category, service_slug, summary_en, summary_hi, summary_hinglish,
            keywords_json, internal_route, source_type, source_id, source_revision_id,
            client_authorization_id, review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          revisionId,
          entryId,
          input.title,
          input.category,
          input.serviceSlug ?? null,
          input.summaryEn,
          input.summaryHi ?? null,
          input.summaryHinglish ?? null,
          keywordsJson,
          input.internalRoute ?? null,
          input.sourceType,
          input.sourceId ?? null,
          input.sourceRevisionId ?? null,
          input.clientAuthorizationId ?? null,
          input.changeSummary,
          contentHash,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso
        );

      const auditStmt = buildDirectAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_DRAFT_CREATED',
          targetCategory: 'ai_knowledge',
          targetId: entryId,
          metadata: {
            slug: input.slug,
            category: input.category,
            revisionId,
            revisionNumber: 1,
          },
        },
        nowIso
      );

      await d1.batch([insertEntry, insertRevision, auditStmt]);
      const detail = await this.getAdminDetail(entryId);
      return {
        ok: true,
        data: {
          entry: detail!.entry,
          revision: detail!.currentRevision!,
        },
      };
    },

    async saveDraftRevision(params: {
      entryId: string;
      rawInput: z.input<typeof UpdateAiKnowledgeDraftPayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      WorkflowOutcome<{
        entry: AiKnowledgeEntryRow;
        revision: AiKnowledgeRevisionRow;
        createdNewRevision: boolean;
      }>
    > {
      const input = UpdateAiKnowledgeDraftPayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.status === 'archived') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Archived knowledge entries cannot edit drafts directly; restore a revision first.',
        };
      }
      if (detail.entry.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${input.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }

      const keywordsJson = JSON.stringify(input.keywords);
      const contentHash = await computeContentHash({
        slug: detail.entry.slug,
        category: input.category,
        serviceSlug: input.serviceSlug ?? null,
        title: input.title,
        summaryEn: input.summaryEn,
        summaryHi: input.summaryHi ?? null,
        summaryHinglish: input.summaryHinglish ?? null,
        keywords: input.keywords,
        internalRoute: input.internalRoute ?? null,
      });

      const currentRev = detail.currentRevision;
      const canUpdateInPlace =
        currentRev !== null &&
        currentRev.reviewStatus === 'draft' &&
        detail.entry.publishedRevisionId !== currentRev.id;

      const maxRevRow = await d1
        .prepare(
          'SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM ai_knowledge_revisions WHERE entry_id = ?'
        )
        .bind(params.entryId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const targetRevId = canUpdateInPlace ? currentRev.id : crypto.randomUUID();
      const parentRevId = canUpdateInPlace
        ? currentRev.parentRevisionId
        : (currentRev?.id ?? detail.entry.publishedRevisionId ?? null);

      const isCurrentlyPublished = detail.entry.status === 'published';
      const nextStatus = isCurrentlyPublished ? 'published' : 'draft';
      const resolvedSourceType =
        input.sourceType ?? currentRev?.sourceType ?? detail.entry.sourceType ?? 'curated';
      const resolvedSourceId =
        input.sourceId !== undefined
          ? input.sourceId
          : (currentRev?.sourceId ?? detail.entry.sourceId ?? null);
      const resolvedSourceRevisionId =
        input.sourceRevisionId !== undefined
          ? input.sourceRevisionId
          : (currentRev?.sourceRevisionId ?? detail.entry.sourceRevisionId ?? null);
      const resolvedClientAuthId =
        input.clientAuthorizationId !== undefined
          ? input.clientAuthorizationId
          : (currentRev?.clientAuthorizationId ?? detail.entry.clientAuthorizationId ?? null);

      const updateEntryStmt = isCurrentlyPublished
        ? d1
            .prepare(
              `UPDATE ai_knowledge_entries
               SET status = ?,
                   version = version + 1,
                   current_revision_id = ?,
                   updated_by_identity_id = ?,
                   updated_by_actor = ?,
                   updated_at = ?
               WHERE id = ? AND version = ? AND status != 'archived'`
            )
            .bind(
              nextStatus,
              targetRevId,
              params.actor.identityId ?? null,
              params.actor.email,
              nowIso,
              params.entryId,
              input.expectedVersion
            )
        : d1
            .prepare(
              `UPDATE ai_knowledge_entries
               SET status = ?,
                   category = ?,
                   service_slug = ?,
                   title = ?,
                   summary_en = ?,
                   summary_hi = ?,
                   summary_hinglish = ?,
                   keywords_json = ?,
                   internal_route = ?,
                   source_type = ?,
                   source_id = ?,
                   source_revision_id = ?,
                   client_authorization_id = ?,
                   version = version + 1,
                   current_revision_id = ?,
                   updated_by_identity_id = ?,
                   updated_by_actor = ?,
                   updated_at = ?
               WHERE id = ? AND version = ? AND status != 'archived'`
            )
            .bind(
              nextStatus,
              input.category,
              input.serviceSlug ?? null,
              input.title,
              input.summaryEn,
              input.summaryHi ?? null,
              input.summaryHinglish ?? null,
              keywordsJson,
              input.internalRoute ?? null,
              resolvedSourceType,
              resolvedSourceId,
              resolvedSourceRevisionId,
              resolvedClientAuthId,
              targetRevId,
              params.actor.identityId ?? null,
              params.actor.email,
              nowIso,
              params.entryId,
              input.expectedVersion
            );

      const revisionStmt = canUpdateInPlace
        ? d1
            .prepare(
              `UPDATE ai_knowledge_revisions
               SET title = ?, category = ?, service_slug = ?, summary_en = ?, summary_hi = ?, summary_hinglish = ?,
                   keywords_json = ?, internal_route = ?, source_type = ?, source_id = ?,
                   source_revision_id = ?, client_authorization_id = ?, change_summary = ?,
                   content_hash = ?, updated_at = ?
               WHERE id = ? AND entry_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
            )
            .bind(
              input.title,
              input.category,
              input.serviceSlug ?? null,
              input.summaryEn,
              input.summaryHi ?? null,
              input.summaryHinglish ?? null,
              keywordsJson,
              input.internalRoute ?? null,
              resolvedSourceType,
              resolvedSourceId,
              resolvedSourceRevisionId,
              resolvedClientAuthId,
              input.changeSummary,
              contentHash,
              nowIso,
              targetRevId,
              params.entryId
            )
        : d1
            .prepare(
              `INSERT INTO ai_knowledge_revisions (
                id, entry_id, revision_number, parent_revision_id,
                title, category, service_slug, summary_en, summary_hi, summary_hinglish,
                keywords_json, internal_route, source_type, source_id, source_revision_id,
                client_authorization_id, review_status, change_summary, content_hash,
                created_by_identity_id, created_by_actor, created_at, updated_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
              WHERE (SELECT changes()) = 1`
            )
            .bind(
              targetRevId,
              params.entryId,
              nextRevNum,
              parentRevId,
              input.title,
              input.category,
              input.serviceSlug ?? null,
              input.summaryEn,
              input.summaryHi ?? null,
              input.summaryHinglish ?? null,
              keywordsJson,
              input.internalRoute ?? null,
              resolvedSourceType,
              resolvedSourceId,
              resolvedSourceRevisionId,
              resolvedClientAuthId,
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
          eventCategory: 'assistant',
          eventType: canUpdateInPlace
            ? 'AI_KNOWLEDGE_DRAFT_UPDATED'
            : 'AI_KNOWLEDGE_DRAFT_CREATED',
          targetCategory: 'ai_knowledge_revision',
          targetId: `${params.entryId}:${targetRevId}`,
          metadata: {
            entryId: params.entryId,
            revisionId: targetRevId,
            revisionNumber: canUpdateInPlace ? currentRev.revisionNumber : nextRevNum,
            newVersion: input.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntryStmt, revisionStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update detected.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      const [revRow] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.id, targetRevId))
        .limit(1);

      return {
        ok: true,
        data: {
          entry: updated!.entry,
          revision: revRow!,
          createdNewRevision: !canUpdateInPlace,
        },
      };
    },

    async submitForReview(params: {
      entryId: string;
      revisionId?: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      const targetRevId = params.revisionId ?? detail.entry.currentRevisionId;
      if (!targetRevId) {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'No knowledge draft revision exists.' };
      }
      const [rev] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(
          and(
            eq(aiKnowledgeRevisions.id, targetRevId),
            eq(aiKnowledgeRevisions.entryId, params.entryId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target knowledge revision was not found.' };
      }
      if (rev.reviewStatus !== 'draft') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: `Knowledge revision in status '${rev.reviewStatus}' cannot be submitted for review.`,
        };
      }

      const nextStatus = detail.entry.status === 'published' ? 'published' : 'in_review';
      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM ai_knowledge_revisions WHERE id = ? AND entry_id = ? AND review_status = 'draft')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion,
          rev.id,
          params.entryId
        );

      const updateRev = d1
        .prepare(
          `UPDATE ai_knowledge_revisions
           SET review_status = 'submitted_for_review',
               submitted_by_identity_id = ?, submitted_by_actor = ?, submitted_at = ?, updated_at = ?
           WHERE id = ? AND entry_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.entryId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_REVIEW_SUBMITTED',
          targetCategory: 'ai_knowledge_revision',
          targetId: `${params.entryId}:${rev.id}`,
          metadata: {
            entryId: params.entryId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update detected.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      const [revRow] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { entry: updated!.entry, revision: revRow! } };
    },

    async approveRevision(params: {
      entryId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can approve knowledge revisions.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      const [rev] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(
          and(
            eq(aiKnowledgeRevisions.id, params.revisionId),
            eq(aiKnowledgeRevisions.entryId, params.entryId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target knowledge revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Knowledge revision must be submitted for review before Owner approval.',
        };
      }

      const nextStatus = detail.entry.status === 'published' ? 'published' : 'approved';
      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM ai_knowledge_revisions WHERE id = ? AND entry_id = ? AND review_status = 'submitted_for_review')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion,
          rev.id,
          params.entryId
        );

      const updateRev = d1
        .prepare(
          `UPDATE ai_knowledge_revisions
           SET review_status = 'approved',
               approved_by_identity_id = ?, approved_by_actor = ?, approved_at = ?, updated_at = ?
           WHERE id = ? AND entry_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.entryId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_APPROVED',
          targetCategory: 'ai_knowledge_revision',
          targetId: `${params.entryId}:${rev.id}`,
          metadata: {
            entryId: params.entryId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update prevented approval.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      const [revRow] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { entry: updated!.entry, revision: revRow! } };
    },

    async rejectRevision(params: {
      entryId: string;
      revisionId: string;
      expectedVersion: number;
      reason: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can reject knowledge revisions.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      const [rev] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(
          and(
            eq(aiKnowledgeRevisions.id, params.revisionId),
            eq(aiKnowledgeRevisions.entryId, params.entryId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target knowledge revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only submitted revisions can be rejected.' };
      }

      const nextStatus = detail.entry.status === 'published' ? 'published' : 'draft';
      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion
        );

      const updateRev = d1
        .prepare(
          `UPDATE ai_knowledge_revisions
           SET review_status = 'rejected',
               rejected_by_identity_id = ?, rejected_reason = ?, rejected_at = ?, updated_at = ?
           WHERE id = ? AND entry_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.reason,
          nowIso,
          nowIso,
          rev.id,
          params.entryId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_REJECTED',
          targetCategory: 'ai_knowledge_revision',
          targetId: `${params.entryId}:${rev.id}`,
          metadata: {
            entryId: params.entryId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update detected.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      const [revRow] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { entry: updated!.entry, revision: revRow! } };
    },

    async publishRevision(params: {
      entryId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can publish knowledge revisions.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      if (detail.entry.status === 'archived') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Archived entries cannot be published directly.' };
      }

      const [rev] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(
          and(
            eq(aiKnowledgeRevisions.id, params.revisionId),
            eq(aiKnowledgeRevisions.entryId, params.entryId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target knowledge revision was not found.' };
      }
      if (rev.reviewStatus !== 'approved') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner-approved knowledge revisions can be published.',
        };
      }

      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = 'published',
               category = ?,
               service_slug = ?,
               title = ?,
               summary_en = ?,
               summary_hi = ?,
               summary_hinglish = ?,
               keywords_json = ?,
               internal_route = ?,
               source_type = ?,
               source_id = ?,
               source_revision_id = ?,
               client_authorization_id = ?,
               version = version + 1,
               current_revision_id = ?,
               published_revision_id = ?,
               published_at = ?,
               unpublished_at = NULL,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ? AND status != 'archived'
             AND EXISTS (SELECT 1 FROM ai_knowledge_revisions WHERE id = ? AND entry_id = ? AND review_status = 'approved')`
        )
        .bind(
          rev.category,
          rev.serviceSlug,
          rev.title,
          rev.summaryEn,
          rev.summaryHi,
          rev.summaryHinglish,
          rev.keywordsJson,
          rev.internalRoute,
          rev.sourceType,
          rev.sourceId,
          rev.sourceRevisionId,
          rev.clientAuthorizationId,
          rev.id,
          rev.id,
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion,
          rev.id,
          params.entryId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_PUBLISHED',
          targetCategory: 'ai_knowledge',
          targetId: params.entryId,
          metadata: {
            entryId: params.entryId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update prevented publication.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      return { ok: true, data: { entry: updated!.entry, revision: updated!.publishedRevision! } };
    },

    async unpublish(params: {
      entryId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can unpublish knowledge entries.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      if (detail.entry.status !== 'published') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Knowledge entry is not currently published.' };
      }

      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = 'unpublished',
               version = version + 1,
               published_revision_id = NULL,
               unpublished_at = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ? AND status = 'published'`
        )
        .bind(
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_UNPUBLISHED',
          targetCategory: 'ai_knowledge',
          targetId: params.entryId,
          metadata: {
            entryId: params.entryId,
            previousPublishedRevisionId: detail.entry.publishedRevisionId,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update prevented unpublish.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      return { ok: true, data: { entry: updated!.entry } };
    },

    async archive(params: {
      entryId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can archive knowledge entries.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }
      if (detail.entry.status === 'archived') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Knowledge entry is already archived.' };
      }

      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = 'archived',
               version = version + 1,
               published_revision_id = NULL,
               archived_at = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ? AND status != 'archived'`
        )
        .bind(
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_ARCHIVED',
          targetCategory: 'ai_knowledge',
          targetId: params.entryId,
          metadata: {
            entryId: params.entryId,
            previousStatus: detail.entry.status,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update prevented archival.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      return { ok: true, data: { entry: updated!.entry } };
    },

    async restoreRevisionToDraft(params: {
      entryId: string;
      revisionNumber: number;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ entry: AiKnowledgeEntryRow; revision: AiKnowledgeRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.entryId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'AI knowledge entry was not found.' };
      }
      if (detail.entry.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.entry.version}.`,
        };
      }

      const [sourceRev] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(
          and(
            eq(aiKnowledgeRevisions.entryId, params.entryId),
            eq(aiKnowledgeRevisions.revisionNumber, params.revisionNumber)
          )
        )
        .limit(1);

      if (!sourceRev) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          message: 'Requested historical AI knowledge revision was not found.',
        };
      }

      const maxRevRow = await d1
        .prepare(
          'SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM ai_knowledge_revisions WHERE entry_id = ?'
        )
        .bind(params.entryId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const newRevId = crypto.randomUUID();
      const nextStatus = detail.entry.status === 'published' ? 'published' : 'draft';

      const updateEntry = d1
        .prepare(
          `UPDATE ai_knowledge_entries
           SET status = ?,
               version = version + 1,
               current_revision_id = ?,
               archived_at = NULL,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .bind(
          nextStatus,
          newRevId,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.entryId,
          params.expectedVersion
        );

      const insertRev = d1
        .prepare(
          `INSERT INTO ai_knowledge_revisions (
            id, entry_id, revision_number, parent_revision_id,
            title, category, service_slug, summary_en, summary_hi, summary_hinglish,
            keywords_json, internal_route, source_type, source_id, source_revision_id,
            client_authorization_id, review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
          WHERE (SELECT changes()) = 1`
        )
        .bind(
          newRevId,
          params.entryId,
          nextRevNum,
          sourceRev.id,
          sourceRev.title,
          sourceRev.category,
          sourceRev.serviceSlug,
          sourceRev.summaryEn,
          sourceRev.summaryHi,
          sourceRev.summaryHinglish,
          sourceRev.keywordsJson,
          sourceRev.internalRoute,
          sourceRev.sourceType,
          sourceRev.sourceId,
          sourceRev.sourceRevisionId,
          sourceRev.clientAuthorizationId,
          `Restored draft from AI knowledge revision v${sourceRev.revisionNumber} (requires approval)`,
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
          eventCategory: 'assistant',
          eventType: 'AI_KNOWLEDGE_REVISION_RESTORED',
          targetCategory: 'ai_knowledge_revision',
          targetId: `${params.entryId}:${newRevId}`,
          metadata: {
            entryId: params.entryId,
            restoredFromRevisionNumber: sourceRev.revisionNumber,
            newRevisionNumber: nextRevNum,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateEntry, insertRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent knowledge update detected.' };
      }

      const updated = await this.getAdminDetail(params.entryId);
      const [revRow] = await db
        .select()
        .from(aiKnowledgeRevisions)
        .where(eq(aiKnowledgeRevisions.id, newRevId))
        .limit(1);

      return { ok: true, data: { entry: updated!.entry, revision: revRow! } };
    },
  };
}
