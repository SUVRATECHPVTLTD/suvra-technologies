import { and, desc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import {
  computeContentHash,
  CreateArticlePayloadSchema,
  deriveArticleCanonicalPath,
  UpdateArticleDraftPayloadSchema,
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
import { type ArticleCategory, type CmsResourceStatus } from '../constants';
import {
  clientAuthorizations,
  cmsArticleRevisions,
  cmsArticles,
  mediaAssets,
} from '../schema';
import type {
  ArticleSectionBlock,
  CmsArticleRevisionRow,
  CmsArticleRow,
  PaginatedResult,
  PublicSafeArticleDetail,
  PublicSafeArticleListItem,
} from '../types';
import { clampPagination } from './enquiriesRepository';
import type { WorkflowOutcome } from './pricingRepository';

export interface AdminArticleDetail {
  article: CmsArticleRow;
  currentRevision: CmsArticleRevisionRow | null;
  publishedRevision: CmsArticleRevisionRow | null;
}

export interface AdminArticleListItem {
  article: CmsArticleRow;
  currentRevision: {
    id: string;
    revisionNumber: number;
    title: string;
    category: string;
    reviewStatus: string;
    updatedAt: string;
  } | null;
}

export function createCmsArticlesRepository(db: SuvraDatabase, d1: D1Database) {
  async function getPublishedSlugSet(): Promise<Set<string>> {
    const rows = await db
      .select({ slug: cmsArticles.slug })
      .from(cmsArticles)
      .where(eq(cmsArticles.status, 'published'))
      .limit(200);
    return new Set(rows.map((r) => r.slug));
  }

  return {
    async listPublicPublished(params?: {
      category?: ArticleCategory;
      limit?: number;
      offset?: number;
      nowIso?: string;
    }): Promise<PaginatedResult<PublicSafeArticleListItem>> {
      const nowIso = params?.nowIso ?? new Date().toISOString();
      const { limit, offset } = clampPagination(params?.limit ?? 20, params?.offset ?? 0);

      const categoryCondition = params?.category
        ? eq(cmsArticleRevisions.category, params.category)
        : undefined;

      const rows = await db
        .select({
          slug: cmsArticles.slug,
          publishedAt: cmsArticles.publishedAt,
          updatedAt: cmsArticles.updatedAt,
          title: cmsArticleRevisions.title,
          category: cmsArticleRevisions.category,
          summary: cmsArticleRevisions.summary,
          readTime: cmsArticleRevisions.readTime,
          authorAttribution: cmsArticleRevisions.authorAttribution,
          canonicalPath: cmsArticleRevisions.canonicalPath,
          seoTitle: cmsArticleRevisions.seoTitle,
          seoDescription: cmsArticleRevisions.seoDescription,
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
          mediaClientAuthStatus: clientAuthorizations.verificationStatus,
          mediaClientAuthExpiresAt: clientAuthorizations.expiresAt,
        })
        .from(cmsArticles)
        .innerJoin(
          cmsArticleRevisions,
          eq(cmsArticleRevisions.id, cmsArticles.publishedRevisionId)
        )
        .leftJoin(mediaAssets, eq(mediaAssets.id, cmsArticleRevisions.mediaAssetId))
        .leftJoin(
          clientAuthorizations,
          eq(clientAuthorizations.id, mediaAssets.clientAuthorizationId)
        )
        .where(
          and(
            eq(cmsArticles.status, 'published'),
            eq(cmsArticleRevisions.reviewStatus, 'approved'),
            categoryCondition
          )
        )
        .orderBy(desc(cmsArticles.publishedAt), desc(cmsArticles.createdAt))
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
            summary: row.summary,
            readTime: row.readTime,
            authorAttribution: row.authorAttribution,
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
    ): Promise<PublicSafeArticleDetail | null> {
      const [row] = await db
        .select({
          slug: cmsArticles.slug,
          publishedAt: cmsArticles.publishedAt,
          updatedAt: cmsArticles.updatedAt,
          title: cmsArticleRevisions.title,
          category: cmsArticleRevisions.category,
          summary: cmsArticleRevisions.summary,
          readTime: cmsArticleRevisions.readTime,
          authorAttribution: cmsArticleRevisions.authorAttribution,
          sectionsJson: cmsArticleRevisions.sectionsJson,
          relatedSlugsJson: cmsArticleRevisions.relatedSlugsJson,
          mediaRef: cmsArticleRevisions.mediaRef,
          seoTitle: cmsArticleRevisions.seoTitle,
          seoDescription: cmsArticleRevisions.seoDescription,
          canonicalPath: cmsArticleRevisions.canonicalPath,
          noindex: cmsArticleRevisions.noindex,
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
          mediaClientAuthStatus: clientAuthorizations.verificationStatus,
          mediaClientAuthExpiresAt: clientAuthorizations.expiresAt,
        })
        .from(cmsArticles)
        .innerJoin(
          cmsArticleRevisions,
          eq(cmsArticleRevisions.id, cmsArticles.publishedRevisionId)
        )
        .leftJoin(mediaAssets, eq(mediaAssets.id, cmsArticleRevisions.mediaAssetId))
        .leftJoin(
          clientAuthorizations,
          eq(clientAuthorizations.id, mediaAssets.clientAuthorizationId)
        )
        .where(
          and(
            eq(cmsArticles.slug, slug),
            eq(cmsArticles.status, 'published'),
            eq(cmsArticleRevisions.reviewStatus, 'approved')
          )
        )
        .limit(1);

      if (!row) {
        return null;
      }

      const publishedSlugSet = await getPublishedSlugSet();
      const rawRelated = JSON.parse(row.relatedSlugsJson) as string[];
      const verifiedRelated = rawRelated.filter(
        (relSlug) => relSlug !== row.slug && publishedSlugSet.has(relSlug)
      );
      const media = buildPublicMediaProjection(row, nowIso);

      return {
        slug: row.slug,
        title: row.title,
        category: row.category,
        summary: row.summary,
        readTime: row.readTime,
        authorAttribution: row.authorAttribution,
        sections: JSON.parse(row.sectionsJson) as ArticleSectionBlock[],
        relatedSlugs: verifiedRelated,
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
    }): Promise<PaginatedResult<AdminArticleListItem>> {
      const { limit, offset } = clampPagination(params?.limit ?? 25, params?.offset ?? 0);
      const condition = params?.status ? eq(cmsArticles.status, params.status) : undefined;

      const rows = await db
        .select({
          article: cmsArticles,
          revId: cmsArticleRevisions.id,
          revNum: cmsArticleRevisions.revisionNumber,
          revTitle: cmsArticleRevisions.title,
          revCategory: cmsArticleRevisions.category,
          revReviewStatus: cmsArticleRevisions.reviewStatus,
          revUpdatedAt: cmsArticleRevisions.updatedAt,
        })
        .from(cmsArticles)
        .leftJoin(cmsArticleRevisions, eq(cmsArticleRevisions.id, cmsArticles.currentRevisionId))
        .where(condition)
        .orderBy(desc(cmsArticles.updatedAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      return {
        items: rows.slice(0, limit).map((r) => ({
          article: r.article,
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
        hasMore,
      };
    },

    async getAdminDetail(articleId: string): Promise<AdminArticleDetail | null> {
      const [article] = await db
        .select()
        .from(cmsArticles)
        .where(eq(cmsArticles.id, articleId))
        .limit(1);

      if (!article) return null;

      let currentRevision: CmsArticleRevisionRow | null = null;
      if (article.currentRevisionId) {
        const [rev] = await db
          .select()
          .from(cmsArticleRevisions)
          .where(eq(cmsArticleRevisions.id, article.currentRevisionId))
          .limit(1);
        currentRevision = rev ?? null;
      }

      let publishedRevision: CmsArticleRevisionRow | null = null;
      if (article.publishedRevisionId) {
        const [rev] = await db
          .select()
          .from(cmsArticleRevisions)
          .where(eq(cmsArticleRevisions.id, article.publishedRevisionId))
          .limit(1);
        publishedRevision = rev ?? null;
      }

      return { article, currentRevision, publishedRevision };
    },

    async listRevisions(
      articleId: string,
      limit = 25,
      offset = 0
    ): Promise<PaginatedResult<CmsArticleRevisionRow>> {
      const { limit: safeLimit, offset: safeOffset } = clampPagination(limit, offset);
      const rows = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.articleId, articleId))
        .orderBy(desc(cmsArticleRevisions.revisionNumber))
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
      rawInput: z.input<typeof CreateArticlePayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      | { ok: true; data: { article: CmsArticleRow; revision: CmsArticleRevisionRow } }
      | { ok: false; code: 'CONFLICT' | 'PRECONDITION_FAILED'; message: string }
    > {
      const input = CreateArticlePayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const existing = await db
        .select({ id: cmsArticles.id })
        .from(cmsArticles)
        .where(eq(cmsArticles.slug, input.slug))
        .limit(1);

      if (existing.length > 0) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: `An article with slug '${input.slug}' already exists.`,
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

      const articleId = crypto.randomUUID();
      const revisionId = crypto.randomUUID();
      const canonicalPath = deriveArticleCanonicalPath(input.slug);
      const contentHash = await computeContentHash({
        slug: input.slug,
        title: input.title,
        category: input.category,
        summary: input.summary,
        readTime: input.readTime,
        authorAttribution: input.authorAttribution,
        sections: input.sections,
        relatedSlugs: input.relatedSlugs,
        mediaRef: input.mediaRef ?? null,
        mediaAssetId: input.mediaAssetId ?? null,
        seoTitle: input.seoTitle,
        seoDescription: input.seoDescription,
        canonicalPath,
        noindex: input.noindex,
      });

      const insertArticle = d1
        .prepare(
          `INSERT INTO cms_articles (
            id, slug, status, version, current_revision_id,
            created_by_identity_id, created_by_actor,
            updated_by_identity_id, updated_by_actor,
            created_at, updated_at
          ) VALUES (?, ?, 'draft', 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          articleId,
          input.slug,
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
          `INSERT INTO cms_article_revisions (
            id, article_id, revision_number, parent_revision_id,
            title, category, summary, read_time, author_attribution,
            sections_json, related_slugs_json, media_ref, media_asset_id,
            seo_title, seo_description, canonical_path, noindex,
            review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          revisionId,
          articleId,
          input.title,
          input.category,
          input.summary,
          input.readTime,
          input.authorAttribution,
          JSON.stringify(input.sections),
          JSON.stringify(input.relatedSlugs),
          input.mediaRef ?? null,
          input.mediaAssetId ?? null,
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
          targetCategory: 'article',
          targetId: articleId,
          metadata: {
            slug: input.slug,
            revisionId,
            revisionNumber: 1,
          },
        },
        nowIso
      );

      await d1.batch([insertArticle, insertRevision, auditStmt]);

      const detail = await this.getAdminDetail(articleId);
      return {
        ok: true,
        data: {
          article: detail!.article,
          revision: detail!.currentRevision!,
        },
      };
    },

    async saveDraftRevision(params: {
      articleId: string;
      rawInput: z.input<typeof UpdateArticleDraftPayloadSchema>;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<
      WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow; createdNewRevision: boolean }>
    > {
      const input = UpdateArticleDraftPayloadSchema.parse(params.rawInput);
      const nowIso = params.nowIso ?? new Date().toISOString();

      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.status === 'archived') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Archived articles cannot edit drafts directly; restore a revision first.',
        };
      }
      if (detail.article.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${input.expectedVersion}, current version is ${detail.article.version}.`,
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

      const canonicalPath = deriveArticleCanonicalPath(detail.article.slug);
      const contentHash = await computeContentHash({
        slug: detail.article.slug,
        title: input.title,
        category: input.category,
        summary: input.summary,
        readTime: input.readTime,
        authorAttribution: input.authorAttribution,
        sections: input.sections,
        relatedSlugs: input.relatedSlugs,
        mediaRef: input.mediaRef ?? null,
        mediaAssetId: input.mediaAssetId ?? null,
        seoTitle: input.seoTitle,
        seoDescription: input.seoDescription,
        canonicalPath,
        noindex: input.noindex,
      });

      const currentRev = detail.currentRevision;
      const canUpdateInPlace =
        currentRev !== null &&
        currentRev.reviewStatus === 'draft' &&
        detail.article.publishedRevisionId !== currentRev.id;

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM cms_article_revisions WHERE article_id = ?')
        .bind(params.articleId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const targetRevId = canUpdateInPlace ? currentRev.id : crypto.randomUUID();
      const parentRevId = canUpdateInPlace
        ? currentRev.parentRevisionId
        : (currentRev?.id ?? detail.article.publishedRevisionId ?? null);

      // Preserve live published article pointer & status while editing new draft revisions!
      const nextStatus =
        detail.article.status === 'published' ? 'published' : 'draft';

      const updateArticleStmt = d1
        .prepare(
          `UPDATE cms_articles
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
          params.articleId,
          input.expectedVersion
        );

      const revisionStmt = canUpdateInPlace
        ? d1
            .prepare(
              `UPDATE cms_article_revisions
               SET title = ?, category = ?, summary = ?, read_time = ?, author_attribution = ?,
                   sections_json = ?, related_slugs_json = ?, media_ref = ?, media_asset_id = ?,
                   seo_title = ?, seo_description = ?, canonical_path = ?, noindex = ?,
                   change_summary = ?, content_hash = ?, updated_at = ?
               WHERE id = ? AND article_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
            )
            .bind(
              input.title,
              input.category,
              input.summary,
              input.readTime,
              input.authorAttribution,
              JSON.stringify(input.sections),
              JSON.stringify(input.relatedSlugs),
              input.mediaRef ?? null,
              input.mediaAssetId ?? null,
              input.seoTitle,
              input.seoDescription,
              canonicalPath,
              input.noindex ? 1 : 0,
              input.changeSummary,
              contentHash,
              nowIso,
              targetRevId,
              params.articleId
            )
        : d1
            .prepare(
              `INSERT INTO cms_article_revisions (
                id, article_id, revision_number, parent_revision_id,
                title, category, summary, read_time, author_attribution,
                sections_json, related_slugs_json, media_ref, media_asset_id,
                seo_title, seo_description, canonical_path, noindex,
                review_status, change_summary, content_hash,
                created_by_identity_id, created_by_actor, created_at, updated_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
              WHERE (SELECT changes()) = 1`
            )
            .bind(
              targetRevId,
              params.articleId,
              nextRevNum,
              parentRevId,
              input.title,
              input.category,
              input.summary,
              input.readTime,
              input.authorAttribution,
              JSON.stringify(input.sections),
              JSON.stringify(input.relatedSlugs),
              input.mediaRef ?? null,
              input.mediaAssetId ?? null,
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
          targetCategory: 'article_revision',
          targetId: `${params.articleId}:${targetRevId}`,
          metadata: {
            articleId: params.articleId,
            revisionId: targetRevId,
            revisionNumber: canUpdateInPlace ? currentRev.revisionNumber : nextRevNum,
            newVersion: input.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArticleStmt, revisionStmt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update detected.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      const [revRow] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.id, targetRevId))
        .limit(1);

      return {
        ok: true,
        data: {
          article: updated!.article,
          revision: revRow!,
          createdNewRevision: !canUpdateInPlace,
        },
      };
    },

    async submitForReview(params: {
      articleId: string;
      revisionId?: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }
      const targetRevId = params.revisionId ?? detail.article.currentRevisionId;
      if (!targetRevId) {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'No article draft revision exists.' };
      }
      const [rev] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(and(eq(cmsArticleRevisions.id, targetRevId), eq(cmsArticleRevisions.articleId, params.articleId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target article revision was not found.' };
      }
      if (rev.reviewStatus !== 'draft') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: `Article revision in status '${rev.reviewStatus}' cannot be submitted for review.`,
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

      const nextStatus = detail.article.status === 'published' ? 'published' : 'in_review';
      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM cms_article_revisions WHERE id = ? AND article_id = ? AND review_status = 'draft')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.articleId,
          params.expectedVersion,
          rev.id,
          params.articleId
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_article_revisions
           SET review_status = 'submitted_for_review',
               submitted_by_identity_id = ?, submitted_by_actor = ?, submitted_at = ?, updated_at = ?
           WHERE id = ? AND article_id = ? AND review_status = 'draft' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.articleId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_REVIEW_SUBMITTED',
          targetCategory: 'article_revision',
          targetId: `${params.articleId}:${rev.id}`,
          metadata: {
            articleId: params.articleId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update detected.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      const [revRow] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { article: updated!.article, revision: revRow! } };
    },

    async approveRevision(params: {
      articleId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can approve articles.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }
      const [rev] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(and(eq(cmsArticleRevisions.id, params.revisionId), eq(cmsArticleRevisions.articleId, params.articleId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target article revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return {
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: 'Article revision must be submitted for review before Owner approval.',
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

      const nextStatus = detail.article.status === 'published' ? 'published' : 'approved';
      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM cms_article_revisions WHERE id = ? AND article_id = ? AND review_status = 'submitted_for_review')`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.articleId,
          params.expectedVersion,
          rev.id,
          params.articleId
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_article_revisions
           SET review_status = 'approved',
               approved_by_identity_id = ?, approved_by_actor = ?, approved_at = ?, updated_at = ?
           WHERE id = ? AND article_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          nowIso,
          rev.id,
          params.articleId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_APPROVED',
          targetCategory: 'article_revision',
          targetId: `${params.articleId}:${rev.id}`,
          metadata: {
            articleId: params.articleId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update prevented approval.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      const [revRow] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { article: updated!.article, revision: revRow! } };
    },

    async rejectRevision(params: {
      articleId: string;
      revisionId: string;
      expectedVersion: number;
      reason: string;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can reject article revisions.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }
      const [rev] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(and(eq(cmsArticleRevisions.id, params.revisionId), eq(cmsArticleRevisions.articleId, params.articleId)))
        .limit(1);

      if (!rev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Target article revision was not found.' };
      }
      if (rev.reviewStatus !== 'submitted_for_review') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only submitted revisions can be rejected.' };
      }

      const nextStatus = detail.article.status === 'published' ? 'published' : 'draft';
      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
           SET status = ?, version = version + 1, updated_by_identity_id = ?, updated_by_actor = ?, updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .bind(
          nextStatus,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.articleId,
          params.expectedVersion
        );

      const updateRev = d1
        .prepare(
          `UPDATE cms_article_revisions
           SET review_status = 'rejected',
               rejected_by_identity_id = ?, rejected_reason = ?, rejected_at = ?, updated_at = ?
           WHERE id = ? AND article_id = ? AND review_status = 'submitted_for_review' AND (SELECT changes()) = 1`
        )
        .bind(
          params.actor.identityId ?? null,
          params.reason,
          nowIso,
          nowIso,
          rev.id,
          params.articleId
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_REJECTED',
          targetCategory: 'article_revision',
          targetId: `${params.articleId}:${rev.id}`,
          metadata: {
            articleId: params.articleId,
            revisionId: rev.id,
            revisionNumber: rev.revisionNumber,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, updateRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update detected.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      const [revRow] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.id, rev.id))
        .limit(1);

      return { ok: true, data: { article: updated!.article, revision: revRow! } };
    },

    async publishRevision(params: {
      articleId: string;
      revisionId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow }>> {
      const pubService = createPublicationService(d1, db);
      const outcome = await pubService.publishApprovedArticleRevision(params);
      if (!outcome.ok) {
        return {
          ok: false,
          code: outcome.code === 'DB_ERROR' ? 'PRECONDITION_FAILED' : (outcome.code ?? 'PRECONDITION_FAILED'),
          message: outcome.message ?? 'Article publication failed.',
        };
      }

      const updated = await this.getAdminDetail(params.articleId);
      return {
        ok: true,
        data: { article: updated!.article, revision: updated!.publishedRevision! },
      };
    },

    async unpublish(params: {
      articleId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can unpublish articles.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }
      if (detail.article.status !== 'published') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Article is not currently published.' };
      }

      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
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
          params.articleId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_UNPUBLISHED',
          targetCategory: 'article',
          targetId: params.articleId,
          metadata: {
            articleId: params.articleId,
            previousPublishedRevisionId: detail.article.publishedRevisionId,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update prevented unpublish.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      return { ok: true, data: { article: updated!.article } };
    },

    async archive(params: {
      articleId: string;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow }>> {
      if (params.actor.role !== 'owner') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Only Owner role can archive articles.' };
      }
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }
      if (detail.article.status === 'archived') {
        return { ok: false, code: 'PRECONDITION_FAILED', message: 'Article is already archived.' };
      }

      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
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
          params.articleId,
          params.expectedVersion
        );

      const auditStmt = buildConditionalAuditInsertStatement(
        d1,
        params.actor,
        {
          eventCategory: 'cms',
          eventType: 'CONTENT_ARCHIVED',
          targetCategory: 'article',
          targetId: params.articleId,
          metadata: {
            articleId: params.articleId,
            previousStatus: detail.article.status,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update prevented archival.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      return { ok: true, data: { article: updated!.article } };
    },

    async restoreRevisionToDraft(params: {
      articleId: string;
      revisionNumber: number;
      expectedVersion: number;
      actor: AuditActorContext;
      nowIso?: string;
    }): Promise<WorkflowOutcome<{ article: CmsArticleRow; revision: CmsArticleRevisionRow }>> {
      const nowIso = params.nowIso ?? new Date().toISOString();
      const detail = await this.getAdminDetail(params.articleId);
      if (!detail) {
        return { ok: false, code: 'NOT_FOUND', message: 'Article was not found.' };
      }
      if (detail.article.version !== params.expectedVersion) {
        return {
          ok: false,
          code: 'VERSION_CONFLICT',
          message: `Expected version ${params.expectedVersion}, current version is ${detail.article.version}.`,
        };
      }

      const [sourceRev] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(
          and(
            eq(cmsArticleRevisions.articleId, params.articleId),
            eq(cmsArticleRevisions.revisionNumber, params.revisionNumber)
          )
        )
        .limit(1);

      if (!sourceRev) {
        return { ok: false, code: 'NOT_FOUND', message: 'Requested historical article revision was not found.' };
      }

      const maxRevRow = await d1
        .prepare('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM cms_article_revisions WHERE article_id = ?')
        .bind(params.articleId)
        .first<{ max_rev: number }>();

      const nextRevNum = (maxRevRow?.max_rev ?? 0) + 1;
      const newRevId = crypto.randomUUID();
      const nextArticleStatus =
        detail.article.status === 'published' ? 'published' : 'draft';

      const updateArt = d1
        .prepare(
          `UPDATE cms_articles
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
          nextArticleStatus,
          newRevId,
          params.actor.identityId ?? null,
          params.actor.email,
          nowIso,
          params.articleId,
          params.expectedVersion
        );

      const insertRev = d1
        .prepare(
          `INSERT INTO cms_article_revisions (
            id, article_id, revision_number, parent_revision_id,
            title, category, summary, read_time, author_attribution,
            sections_json, related_slugs_json, media_ref, media_asset_id,
            seo_title, seo_description, canonical_path, noindex,
            review_status, change_summary, content_hash,
            created_by_identity_id, created_by_actor, created_at, updated_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
          WHERE (SELECT changes()) = 1`
        )
        .bind(
          newRevId,
          params.articleId,
          nextRevNum,
          sourceRev.id,
          sourceRev.title,
          sourceRev.category,
          sourceRev.summary,
          sourceRev.readTime,
          sourceRev.authorAttribution,
          sourceRev.sectionsJson,
          sourceRev.relatedSlugsJson,
          sourceRev.mediaRef,
          sourceRev.mediaAssetId,
          sourceRev.seoTitle,
          sourceRev.seoDescription,
          sourceRev.canonicalPath,
          sourceRev.noindex,
          `Restored draft from article revision v${sourceRev.revisionNumber} (requires approval)`,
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
          targetCategory: 'article_revision',
          targetId: `${params.articleId}:${newRevId}`,
          metadata: {
            articleId: params.articleId,
            restoredFromRevisionNumber: sourceRev.revisionNumber,
            newRevisionNumber: nextRevNum,
            newVersion: params.expectedVersion + 1,
          },
        },
        nowIso
      );

      const results = await d1.batch([updateArt, insertRev, auditStmt]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1) {
        return { ok: false, code: 'VERSION_CONFLICT', message: 'Concurrent article update prevented restore.' };
      }

      const updated = await this.getAdminDetail(params.articleId);
      const [restoredRev] = await db
        .select()
        .from(cmsArticleRevisions)
        .where(eq(cmsArticleRevisions.id, newRevId))
        .limit(1);

      return { ok: true, data: { article: updated!.article, revision: restoredRev! } };
    },
  };
}
