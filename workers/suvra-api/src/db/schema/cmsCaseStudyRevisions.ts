import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { cmsCaseStudies } from './cmsCaseStudies';
import { mediaAssets } from './mediaAssets';

export const cmsCaseStudyRevisions = sqliteTable(
  'cms_case_study_revisions',
  {
    id: text('id').primaryKey(),
    caseStudyId: text('case_study_id')
      .notNull()
      .references(() => cmsCaseStudies.id, { onDelete: 'cascade' }),
    revisionNumber: integer('revision_number').notNull(),
    parentRevisionId: text('parent_revision_id'),
    title: text('title').notNull(),
    category: text('category').notNull(),
    displayLabel: text('display_label').notNull(),
    summary: text('summary').notNull(),
    challenge: text('challenge').notNull(),
    approach: text('approach').notNull(),
    implementationJson: text('implementation_json').notNull(),
    intendedOutcomesJson: text('intended_outcomes_json').notNull(),
    stackJson: text('stack_json').notNull(),
    mediaRef: text('media_ref'),
    mediaAssetId: text('media_asset_id').references(() => mediaAssets.id, {
      onDelete: 'set null',
    }),
    clientAuthorizationId: text('client_authorization_id'),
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
    uniqueIndex('uq_cms_cs_rev_num').on(table.caseStudyId, table.revisionNumber),
    index('idx_cms_cs_rev_status').on(table.caseStudyId, table.reviewStatus),
    index('idx_cms_cs_rev_media').on(table.mediaAssetId),
    check('chk_cs_rev_num_pos', sql`${table.revisionNumber} >= 1`),
    check('chk_cs_rev_title_len', sql`length(${table.title}) BETWEEN 5 AND 180`),
    check(
      'chk_cs_rev_category',
      sql`${table.category} IN ('Web Platforms', 'AI & Automation', 'Enterprise Systems', 'Mobile & SaaS')`
    ),
    check(
      'chk_cs_rev_label',
      sql`${table.displayLabel} IN ('Concept Demonstration', 'Architecture Blueprint', 'Authorized Client Project')`
    ),
    check(
      'chk_cs_rev_impl_json',
      sql`json_valid(${table.implementationJson}) = 1 AND json_type(${table.implementationJson}) = 'array'`
    ),
    check(
      'chk_cs_rev_outcomes_json',
      sql`json_valid(${table.intendedOutcomesJson}) = 1 AND json_type(${table.intendedOutcomesJson}) = 'array'`
    ),
    check(
      'chk_cs_rev_stack_json',
      sql`json_valid(${table.stackJson}) = 1 AND json_type(${table.stackJson}) = 'array'`
    ),
    check('chk_cs_rev_canonical_path', sql`${table.canonicalPath} LIKE '/case-studies/%'`),
    check('chk_cs_rev_noindex_bool', sql`${table.noindex} IN (0, 1)`),
    check(
      'chk_cs_rev_status',
      sql`${table.reviewStatus} IN ('draft', 'submitted_for_review', 'approved', 'rejected')`
    ),
    check(
      'chk_cs_rev_approval_evidence',
      sql`${table.reviewStatus} != 'approved' OR (${table.approvedAt} IS NOT NULL AND ${table.approvedByActor} IS NOT NULL)`
    ),
    check('chk_cs_rev_hash_len', sql`length(${table.contentHash}) = 64`),
    check('chk_cs_rev_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_cs_rev_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
