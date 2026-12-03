import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { adminIdentities } from './adminIdentities';

export const pricingConfigs = sqliteTable(
  'pricing_configs',
  {
    serviceId: text('service_id').primaryKey(),
    pricingType: text('pricing_type').notNull().default('unpublished'),
    /** Whole Indian Rupees (INR), matching src/config/pricing.ts and formatINR(); never paise or floats. */
    startingPrice: integer('starting_price'),
    currency: text('currency').notNull().default('INR'),
    locale: text('locale').notNull().default('en-IN'),
    billingInterval: text('billing_interval').notNull().default('custom'),
    pricingStatus: text('pricing_status').notNull().default('unpublished'),
    estimatedDuration: text('estimated_duration'),
    includedDeliverablesJson: text('included_deliverables_json').notNull().default('[]'),
    exclusionsJson: text('exclusions_json').notNull().default('[]'),
    isPublished: integer('is_published').notNull().default(0),
    version: integer('version').notNull().default(1),
    currentDraftRevisionId: text('current_draft_revision_id'),
    publishedRevisionId: text('published_revision_id'),
    publishedSnapshotJson: text('published_snapshot_json'),
    publishedAt: text('published_at'),
    publishedByIdentityId: text('published_by_identity_id'),
    unpublishedAt: text('unpublished_at'),
    updatedByIdentityId: text('updated_by_identity_id').references(() => adminIdentities.id, {
      onDelete: 'set null',
    }),
    updatedByActor: text('updated_by_actor').notNull().default('system_seed'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_pricing_public_lookup').on(table.pricingStatus, table.isPublished),
    check(
      'chk_pricing_service_id',
      sql`${table.serviceId} IN (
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
    check(
      'chk_pricing_type',
      sql`${table.pricingType} IN ('starting_price', 'fixed_project', 'monthly_retainer', 'annual_maintenance', 'custom_quotation', 'unpublished')`
    ),
    check(
      'chk_pricing_starting_price_nonneg',
      sql`${table.startingPrice} IS NULL OR (${table.startingPrice} >= 0 AND ${table.startingPrice} <= 100000000)`
    ),
    check('chk_pricing_currency_inr', sql`${table.currency} = 'INR'`),
    check('chk_pricing_locale_en_in', sql`${table.locale} = 'en-IN'`),
    check(
      'chk_pricing_billing_interval',
      sql`${table.billingInterval} IN ('one_time', 'monthly', 'annual', 'custom')`
    ),
    check(
      'chk_pricing_status',
      sql`${table.pricingStatus} IN ('unpublished', 'internal_draft', 'approved')`
    ),
    check(
      'chk_pricing_duration_len',
      sql`${table.estimatedDuration} IS NULL OR length(${table.estimatedDuration}) <= 120`
    ),
    check(
      'chk_pricing_deliverables_json',
      sql`json_valid(${table.includedDeliverablesJson}) = 1 AND json_type(${table.includedDeliverablesJson}) = 'array'`
    ),
    check(
      'chk_pricing_exclusions_json',
      sql`json_valid(${table.exclusionsJson}) = 1 AND json_type(${table.exclusionsJson}) = 'array'`
    ),
    check('chk_pricing_is_published_bool', sql`${table.isPublished} IN (0, 1)`),
    check('chk_pricing_version_positive', sql`${table.version} >= 1`),
    check(
      'chk_pricing_snapshot_json',
      sql`${table.publishedSnapshotJson} IS NULL OR json_valid(${table.publishedSnapshotJson}) = 1`
    ),
    check(
      'chk_pricing_publication_consistency',
      sql`${table.isPublished} = 0 OR (${table.pricingStatus} = 'approved' AND ${table.pricingType} != 'unpublished' AND ((${table.pricingType} = 'custom_quotation' AND ${table.startingPrice} IS NULL) OR (${table.startingPrice} IS NOT NULL AND ${table.startingPrice} > 0)))`
    ),
    check(
      'chk_pricing_updated_actor_len',
      sql`length(${table.updatedByActor}) BETWEEN 1 AND 160`
    ),
    check(
      'chk_pricing_updated_utc',
      sql`${table.updatedAt} GLOB '????-??-??T??:??:??*Z'`
    ),
  ]
);
