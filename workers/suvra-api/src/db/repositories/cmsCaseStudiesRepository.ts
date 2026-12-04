import { and, desc, eq, isNull, or, gt } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';
import {
  computeContentHash,
  CreateCaseStudyPayloadSchema,
  CreateClientAuthorizationSchema,
  deriveCaseStudyCanonicalPath,
  getDisplayLabelForClassification,
  RevokeClientAuthorizationSchema,
  UpdateCaseStudyDraftPayloadSchema,
} from '../../lib/cms/contentValidation';
import {
  buildConditionalAuditInsertStatement,
  buildDirectAuditInsertStatement,
  createPublicationService,
  type AuditActorContext,
} from '../../lib/cms/publicationService';
import {
  buildPublicMediaProjection,
  validateMediaAssetForCmsBinding,
} from '../../lib/media/cmsMediaBinding';
import type { SuvraDatabase } from '../client';
import {
  type CaseStudyCategory,
  type CmsResourceStatus,
} from '../constants';
import {
  clientAuthorizations,
  cmsCaseStudies,
  cmsCaseStudyRevisions,
  mediaAssets,
} from '../schema';
import type {
  ClientAuthorizationRow,
  CmsCaseStudyRevisionRow,
  CmsCaseStudyRow,
  PaginatedResult,
  PublicSafeCaseStudyDetail,
  PublicSafeCaseStudyListItem,
} from '../types';
import { clampPagination } from './enquiriesRepository';
import type { WorkflowOutcome } from './pricingRepository';

export interface AdminCaseStudyDetail {
  caseStudy: CmsCaseStudyRow;
  currentRevision: CmsCaseStudyRevisionRow | null;
  publishedRevision: CmsCaseStudyRevisionRow | null;
  authorizations: ClientAuthorizationRow[];
}

