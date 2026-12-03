import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const cmsArticles = sqliteTable(
  'cms_articles',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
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
    uniqueIndex('uq_cms_articles_slug').on(table.slug),
    index('idx_cms_articles_status_pub').on(table.status, table.publishedAt),
    check('chk_cms_articles_slug_len', sql`length(${table.slug}) BETWEEN 3 AND 120`),
    check(
      'chk_cms_articles_status',
      sql`${table.status} IN ('draft', 'in_review', 'approved', 'published', 'unpublished', 'archived')`
    ),
    check('chk_cms_articles_version_pos', sql`${table.version} >= 1`),
    check(
      'chk_cms_articles_pub_consistency',
      sql`${table.status} != 'published' OR (${table.publishedRevisionId} IS NOT NULL AND ${table.publishedAt} IS NOT NULL)`
    ),
    check('chk_cms_articles_created_utc', sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`),
    check('chk_cms_articles_updated_utc', sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`),
  ]
);
