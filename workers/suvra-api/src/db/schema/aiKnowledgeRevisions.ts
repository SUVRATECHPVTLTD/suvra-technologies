import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { aiKnowledgeEntries } from './aiKnowledgeEntries';
import { clientAuthorizations } from './clientAuthorizations';

export const aiKnowledgeRevisions = sqliteTable(
  'ai_knowledge_revisions',
  {
    id: text('id').primaryKey(),
    entryId: text('entry_id')
      .notNull()
      .references(() => aiKnowledgeEntries.id, { onDelete: 'cascade' }),
    revisionNumber: integer('revision_number').notNull(),
    parentRevisionId: text('parent_revision_id'),
    title: text('title').notNull(),
    category: text('category').notNull(),
    serviceSlug: text('service_slug'),
    summaryEn: text('summary_en').notNull(),
    summaryHi: text('summary_hi'),
    summaryHinglish: text('summary_hinglish'),
    keywordsJson: text('keywords_json').notNull().default('[]'),
    internalRoute: text('internal_route'),
    sourceType: text('source_type').notNull().default('curated'),
    sourceId: text('source_id'),
    sourceRevisionId: text('source_revision_id'),
    clientAuthorizationId: text('client_authorization_id').references(() => clientAuthorizations.id, {
      onDelete: 'set null',
    }),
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
    uniqueIndex('uq_ai_kb_rev_num').on(table.entryId, table.revisionNumber),
    index('idx_ai_kb_rev_status').on(table.entryId, table.reviewStatus),
    check('chk_ai_kb_rev_num_pos', sql`${table.revisionNumber} >= 1`),
    check(
      'chk_ai_kb_rev_source_type',
      sql`${table.sourceType} IN ('curated', 'cms_article', 'cms_case_study', 'client_authorization')`
    ),
    check('chk_ai_kb_rev_title_len', sql`length(${table.title}) BETWEEN 3 AND 160`),
    check(
      'chk_ai_kb_rev_category',
      sql`${table.category} IN (
        'company_profile',
        'service',
        'industry',
        'process',
        'technology',
        'pricing_policy',
        'contact_handoff',
        'faq_general'
      )`
    ),
    check('chk_ai_kb_rev_en_len', sql`length(${table.summaryEn}) BETWEEN 15 AND 1800`),
    check(
      'chk_ai_kb_rev_keywords_json',
      sql`json_valid(${table.keywordsJson}) = 1 AND json_type(${table.keywordsJson}) = 'array'`
    ),
    check(
      'chk_ai_kb_rev_status',
      sql`${table.reviewStatus} IN ('draft', 'submitted_for_review', 'approved', 'rejected')`
    ),
    check(
      'chk_ai_kb_rev_approval_evidence',
      sql`${table.reviewStatus} != 'approved' OR (${table.approvedAt} IS NOT NULL AND ${table.approvedByActor} IS NOT NULL)`
    ),
    check('chk_ai_kb_rev_hash_len', sql`length(${table.contentHash}) = 64`),
    check('chk_ai_kb_rev_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_ai_kb_rev_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