export interface AdminCaseStudyListItem {
  caseStudy: CmsCaseStudyRow;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    displayLabel: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export function createCmsCaseStudiesRepository(db: SuvraDatabase, d1: D1Database) {
  const mediaClientAuthorizations = alias(clientAuthorizations, 'media_client_auth');

  return {
    async listPublicPublished(params?: {
      category?: CaseStudyCategory;
      limit?: number;
      offset?: number;
      nowIso?: string;
    }): Promise<PaginatedResult<PublicSafeCaseStudyListItem>> {
      const nowIso = params?.nowIso ?? new Date().toISOString();
      const { limit, offset } = clampPagination(params?.limit ?? 20, params?.offset ?? 0);
      const categoryCondition = params?.category
        ? eq(cmsCaseStudyRevisions.category, params.category)
        : undefined;

      const rows = await db
        .select({
          slug: cmsCaseStudies.slug,
          projectClassification: cmsCaseStudies.projectClassification,
          isConcept: cmsCaseStudies.isConcept,
          publishedAt: cmsCaseStudies.publishedAt,
          updatedAt: cmsCaseStudies.updatedAt,
          title: cmsCaseStudyRevisions.title,
          category: cmsCaseStudyRevisions.category,
          displayLabel: cmsCaseStudyRevisions.displayLabel,
          summary: cmsCaseStudyRevisions.summary,
          stackJson: cmsCaseStudyRevisions.stackJson,
          seoTitle: cmsCaseStudyRevisions.seoTitle,
          seoDescription: cmsCaseStudyRevisions.seoDescription,
          canonicalPath: cmsCaseStudyRevisions.canonicalPath,
          authStatus: clientAuthorizations.verificationStatus,
          authExpiresAt: clientAuthorizations.expiresAt,
          mediaId: mediaAssets.id,
          mediaBucketScope: mediaAssets.bucketScope,
          mediaLifecycleStatus: mediaAssets.lifecycleStatus,
          mediaValidationStatus: mediaAssets.validationStatus,
          mediaScreeningStatus: mediaAssets.screeningStatus,
          mediaSniffedMimeType: mediaAssets.sniffedMimeType,
          mediaWidth: mediaAssets.width,
          mediaHeight: mediaAssets.height,
          mediaAltText: mediaAssets.altText,
          mediaCaption: mediaAssets.caption,
          mediaIsClientAuthorizedProject: mediaAssets.isClientAuthorizedProject,
          mediaClientAuthStatus: mediaClientAuthorizations.verificationStatus,
          mediaClientAuthExpiresAt: mediaClientAuthorizations.expiresAt,
        })
        .from(cmsCaseStudies)
        .innerJoin(
          cmsCaseStudyRevisions,
          eq(cmsCaseStudyRevisions.id, cmsCaseStudies.publishedRevisionId)
        )
        .leftJoin(
          clientAuthorizations,
          eq(clientAuthorizations.id, cmsCaseStudyRevisions.clientAuthorizationId)
        )
        .leftJoin(mediaAssets, eq(mediaAssets.id, cmsCaseStudyRevisions.mediaAssetId))
        .leftJoin(
          mediaClientAuthorizations,
          eq(mediaClientAuthorizations.id, mediaAssets.clientAuthorizationId)
        )
        .where(
          and(
            eq(cmsCaseStudies.status, 'published'),
            eq(cmsCaseStudyRevisions.reviewStatus, 'approved'),
            categoryCondition,
            or(
              eq(cmsCaseStudies.isConcept, 1),
              and(
                eq(cmsCaseStudies.isConcept, 0),
                eq(clientAuthorizations.verificationStatus, 'verified'),
                or(
                  isNull(clientAuthorizations.expiresAt),
                  gt(clientAuthorizations.expiresAt, nowIso)
                )
              )
            )
          )
        )
        .orderBy(desc(cmsCaseStudies.publishedAt), desc(cmsCaseStudies.createdAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      return {
        items: rows.slice(0, limit).map((row) => {
          const media = buildPublicMediaProjection(row, nowIso);
          return {
            slug: row.slug,
            title: row.title,
            category: row.category,
            projectClassification: row.projectClassification,
            isConcept: row.isConcept === 1,
            label:
              row.isConcept === 1
                ? row.displayLabel === 'Architecture Blueprint'
                  ? 'Architecture Blueprint'
                  : 'Concept Demonstration'
                : 'Authorized Client Project',
            summary: row.summary,
            stack: JSON.parse(row.stackJson) as string[],
            mediaAssetId: media ? media.assetId : null,
            media,
            publishedAt: row.publishedAt ?? row.updatedAt,
            updatedAt: row.updatedAt,
            canonicalPath: row.canonicalPath,
            seoTitle: row.seoTitle,
            seoDescription: row.seoDescription,
          };
        }),
        limit,
        offset,
        hasMore,
      };
    },

    async getPublicPublishedBySlug(
      slug: string,
      nowIso = new Date().toISOString()
    ): Promise<PublicSafeCaseStudyDetail | null> {
      const [row] = await db
        .select({
          slug: cmsCaseStudies.slug,
          projectClassification: cmsCaseStudies.projectClassification,
          isConcept: cmsCaseStudies.isConcept,
          publishedAt: cmsCaseStudies.publishedAt,
          updatedAt: cmsCaseStudies.updatedAt,
          title: cmsCaseStudyRevisions.title,
          category: cmsCaseStudyRevisions.category,
          displayLabel: cmsCaseStudyRevisions.displayLabel,
          summary: cmsCaseStudyRevisions.summary,
          challenge: cmsCaseStudyRevisions.challenge,
          approach: cmsCaseStudyRevisions.approach,
          implementationJson: cmsCaseStudyRevisions.implementationJson,
          intendedOutcomesJson: cmsCaseStudyRevisions.intendedOutcomesJson,
          stackJson: cmsCaseStudyRevisions.stackJson,
          mediaRef: cmsCaseStudyRevisions.mediaRef,
          seoTitle: cmsCaseStudyRevisions.seoTitle,
          seoDescription: cmsCaseStudyRevisions.seoDescription,
          canonicalPath: cmsCaseStudyRevisions.canonicalPath,
          noindex: cmsCaseStudyRevisions.noindex,
          mediaId: mediaAssets.id,
          mediaBucketScope: mediaAssets.bucketScope,
          mediaLifecycleStatus: mediaAssets.lifecycleStatus,
          mediaValidationStatus: mediaAssets.validationStatus,
          mediaScreeningStatus: mediaAssets.screeningStatus,
          mediaSniffedMimeType: mediaAssets.sniffedMimeType,
          mediaWidth: mediaAssets.width,
          mediaHeight: mediaAssets.height,
          mediaAltText: mediaAssets.altText,
          mediaCaption: mediaAssets.caption,
          mediaIsClientAuthorizedProject: mediaAssets.isClientAuthorizedProject,
          mediaClientAuthStatus: mediaClientAuthorizations.verificationStatus,
          mediaClientAuthExpiresAt: mediaClientAuthorizations.expiresAt,
        })
        .from(cmsCaseStudies)
        .innerJoin(
          cmsCaseStudyRevisions,
          eq(cmsCaseStudyRevisions.id, cmsCaseStudies.publishedRevisionId)
        )
        .leftJoin(
          clientAuthorizations,
          eq(clientAuthorizations.id, cmsCaseStudyRevisions.clientAuthorizationId)
        )
        .leftJoin(mediaAssets, eq(mediaAssets.id, cmsCaseStudyRevisions.mediaAssetId))
        .leftJoin(
          mediaClientAuthorizations,
          eq(mediaClientAuthorizations.id, mediaAssets.clientAuthorizationId)
        )
        .where(
          and(
            eq(cmsCaseStudies.slug, slug),
            eq(cmsCaseStudies.status, 'published'),
            eq(cmsCaseStudyRevisions.reviewStatus, 'approved'),
            or(
              eq(cmsCaseStudies.isConcept, 1),
              and(
                eq(cmsCaseStudies.isConcept, 0),
                eq(clientAuthorizations.verificationStatus, 'verified'),
                or(
                  isNull(clientAuthorizations.expiresAt),
                  gt(clientAuthorizations.expiresAt, nowIso)
                )
              )
            )
          )
        )
        .limit(1);

      if (!row) return null;
      const media = buildPublicMediaProjection(row, nowIso);

      return {
        slug: row.slug,
        title: row.title,
        category: row.category,
        projectClassification: row.projectClassification,
        isConcept: row.isConcept === 1,
        label:
          row.isConcept === 1
            ? row.displayLabel === 'Architecture Blueprint'
              ? 'Architecture Blueprint'
              : 'Concept Demonstration'
            : 'Authorized Client Project',
        summary: row.summary,
        challenge: row.challenge,
        approach: row.approach,
        implementation: JSON.parse(row.implementationJson) as string[],
        intendedOutcomes: JSON.parse(row.intendedOutcomesJson) as string[],
        stack: JSON.parse(row.stackJson) as string[],
        mediaRef: row.mediaRef,
        mediaAssetId: media ? media.assetId : null,
        media,
        publishedAt: row.publishedAt ?? row.updatedAt,
        updatedAt: row.updatedAt,
        canonicalPath: row.canonicalPath,
        seoTitle: row.seoTitle,
        seoDescription: row.seoDescription,
        noindex: row.noindex === 1,
      };
    },

    async listForAdmin(params?: {
      status?: CmsResourceStatus;
      limit?: number;
      offset?: number;
    }): Promise<PaginatedResult<AdminCaseStudyListItem>> {
      const { limit, offset } = clampPagination(params?.limit ?? 25, params?.offset ?? 0);
      const condition = params?.status ? eq(cmsCaseStudies.status, params.status) : undefined;

      const rows = await db
        .select({
          caseStudy: cmsCaseStudies,
          revId: cmsCaseStudyRevisions.id,
          revNum: cmsCaseStudyRevisions.revisionNumber,
          revTitle: cmsCaseStudyRevisions.title,
          revCategory: cmsCaseStudyRevisions.category,
          revLabel: cmsCaseStudyRevisions.displayLabel,
          revReviewStatus: cmsCaseStudyRevisions.reviewStatus,
          revUpdatedAt: cmsCaseStudyRevisions.updatedAt,
        })
        .from(cmsCaseStudies)
        .leftJoin(
          cmsCaseStudyRevisions,
          eq(cmsCaseStudyRevisions.id, cmsCaseStudies.currentRevisionId)
        )
        .where(condition)
        .orderBy(desc(cmsCaseStudies.updatedAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      return {
        items: rows.slice(0, limit).map((r) => ({
          caseStudy: r.caseStudy,
          currentRevision: r.revId
            ? {
                id: r.revId,
                revisionNumber: r.revNum!,
                title: r.revTitle!,
                category: r.revCategory!,
                displayLabel: r.revLabel!,
                reviewStatus: r.revReviewStatus!,
                updatedAt: r.revUpdatedAt!,
              }
            : null,
        })),
        limit,
        offset,
        hasMore,
      };
    },

    async getAdminDetail(caseStudyId: string): Promise<AdminCaseStudyDetail | null> {
      const [caseStudy] = await db
        .select()
        .from(cmsCaseStudies)
        .where(eq(cmsCaseStudies.id, caseStudyId))
        .limit(1);

      if (!caseStudy) return null;

      let currentRevision: CmsCaseStudyRevisionRow | null = null;
      if (caseStudy.currentRevisionId) {
        const [rev] = await db
          .select()
          .from(cmsCaseStudyRevisions)
          .where(eq(cmsCaseStudyRevisions.id, caseStudy.currentRevisionId))
          .limit(1);
        currentRevision = rev ?? null;
      }

      let publishedRevision: CmsCaseStudyRevisionRow | null = null;
      if (caseStudy.publishedRevisionId) {
        const [rev] = await db
          .select()
          .from(cmsCaseStudyRevisions)
          .where(eq(cmsCaseStudyRevisions.id, caseStudy.publishedRevisionId))
          .limit(1);
        publishedRevision = rev ?? null;
      }

      const authorizations = await db
        .select()
        .from(clientAuthorizations)
        .where(eq(clientAuthorizations.caseStudyId, caseStudyId))
        .orderBy(desc(clientAuthorizations.createdAt))
        .limit(20);

      return { caseStudy, currentRevision, publishedRevision, authorizations };
    },

    async listRevisions(
      caseStudyId: string,
      limit = 25,
      offset = 0
    ): Promise<PaginatedResult<CmsCaseStudyRevisionRow>> {
      const { limit: safeLimit, offset: safeOffset } = clampPagination(limit, offset);
      const rows = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.caseStudyId, caseStudyId))
        .orderBy(desc(cmsCaseStudyRevisions.revisionNumber))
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
      rawInput: z.input<typeof CreateCaseStudyPayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      | { ok: true; data: { caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow } }
      | { ok: false; code: 'CONFLICT' | 'PRECONDITION_FAILED'; message: string }
    > {
      const input = CreateCaseStudyPayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const existing = await db
        .select({ id: cmsCaseStudies.id })
        .from(cmsCaseStudies)
        .where(eq(cmsCaseStudies.slug, input.slug))
        .limit(1);

      if (existing.length > 0) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: `A case study with slug '${input.slug}' already exists.`,
        };
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: input.mediaAssetId,
        stage: 'draft',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      const caseStudyId = crypto.randomUUID();
      const revisionId = crypto.randomUUID();
      const isConcept = input.projectClassification !== 'authorized_client_project';
      const displayLabel = getDisplayLabelForClassification(input.projectClassification);
      const canonicalPath = deriveCaseStudyCanonicalPath(input.slug);

      // An Editor cannot self-attach an arbitrary client authorization ID during draft creation;
      // only Owner-verified client_authorization records on this caseStudyId apply later.
      const boundClientAuthId =
        params.actor.role === 'owner' && !isConcept ? (input.clientAuthorizationId ?? null) : null;

      const contentHash = await computeContentHash({
        slug: input.slug,
        title: input.title,
        category: input.category,
        projectClassification: input.projectClassification,
        displayLabel,
        summary: input.summary,
        challenge: input.challenge,
        approach: input.approach,
        implementation: input.implementation,
        intendedOutcomes: input.intendedOutcomes,
        stack: input.stack,
        mediaRef: input.mediaRef ?? null,
        mediaAssetId: input.mediaAssetId ?? null,
        clientAuthorizationId: boundClientAuthId,
        seoTitle: input.seoTitle,
        seoDescription: input.seoDescription,
        canonicalPath,
        noindex: input.noindex,
      });

      const insertCs = d1
        .prepare(
          `INSERT INTO cms_case_studies (
            id, slug, status, project_classification, is_concept, version, current_revision_id,
            created_by_identity_id, created_by_actor, updated_by_identity_id, updated_by_actor,
            created_at, updated_at
          ) VALUES (?, ?, 'draft', ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          caseStudyId,
          input.slug,
          input.projectClassification,
          isConcept ? 1 : 0,
          revisionId,
          params.actor.identityId ?? null,
          params.actor.email,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso
        );

      const insertRev = d1
        .prepare(
          `INSERT INTO cms_case_study_revisions (
            id, case_study_id, revision_number, parent_revision_id,
            title, category, display_label, summary, challenge, approach,
            implementation_json, intended_outcomes_json, stack_json, media_ref, media_asset_id,
            client_authorization_id, seo_title, seo_description, canonical_path, noindex,
            review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          revisionId,
          caseStudyId,
          input.title,
          input.category,
          displayLabel,
          input.summary,
          input.challenge,
          input.approach,
          JSON.stringify(input.implementation),
          JSON.stringify(input.intendedOutcomes),
          JSON.stringify(input.stack),
          input.mediaRef ?? null,
          input.mediaAssetId ?? null,
          boundClientAuthId,
          input.seoTitle,
          input.seoDescription,
          canonicalPath,
          input.noindex ? 1 : 0,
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
          eventCategory: 'cms',
          eventType: 'CONTENT_DRAFT_CREATED',
          targetCategory: 'case_study',
          targetId: caseStudyId,
          metadata: {
            slug: input.slug,
            classification: input.projectClassification,
            isConcept,
            revisionId,
            revisionNumber: 1,
          },
        },
        nowIso
      );

      await d1.batch([insertCs, insertRev, auditStmt]);

      const detail = await this.getAdminDetail(caseStudyId);
      return {
        ok: true,
        data: { caseStudy: detail!.caseStudy, revision: detail!.currentRevision! },
      };
    },

    async saveDraftRevision(params: {
      caseStudyId: string;
      rawInput: z.input<typeof UpdateCaseStudyDraftPayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      WorkflowOutcome<{
        caseStudy: CmsCaseStudyRow;
        revision: CmsCaseStudyRevisionRow;
        createdNewRevision: boolean;
      }>
    > {
      const input = UpdateCaseStudyDraftPayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.status === 'archived') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Archived case studies must restore a revision before editing drafts.',
        };
      }
      if (detail.caseStudy.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${input.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }

      const isConcept = input.projectClassification !== 'authorized_client_project';
      const displayLabel = getDisplayLabelForClassification(input.projectClassification);
      const canonicalPath = deriveCaseStudyCanonicalPath(detail.caseStudy.slug);

      let boundClientAuthId: string | null = null;
      if (!isConcept && input.clientAuthorizationId) {
        if (params.actor.role !== 'owner') {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Only Owner role can bind verified client authorization records.',
          };
        }
        const [authRow] = await db
          .select()
          .from(clientAuthorizations)
          .where(
            and(
              eq(clientAuthorizations.id, input.clientAuthorizationId),
              eq(clientAuthorizations.caseStudyId, params.caseStudyId)
            )
          )
          .limit(1);
        if (!authRow) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Referenced client authorization does not belong to this case study.',
          };
        }
        boundClientAuthId = authRow.id;
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: input.mediaAssetId,
        stage: 'draft',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      const contentHash = await computeContentHash({
        slug: detail.caseStudy.slug,
        title: input.title,
        category: input.category,
        projectClassification: input.projectClassification,
        displayLabel,
        summary: input.summary,
        challenge: input.challenge,
        approach: input.approach,
        implementation: input.implementation,
        intendedOutcomes: input.intendedOutcomes,
        stack: input.stack,
        mediaRef: input.mediaRef ?? null,
        mediaAssetId: input.mediaAssetId ?? null,
        clientAuthorizationId: boundClientAuthId,
        seoTitle: input.seoTitle,
        seoDescription: input.seoDescription,
        canonicalPath,
        noindex: input.noindex,
      });

      const currentRev = detail.currentRevision;
      const canUpdateInPlace =
        currentRev !== null &&
        currentRev.reviewStatus === 'draft' &&
        detail.caseStudy.publishedRevisionId !== currentRev.id;

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM cms_case_study_revisions WHERE case_study_id = ?')
        .bind(params.caseStudyId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const targetRevId = canUpdateInPlace ? currentRev.id : crypto.randomUUID();
      const parentRevId = canUpdateInPlace
        ? currentRev.parentRevisionId
        : (currentRev?.id ?? detail.caseStudy.publishedRevisionId ?? null);

      const nextStatus = detail.caseStudy.status === 'published' ? 'published' : 'draft';
      // Preserve live published classification when currently published; allow change if not published
      const nextClassification =
        detail.caseStudy.status === 'published'
          ? detail.caseStudy.projectClassification
          : input.projectClassification;
      const nextIsConcept = nextClassification !== 'authorized_client_project' ? 1 : 0;

      const updateCsStmt = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = ?,
               project_classification = ?,
               is_concept = ?,
               version = version + 1,
               current_revision_id = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND version = ? AND status != 'archived'`
        )
        .bind(
          nextStatus,
          nextClassification,
          nextIsConcept,
          targetRevId,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.caseStudyId,
          input.expectedVersion
        );

      const revisionStmt = canUpdateInPlace
        ? d1
            .prepare(
              `UPDATE cms_case_study_revisions
               SET title = ?, category = ?, display_label = ?, summary = ?, challenge = ?, approach = ?,
                   implementation_json = ?, intended_outcomes_json = ?, stack_json = ?, media_ref = ?,
                   media_asset_id = ?, client_authorization_id = ?, seo_title = ?, seo_description = ?, canonical_path = ?,
                   noindex = ?, change_summary = ?, content_hash = ?, updated_at = ?
               WHERE id = ? AND case_study_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
            )
            .bind(
              input.title,
              input.category,
              displayLabel,
              input.summary,
              input.challenge,
              input.approach,
              JSON.stringify(input.implementation),
              JSON.stringify(input.intendedOutcomes),
              JSON.stringify(input.stack),
              input.mediaRef ?? null,
              input.mediaAssetId ?? null,
              boundClientAuthId,
              input.seoTitle,
              input.seoDescription,
              canonicalPath,
              input.noindex ? 1 : 0,
              input.changeSummary,
              contentHash,
              nowIso,
              targetRevId,
              params.caseStudyId
            )
        : d1
            .prepare(
              `INSERT INTO cms_case_study_revisions (
                id, case_study_id, revision_number, parent_revision_id,
                title, category, display_label, summary, challenge, approach,
                implementation_json, intended_outcomes_json, stack_json, media_ref, media_asset_id,
                client_authorization_id, seo_title, seo_description, canonical_path, noindex,
                review_status, change_summary, content_hash,
                created_by_identity_id, created_by_actor, created_at, updated_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
              WHERE (SELECT changes()) = 1`
            )
            .bind(
              targetRevId,
              params.caseStudyId,
              nextRevNum,
              parentRevId,
              input.title,
              input.category,
              displayLabel,
              input.summary,
              input.challenge,
              input.approach,
              JSON.stringify(input.implementation),
              JSON.stringify(input.intendedOutcomes),
              JSON.stringify(input.stack),
              input.mediaRef ?? null,
              input.mediaAssetId ?? null,
              boundClientAuthId,
              input.seoTitle,
              input.seoDescription,
              canonicalPath,
              input.noindex ? 1 : 0,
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
          eventCategory: 'cms',
          eventType: canUpdateInPlace ? 'CONTENT_DRAFT_UPDATED' : 'CONTENT_DRAFT_CREATED',
          targetCategory: 'case_study_revision',
          targetId: `${params.caseStudyId}:${targetRevId}`,
          metadata: {
            caseStudyId: params.caseStudyId,
            revisionId: targetRevId,
            revisionNumber: canUpdateInPlace ? currentRev.revisionNumber : nextRevNum,
            newVersion: input.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCsStmt, revisionStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update detected.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      const [revRow] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.id, targetRevId))
        .limit(1);

      return {
        ok: true,
        data: {
          caseStudy: updated!.caseStudy,
          revision: revRow!,
          createdNewRevision: !canUpdateInPlace,
        },
      };
    },

    async submitForReview(params: {
      caseStudyId: string;
      revisionId?: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }

      const targetRevId = params.revisionId ?? detail.caseStudy.currentRevisionId;
      if (!targetRevId) {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'No case study draft revision exists.' };
      }

      const [rev] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(
          and(
            eq(cmsCaseStudyRevisions.id, targetRevId),
            eq(cmsCaseStudyRevisions.caseStudyId, params.caseStudyId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target case study revision was not found.' };
      }
      if (rev.reviewStatus !== 'draft') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: `Case study revision in status '${rev.reviewStatus}' cannot be submitted for review.`,
        };
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: rev.mediaAssetId,
        stage: 'draft',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      const nextStatus = detail.caseStudy.status === 'published' ? 'published' : 'in_review';
      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM cms_case_study_revisions WHERE id = ? AND case_study_id = ? AND review_status = 'draft')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.caseStudyId,
          params.expectedVersion,
          rev.id,
          params.caseStudyId
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_case_study_revisions
           SET review_status = 'submitted_for_review',
               submitted_by_identity_id = ?, submitted_by_actor = ?, submitted_at = ?, updated_at = ?
           WHERE id = ? AND case_study_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.caseStudyId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_REVIEW_SUBMITTED',
          targetCategory: 'case_study_revision',
          targetId: `${params.caseStudyId}:${rev.id}`,
          metadata: {
            caseStudyId: params.caseStudyId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update detected.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      const [revRow] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { caseStudy: updated!.caseStudy, revision: revRow! } };
    },

    async approveRevision(params: {
      caseStudyId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can approve case studies.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }

      const [rev] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(
          and(
            eq(cmsCaseStudyRevisions.id, params.revisionId),
            eq(cmsCaseStudyRevisions.caseStudyId, params.caseStudyId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target case study revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Case study revision must be submitted for review before Owner approval.',
        };
      }

      const mediaCheck = await validateMediaAssetForCmsBinding(d1, {
        mediaAssetId: rev.mediaAssetId,
        stage: 'approve',
        nowIso,
      });
      if (!mediaCheck.ok) {
        return mediaCheck;
      }

      // Real client work cannot be approved without an active verified client authorization.
      if (detail.caseStudy.projectClassification === 'authorized_client_project' || detail.caseStudy.isConcept === 0) {
        if (!rev.clientAuthorizationId) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Real client case studies require a verified client authorization record before approval.',
          };
        }
        const [auth] = await db
          .select()
          .from(clientAuthorizations)
          .where(
            and(
              eq(clientAuthorizations.id, rev.clientAuthorizationId),
              eq(clientAuthorizations.caseStudyId, params.caseStudyId)
            )
          )
          .limit(1);
        if (!auth || auth.verificationStatus !== 'verified') {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Referenced client authorization record is not verified.',
          };
        }
        if (auth.expiresAt && auth.expiresAt <= nowIso) {
          return {
            ok: false,
            code: 'PRECONDITION_FAILED',
            message: 'Referenced client authorization has expired.',
          };
        }
      }

