import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const cmsCaseStudies = sqliteTable(
  'cms_case_studies',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    status: text('status').notNull().default('draft'),
    projectClassification: text('project_classification').notNull().default('concept_demonstration'),
    isConcept: integer('is_concept').notNull().default(1),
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
    uniqueIndex('uq_cms_case_studies_slug').on(table.slug),
    index('idx_cms_case_studies_status_pub').on(table.status, table.publishedAt),
    check('chk_cms_cs_slug_len', sql`length(${table.slug}) BETWEEN 3 AND 120`),
    check(
      'chk_cms_cs_status',
      sql`${table.status} IN ('draft', 'in_review', 'approved', 'published', 'unpublished', 'archived')`
    ),
    check(
      'chk_cms_cs_classification',
      sql`${table.projectClassification} IN ('concept_demonstration', 'architecture_blueprint', 'authorized_client_project')`
    ),
    check('chk_cms_cs_is_concept_bool', sql`${table.isConcept} IN (0, 1)`),
    check(
      'chk_cms_cs_concept_consistency',
      sql`(${table.isConcept} = 1 AND ${table.projectClassification} IN ('concept_demonstration', 'architecture_blueprint')) OR (${table.isConcept} = 0 AND ${table.projectClassification} = 'authorized_client_project')`
    ),
    check('chk_cms_cs_version_pos', sql`${table.version} >= 1`),
    check(
      'chk_cms_cs_pub_consistency',
      sql`${table.status} != 'published' OR (${table.publishedRevisionId} IS NOT NULL AND ${table.publishedAt} IS NOT NULL)`
    ),
    check('chk_cms_cs_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_cms_cs_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
