import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { cmsArticles } from './cmsArticles';
import { mediaAssets } from './mediaAssets';

export const cmsArticleRevisions = sqliteTable(
  'cms_article_revisions',
  {
    id: text('id').primaryKey(),
    articleId: text('article_id')
      .notNull()
      .references(() => cmsArticles.id, { onDelete: 'cascade' }),
    revisionNumber: integer('revision_number').notNull(),
    parentRevisionId: text('parent_revision_id'),
    title: text('title').notNull(),
    category: text('category').notNull(),
    summary: text('summary').notNull(),
    readTime: text('read_time').notNull(),
    authorAttribution: text('author_attribution').notNull().default('Suvra Technologies Engineering'),
    sectionsJson: text('sections_json').notNull(),
    relatedSlugsJson: text('related_slugs_json').notNull().default('[]'),
    mediaRef: text('media_ref'),
    mediaAssetId: text('media_asset_id').references(() => mediaAssets.id, {
      onDelete: 'set null',
    }),
    seoTitle: text('seo_title').notNull(),
    seoDescription: text('seo_description').notNull(),
    canonicalPath: text('canonical_path').notNull(),
    noindex: integer('noindex').notNull().default(0),
    reviewStatus: text('review_status').notNull().default('draft'),
    changeSummary: text('change_summary').notNull(),
    contentHash: text('content_hash').notNull(),
    createdByIdentityId: text('created_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    createdByActor: text('created_by_actor').notNull(),
    submittedByIdentityId: text('submitted_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    submittedByActor: text('submitted_by_actor'),
    submittedAt: text('submitted_at'),
    approvedByIdentityId: text('approved_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    approvedByActor: text('approved_by_actor'),
    approvedAt: text('approved_at'),
    rejectedByIdentityId: text('rejected_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    rejectedReason: text('rejected_reason'),
    rejectedAt: text('rejected_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_cms_article_rev_num').on(table.articleId, table.revisionNumber),
    index('idx_cms_article_rev_status').on(table.articleId, table.reviewStatus),
    index('idx_cms_article_rev_media').on(table.mediaAssetId),
    check('chk_art_rev_num_pos', sql`${table.revisionNumber} >= 1`),
    check('chk_art_rev_title_len', sql`length(${table.title}) BETWEEN 5 AND 180`),
    check(
      'chk_art_rev_category',
      sql`${table.category} IN ('Architecture', 'Cloud Strategy', 'AI & Automation', 'Product Engineering')`
    ),
    check('chk_art_rev_summary_len', sql`length(${table.summary}) BETWEEN 20 AND 500`),
    check(
      'chk_art_rev_sections_json',
      sql`json_valid(${table.sectionsJson}) = 1 AND json_type(${table.sectionsJson}) = 'array'`
    ),
    check(
      'chk_art_rev_related_json',
      sql`json_valid(${table.relatedSlugsJson}) = 1 AND json_type(${table.relatedSlugsJson}) = 'array'`
    ),
    check('chk_art_rev_canonical_path', sql`${table.canonicalPath} LIKE '/blog/%'`),
    check('chk_art_rev_noindex_bool', sql`${table.noindex} IN (0, 1)`),
    check(
      'chk_art_rev_status',
      sql`${table.reviewStatus} IN ('draft', 'submitted_for_review', 'approved', 'rejected')`
    ),
    check(
      'chk_art_rev_approval_evidence',
      sql`${table.reviewStatus} != 'approved' OR (${table.approvedAt} IS NOT NULL AND ${table.approvedByActor} IS NOT NULL)`
    ),
    check('chk_art_rev_hash_len', sql`length(${table.contentHash}) = 64`),
    check('chk_art_rev_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_art_rev_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