      const nextStatus = detail.caseStudy.status === 'published' ? 'published' : 'approved';
      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM cms_case_study_revisions WHERE id = ? AND case_study_id = ? AND review_status = 'submitted_for_review')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.caseStudyId,
          params.expectedVersion,
          rev.id,
          params.caseStudyId
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_case_study_revisions
           SET review_status = 'approved',
               approved_by_identity_id = ?, approved_by_actor = ?, approved_at = ?, updated_at = ?
           WHERE id = ? AND case_study_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.caseStudyId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_APPROVED',
          targetCategory: 'case_study_revision',
          targetId: `${params.caseStudyId}:${rev.id}`,
          metadata: {
            caseStudyId: params.caseStudyId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update prevented approval.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      const [revRow] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { caseStudy: updated!.caseStudy, revision: revRow! } };
    },

    async rejectRevision(params: {
      caseStudyId: string;
      revisionId: string;
      expectedVersion: number;
      reason: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can reject case studies.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }

      const [rev] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(
          and(
            eq(cmsCaseStudyRevisions.id, params.revisionId),
            eq(cmsCaseStudyRevisions.caseStudyId, params.caseStudyId)
          )
        )
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target case study revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only submitted revisions can be rejected.' };
      }

      const nextStatus = detail.caseStudy.status === 'published' ? 'published' : 'draft';
      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.caseStudyId,
          params.expectedVersion
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_case_study_revisions
           SET review_status = 'rejected',
               rejected_by_identity_id = ?, rejected_reason = ?, rejected_at = ?, updated_at = ?
           WHERE id = ? AND case_study_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.reason,
          nowIso,
          nowIso,
          rev.id,
          params.caseStudyId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_REJECTED',
          targetCategory: 'case_study_revision',
          targetId: `${params.caseStudyId}:${rev.id}`,
          metadata: {
            caseStudyId: params.caseStudyId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update detected.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      const [revRow] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { caseStudy: updated!.caseStudy, revision: revRow! } };
    },

    async publishRevision(params: {
      caseStudyId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow }>> {
      const pubService = createPublicationService(d1, db);
      const outcome = await pubService.publishApprovedCaseStudyRevision(params);
      if (!outcome.ok) {
        return {
          ok: false,
          code: outcome.code === 'DB_ERROR' ? 'PRECONDITION_FAILED' : (outcome.code ?? 'PRECONDITION_FAILED'),
          message: outcome.message ?? 'Case study publication failed.',
        };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      return {
        ok: true,
        data: { caseStudy: updated!.caseStudy, revision: updated!.publishedRevision! },
      };
    },

    async unpublish(params: {
      caseStudyId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can unpublish case studies.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }
      if (detail.caseStudy.status !== 'published') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Case study is not currently published.' };
      }

      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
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
          params.caseStudyId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_UNPUBLISHED',
          targetCategory: 'case_study',
          targetId: params.caseStudyId,
          metadata: {
            caseStudyId: params.caseStudyId,
            previousPublishedRevisionId: detail.caseStudy.publishedRevisionId,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update prevented unpublish.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      return { ok: true, data: { caseStudy: updated!.caseStudy } };
    },

    async archive(params: {
      caseStudyId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can archive case studies.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }
      if (detail.caseStudy.status === 'archived') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Case study is already archived.' };
      }

      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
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
          params.caseStudyId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_ARCHIVED',
          targetCategory: 'case_study',
          targetId: params.caseStudyId,
          metadata: {
            caseStudyId: params.caseStudyId,
            previousStatus: detail.caseStudy.status,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update prevented archival.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      return { ok: true, data: { caseStudy: updated!.caseStudy } };
    },

    async restoreRevisionToDraft(params: {
      caseStudyId: string;
      revisionNumber: number;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ caseStudy: CmsCaseStudyRow; revision: CmsCaseStudyRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.caseStudyId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }
      if (detail.caseStudy.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.caseStudy.version}.`,
        };
      }

      const [sourceRev] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(
          and(
            eq(cmsCaseStudyRevisions.caseStudyId, params.caseStudyId),
            eq(cmsCaseStudyRevisions.revisionNumber, params.revisionNumber)
          )
        )
        .limit(1);

      if (!sourceRev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Requested historical case study revision was not found.' };
      }

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM cms_case_study_revisions WHERE case_study_id = ?')
        .bind(params.caseStudyId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const newRevId = crypto.randomUUID();
      const nextStatus = detail.caseStudy.status === 'published' ? 'published' : 'draft';

      const updateCs = d1
        .prepare(
          `UPDATE cms_case_studies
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
          params.caseStudyId,
          params.expectedVersion
        );

      const insertRev = d1
        .prepare(
          `INSERT INTO cms_case_study_revisions (
            id, case_study_id, revision_number, parent_revision_id,
            title, category, display_label, summary, challenge, approach,
            implementation_json, intended_outcomes_json, stack_json, media_ref, media_asset_id,
            client_authorization_id, seo_title, seo_description, canonical_path, noindex,
            review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
          WHERE (SELECT changes()) = 1`
        )
        .bind(
          newRevId,
          params.caseStudyId,
          nextRevNum,
          sourceRev.id,
          sourceRev.title,
          sourceRev.category,
          sourceRev.displayLabel,
          sourceRev.summary,
          sourceRev.challenge,
          sourceRev.approach,
          sourceRev.implementationJson,
          sourceRev.intendedOutcomesJson,
          sourceRev.stackJson,
          sourceRev.mediaRef,
          sourceRev.mediaAssetId,
          sourceRev.clientAuthorizationId,
          sourceRev.seoTitle,
          sourceRev.seoDescription,
          sourceRev.canonicalPath,
          sourceRev.noindex,
          `Restored draft from case study revision v${sourceRev.revisionNumber} (requires approval)`,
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
          eventCategory: 'cms',
          eventType: 'CONTENT_REVISION_RESTORED',
          targetCategory: 'case_study_revision',
          targetId: `${params.caseStudyId}:${newRevId}`,
          metadata: {
            caseStudyId: params.caseStudyId,
            restoredFromRevisionNumber: sourceRev.revisionNumber,
            newRevisionNumber: nextRevNum,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateCs, insertRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent case study update prevented restore.' };
      }

      const updated = await this.getAdminDetail(params.caseStudyId);
      const [restoredRev] = await db
        .select()
        .from(cmsCaseStudyRevisions)
        .where(eq(cmsCaseStudyRevisions.id, newRevId))
        .limit(1);

      return { ok: true, data: { caseStudy: updated!.caseStudy, revision: restoredRev! } };
    },

    async createClientAuthorization(params: {
      caseStudyId: string;
      rawInput: z.input<typeof CreateClientAuthorizationSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ authorization: ClientAuthorizationRow }>> {
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can register or verify client authorization records.',
        };
      }
      const input = CreateClientAuthorizationSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const [cs] = await db
        .select()
        .from(cmsCaseStudies)
        .where(eq(cmsCaseStudies.id, params.caseStudyId))
        .limit(1);

      if (!cs) {
        return { ok: false, code: 'NOT_FOUND', message: 'Case study was not found.' };
      }

      const authId = crypto.randomUUID();
      const status = input.verifyImmediately ? 'verified' : 'pending';

      const insertAuth = d1
        .prepare(
          `INSERT INTO client_authorizations (
            id, case_study_id, client_reference, authorization_scope,
            verification_status, verified_by_identity_id, verified_by_actor, verified_at,
            expires_at, internal_evidence_ref, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          authId,
          params.caseStudyId,
          input.clientReference,
          input.authorizationScope,
          status,
          status === 'verified' ? (params.actor.identityId ?? null) : null,
          status === 'verified' ? params.actor.email : null,
          status === 'verified' ? nowIso : null,
          input.expiresAt ?? null,
          input.internalEvidenceRef,
          nowIso,
          nowIso
        );

      const auditStmt = buildDirectAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: status === 'verified' ? 'CLIENT_AUTHORIZATION_VERIFIED' : 'CLIENT_AUTHORIZATION_CREATED',
          targetCategory: 'client_authorization',
          targetId: authId,
          metadata: {
            caseStudyId: params.caseStudyId,
            verificationStatus: status,
          },
        },
        nowIso
      );

      await d1.batch([insertAuth, auditStmt]);

      const [created] = await db
        .select()
        .from(clientAuthorizations)
        .where(eq(clientAuthorizations.id, authId))
        .limit(1);

      return { ok: true, data: { authorization: created! } };
    },

    async revokeClientAuthorization(params: {
      caseStudyId: string;
      authorizationId: string;
      rawInput: z.input<typeof RevokeClientAuthorizationSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      WorkflowOutcome<{ authorization: ClientAuthorizationRow; caseStudyUnpublished: boolean }>
    > {
      if (params.actor.role !== 'owner') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Only Owner role can revoke client authorizations.',
        };
      }
      const input = RevokeClientAuthorizationSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const [existing] = await db
        .select()
        .from(clientAuthorizations)
        .where(
          and(
            eq(clientAuthorizations.id, params.authorizationId),
            eq(clientAuthorizations.caseStudyId, params.caseStudyId)
          )
        )
        .limit(1);

      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', message: 'Client authorization record was not found.' };
      }
      if (existing.verificationStatus === 'revoked') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Client authorization is already revoked.',
        };
      }

      const revokeStmt = d1
        .prepare(
          `UPDATE client_authorizations
           SET verification_status = 'revoked',
               revoked_by_identity_id = ?,
               revoked_by_actor = ?,
               revoked_at = ?,
               revocation_reason = ?,
               updated_at = ?
           WHERE id = ? AND case_study_id = ? AND verification_status != 'revoked'`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          input.revocationReason,
          nowIso,
          params.authorizationId,
          params.caseStudyId
        );

      const auditRevokeStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CLIENT_AUTHORIZATION_REVOKED',
          targetCategory: 'client_authorization',
          targetId: params.authorizationId,
          reasonCode: 'AUTHORIZATION_REVOKED',
          metadata: {
            caseStudyId: params.caseStudyId,
            authorizationId: params.authorizationId,
          },
        },
        nowIso
      );

      // Atomically withdraw any published case study relying on this client authorization!
      const unpublishLinkedStmt = d1
        .prepare(
          `UPDATE cms_case_studies
           SET status = 'unpublished',
               version = version + 1,
               published_revision_id = NULL,
               unpublished_at = ?,
               updated_by_identity_id = ?,
               updated_by_actor = ?,
               updated_at = ?
           WHERE id = ? AND status = 'published'`
        )
        .bind(
          nowIso,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.caseStudyId
        );

      const auditUnpublishIfChangedStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_UNPUBLISHED',
          targetCategory: 'case_study',
          targetId: params.caseStudyId,
          reasonCode: 'CLIENT_AUTHORIZATION_REVOKED',
          metadata: {
            caseStudyId: params.caseStudyId,
            revokedAuthorizationId: params.authorizationId,
          },
        },
        nowIso
      );

      const results = await d1.batch([
        revokeStmt,
        auditRevokeStmt,
        unpublishLinkedStmt,
        auditUnpublishIfChangedStmt,
      ]);

      if ((results[0]?.meta.changes ?? 0) !== 1) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: 'Client authorization state changed concurrently.',
        };
      }

      const [updatedAuth] = await db
        .select()
        .from(clientAuthorizations)
        .where(eq(clientAuthorizations.id, params.authorizationId))
        .limit(1);

      return {
        ok: true,
        data: {
          authorization: updatedAuth!,
          caseStudyUnpublished: (results[2]?.meta.changes ?? 0) === 1,
        },
      };
    },
  };
}
