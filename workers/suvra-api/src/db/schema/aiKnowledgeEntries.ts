import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';
import { clientAuthorizations } from './clientAuthorizations';

export const aiKnowledgeEntries = sqliteTable(
  'ai_knowledge_entries',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    category: text('category').notNull(),
    serviceSlug: text('service_slug'),
    title: text('title').notNull(),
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
    status: text('status').notNull().default('draft'),
    version: integer('version').notNull().default(1),
    currentRevisionId: text('current_revision_id'),
    publishedRevisionId: text('published_revision_id'),
    publishedAt: text('published_at'),
    unpublishedAt: text('unpublished_at'),
    archivedAt: text('archived_at'),
    createdByIdentityId: text('created_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    createdByActor: text('created_by_actor').notNull(),
    updatedByIdentityId: text('updated_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    updatedByActor: text('updated_by_actor').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_ai_knowledge_slug').on(table.slug),
    index('idx_ai_knowledge_status_cat').on(table.status, table.category),
    index('idx_ai_knowledge_service').on(table.serviceSlug),
    index('idx_ai_knowledge_source').on(table.sourceType, table.sourceId),
    check('chk_ai_kb_slug_len', sql`length(${table.slug}) BETWEEN 3 AND 120`),
    check(
      'chk_ai_kb_source_type',
      sql`${table.sourceType} IN ('curated', 'cms_article', 'cms_case_study', 'client_authorization')`
    ),
    check(
      'chk_ai_kb_category',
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
    check(
      'chk_ai_kb_service_slug',
      sql`${table.serviceSlug} IS NULL OR ${table.serviceSlug} IN (
        'website-development',
        'mobile-app-development',
        'custom-software-development',
        'ecommerce-development',
        'ai-business-automation',
        'ai-chatbots-agents',
        'crm-erp-solutions',
        'ui-ux-design-branding',
        'digital-marketing',
        'seo-local-seo',
        'cloud-devops',
        'it-consulting',
        'api-development-integrations',
        'website-maintenance-support'
      )`
    ),
    check('chk_ai_kb_title_len', sql`length(${table.title}) BETWEEN 3 AND 160`),
    check('chk_ai_kb_summary_en_len', sql`length(${table.summaryEn}) BETWEEN 15 AND 1800`),
    check(
      'chk_ai_kb_summary_hi_len',
      sql`${table.summaryHi} IS NULL OR length(${table.summaryHi}) BETWEEN 10 AND 1800`
    ),
    check(
      'chk_ai_kb_summary_hinglish_len',
      sql`${table.summaryHinglish} IS NULL OR length(${table.summaryHinglish}) BETWEEN 10 AND 1800`
    ),
    check(
      'chk_ai_kb_keywords_json',
      sql`json_valid(${table.keywordsJson}) = 1 AND json_type(${table.keywordsJson}) = 'array'`
    ),
    check(
      'chk_ai_kb_internal_route',
      sql`${table.internalRoute} IS NULL OR ${table.internalRoute} LIKE '/%'`
    ),
    check(
      'chk_ai_kb_status',
      sql`${table.status} IN ('draft', 'in_review', 'approved', 'published', 'unpublished', 'archived')`
    ),
    check('chk_ai_kb_version_pos', sql`${table.version} >= 1`),
    check(
      'chk_ai_kb_pub_consistency',
      sql`${table.status} != 'published' OR (${table.publishedRevisionId} IS NOT NULL AND ${table.publishedAt} IS NOT NULL)`
    ),
    check('chk_ai_kb_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_ai_kb_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
