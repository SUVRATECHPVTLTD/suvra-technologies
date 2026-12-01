import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const adminIdentities = sqliteTable(
  'admin_identities',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull().default('cloudflare_access'),
    providerSubject: text('provider_subject').notNull(),
    issuer: text('issuer').notNull(),
    verifiedEmail: text('verified_email').notNull(),
    role: text('role').notNull(),
    isActive: integer('is_active').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uidx_admin_identities_provider_issuer_sub').on(
      table.provider,
      table.issuer,
      table.providerSubject
    ),
    uniqueIndex('uidx_admin_identities_verified_email').on(table.verifiedEmail),
    index('idx_admin_identities_active_role').on(table.isActive, table.role),
    check('chk_admin_identities_provider', sql`${table.provider} IN ('cloudflare_access')`),
    check(
      'chk_admin_identities_subject_len',
      sql`length(${table.providerSubject}) BETWEEN 1 AND 255`
    ),
    check(
      'chk_admin_identities_issuer_https',
      sql`${table.issuer} LIKE 'https://%.cloudflareaccess.com'`
    ),
    check(
      'chk_admin_identities_email_len',
      sql`length(${table.verifiedEmail}) BETWEEN 5 AND 160`
    ),
    check('chk_admin_identities_role', sql`${table.role} IN ('owner', 'editor')`),
    check('chk_admin_identities_active', sql`${table.isActive} IN (0, 1)`),
    check(
      'chk_admin_identities_created_utc',
      sql`${table.createdAt} GLOB '????-??-??T??:??:??*Z'`
    ),
    check(
      'chk_admin_identities_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
